const axios = require('axios');
const { supabaseAdmin } = require('../../config/Supabase');

/**
 * Normalize rubric rows so their awarded marks sum cleanly to the final score.
 */
function normalizeRubricBreakdown(rawRubric, finalScore, maxMarks) {
  if (!Array.isArray(rawRubric) || rawRubric.length === 0) {
    return defaultRubricBreakdown(finalScore, maxMarks);
  }

  const cleaned = rawRubric
    .filter((r) => r && typeof r.criterion === 'string')
    .map((r) => {
      const mMax = Math.max(0.5, Number(r.max_marks) || Math.round((maxMarks / rawRubric.length) * 10) / 10);
      const mAward = Math.max(0, Math.min(mMax, Math.round((Number(r.awarded_marks) || 0) * 2) / 2));
      return {
        criterion: r.criterion,
        max_marks: mMax,
        awarded_marks: mAward,
      };
    });

  if (cleaned.length === 0) {
    return defaultRubricBreakdown(finalScore, maxMarks);
  }

  const sumAwarded = Math.round(cleaned.reduce((acc, r) => acc + r.awarded_marks, 0) * 10) / 10;
  if (Math.abs(sumAwarded - finalScore) > 0.5) {
    return defaultRubricBreakdown(finalScore, maxMarks);
  }

  return cleaned;
}

/**
 * Extract simple lowercase keywords for local RAG chunk ranking & relevance checking.
 */
function extractKeywords(text) {
  const stopWords = new Set([
    'the', 'and', 'for', 'are', 'with', 'from', 'that', 'this', 'what', 'which',
    'their', 'there', 'about', 'using', 'into', 'between', 'terms', 'suitable', 'models',
    'real', 'world', 'algorithm', 'techniques', 'like', 'problem', 'problems', 'focusing',
    'explain', 'define', 'describe', 'compare', 'differentiate', 'demonstrate', 'evaluate',
    'concept', 'example', 'examples', 'how', 'why', 'these', 'those', 'such', 'have', 'has'
  ]);
  return Array.from(
    new Set(
      String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !stopWords.has(w))
    )
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeParseJson(rawText) {
  if (!rawText) return null;
  try {
    return JSON.parse(rawText);
  } catch (e) {
    const match = String(rawText).match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch (e2) {}
    }
    return null;
  }
}

/**
 * Perform RAG-based answer script evaluation with complete transparency & explainability.
 * Grounded in uploaded course materials, course chunks, question rubric, and actual OCR text.
 */
async function evaluateWithRag(
  questionText,
  maxMarks = 10,
  ocrText = '',
  subjectId = null,
  studentSeed = '',
  rubric = null,
  ocrConfidenceOverride = null
) {
  const cleanOcr = (ocrText || '').trim();
  const isBlank = cleanOcr.length < 5;

  // 1. Fetch real course_materials and course_chunks for RAG grounding
  let courseMaterialsList = [];
  let courseChunksList = [];
  let courseNotesText = '';

  try {
    if (subjectId) {
      const [{ data: materials }, { data: chunks }] = await Promise.all([
        supabaseAdmin
          .from('course_materials')
          .select('id, file_name, file_path, unit, title')
          .eq('subject_id', subjectId),
        supabaseAdmin
          .from('course_chunks')
          .select('id, content')
          .eq('subject_id', subjectId)
          .limit(30),
      ]);

      if (Array.isArray(materials) && materials.length > 0) {
        courseMaterialsList = materials;
      }
      if (Array.isArray(chunks) && chunks.length > 0) {
        const qKeywords = extractKeywords(questionText);
        const scoredChunks = chunks.map((ch) => {
          const lower = (ch.content || '').toLowerCase();
          const score = qKeywords.reduce((sum, kw) => sum + (lower.includes(kw) ? 1 : 0), 0);
          return { ...ch, score };
        });
        scoredChunks.sort((a, b) => b.score - a.score);
        courseChunksList = scoredChunks.slice(0, 2);
        courseNotesText = courseChunksList
          .map((c, idx) => `[Syllabus Excerpt #${idx + 1}]:\n${String(c.content || '').slice(0, 700)}`)
          .join('\n\n');
      } else if (courseMaterialsList.length > 0) {
        courseNotesText = courseMaterialsList
          .map((m) => `[Source Document: ${m.file_name} | ${m.title || 'Course Notes'} | Unit: ${m.unit || 'Core'}]`)
          .join('\n');
      }
    }
  } catch (e) {
    console.warn('RAG context fetch warning:', e.message);
  }

  const hasCourseEvidence = courseChunksList.length > 0 || courseMaterialsList.length > 0;
  const evidenceSources =
    courseMaterialsList.length > 0
      ? courseMaterialsList.map((m) => ({
          documentName: m.file_name,
          unit: m.unit || 'Syllabus',
          section: 'Course Material Excerpt',
        }))
      : courseChunksList.length > 0
        ? [
            {
              documentName: 'Uploaded Subject Syllabus Notes (RAG Chunks)',
              unit: 'Matched Syllabus Excerpts',
              section: `${courseChunksList.length} relevant note chunk(s) retrieved`,
            },
          ]
        : [
            {
              documentName: 'Standard Academic Reference',
              unit: 'General',
              section: 'No subject chunks uploaded yet',
            },
          ];

  const isDiagramQuestion = /diagram|flowchart|architecture|graph|circuit|schematic|figure|analogy/i.test(
    questionText || ''
  );

  // 2. Unanswered Question Guard -> Award 0 immediately with explicit reason
  if (isBlank) {
    return {
      suggested_marks: 0,
      confidence: 0.96,
      explanation:
        'No written answer for this question was found in the uploaded answer script PDF. Therefore, 0 marks are awarded.',
      ocr_confidence: 0,
      diagram_detected: false,
      evidence_sources: evidenceSources,
      rubric_breakdown: defaultRubricBreakdown(0, maxMarks),
      correct_points: [],
      missing_points: [
        'Question was not attempted / no response found for this question in the uploaded PDF.',
      ],
      manual_review_flags: ['UNANSWERED_OR_BLANK'],
      has_course_evidence: hasCourseEvidence,
      review_status: 'UNANSWERED',
    };
  }

  // Compute OCR confidence percentage (0..100)
  let ocrConfidence = 92;
  if (typeof ocrConfidenceOverride === 'number' && ocrConfidenceOverride > 0) {
    ocrConfidence = ocrConfidenceOverride <= 1 ? Math.round(ocrConfidenceOverride * 100) : Math.round(ocrConfidenceOverride);
  } else {
    const ocrLength = cleanOcr.length;
    if (ocrLength < 25) ocrConfidence = 58;
    else if (ocrLength < 80) ocrConfidence = 76;
    else if (ocrLength < 180) ocrConfidence = 86;
    else ocrConfidence = 94;
  }

  const manualFlags = [];
  if (ocrConfidence < 70) manualFlags.push('LOW_OCR_CONFIDENCE');
  if (!hasCourseEvidence) manualFlags.push('NO_COURSE_EVIDENCE');
  if (isDiagramQuestion) manualFlags.push('DIAGRAM_REQUIRES_REVIEW');

  // 3. Evaluate with Groq LLM
  const groqApiKey = process.env.GROQ_API_KEY;
  if (groqApiKey) {
    const modelsToTry = Array.from(
      new Set([
        process.env.EVALUATION_MODEL || 'openai/gpt-oss-120b',
        'openai/gpt-oss-120b',
        'qwen/qwen3.8-27b',
        'openai/gpt-oss-20b',
      ])
    );

    const rubricSection = rubric ? `\nQuestion Rubric: ${JSON.stringify(rubric)}` : '';

    for (const modelId of modelsToTry) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const prompt = `You are a strict, fair, transparent university examiner for DSATM (VTU/Autonomous).
Evaluate the student's actual extracted answer for this question and give BOTH an accurate mark and a detailed justification.

QUESTION (${maxMarks} Marks): ${questionText}${rubricSection}

Approved Syllabus / Course Notes Context:
${courseNotesText || 'No subject-specific course chunks available; evaluate against standard university syllabus.'}

Student's Actual Extracted Answer from PDF:
${cleanOcr.slice(0, 4000)}

GRADING & EXPLANATION RULES:
1. Relevance Check FIRST: Does the student's text actually answer THIS question ("${questionText}")? If unrelated/off-topic, give 0 to 1 marks and explicitly state why.
2. Accuracy & Completeness: Grade strictly out of ${maxMarks} marks (rounded to nearest 0.5) based on core definitions, analogies/comparisons/architectures, formulas & notation correctness, worked/real-world examples, and edge cases. Do NOT inflate marks blindly! Deduct marks for factual/formula inaccuracies, wrong numerical examples, or missing sub-parts.
3. Mandatory Deduction Description:
   - "explanation": 2-4 clear sentences stating why the score was awarded AND—if marks < ${maxMarks}—exactly why marks were deducted.
   - "correct_points": concrete correct concepts from the student's answer.
   - "missing_points": exact missing concepts, formula errors, or unaddressed sub-parts.
4. "rubric_breakdown": 3 criteria objects {"criterion": string, "max_marks": number, "awarded_marks": number} whose "max_marks" sum to ${maxMarks} and "awarded_marks" sum to "suggested_marks".

Return ONLY a valid JSON object with keys:
"suggested_marks", "confidence", "explanation", "correct_points", "missing_points", "rubric_breakdown".`;

          const reqBody = {
            model: modelId,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.15,
          };
          if (modelId !== 'openai/gpt-oss-20b') {
            reqBody.response_format = { type: 'json_object' };
          }

          const response = await axios.post(
            'https://api.groq.com/openai/v1/chat/completions',
            reqBody,
            {
              headers: { Authorization: `Bearer ${groqApiKey}`, 'Content-Type': 'application/json' },
              timeout: 20000,
            }
          );

          const content = response.data?.choices?.[0]?.message?.content;
          const parsed = safeParseJson(content);
          if (parsed) {
            const score = Number(parsed.suggested_marks);
            if (!isNaN(score)) {
              const finalScore = Math.max(0, Math.min(maxMarks, Math.round(score * 2) / 2));
              const evalConfidence = Math.max(0.4, Math.min(0.98, Number(parsed.confidence || 0.88)));

              if (evalConfidence < 0.75) manualFlags.push('LOW_EVALUATION_CONFIDENCE');

              return {
                suggested_marks: finalScore,
                confidence: evalConfidence,
                explanation: String(
                  parsed.explanation ||
                    `Awarded ${finalScore}/${maxMarks} based on accuracy, completeness, and alignment with the question requirements.`
                ),
                ocr_confidence: ocrConfidence,
                diagram_detected: isDiagramQuestion,
                evidence_sources: evidenceSources,
                rubric_breakdown: normalizeRubricBreakdown(parsed.rubric_breakdown, finalScore, maxMarks),
                correct_points: Array.isArray(parsed.correct_points) ? parsed.correct_points : [],
                missing_points: Array.isArray(parsed.missing_points) ? parsed.missing_points : [],
                manual_review_flags: manualFlags,
                has_course_evidence: hasCourseEvidence,
                review_status: manualFlags.length > 0 ? 'NEEDS_MANUAL_REVIEW' : 'AI_EVALUATED',
              };
            }
          }
          break;
        } catch (err) {
          const status = err.response?.status;
          const errMsg = err.response?.data?.error?.message || err.message;
          if (status === 429 && attempt === 0) {
            const secMatch = String(errMsg).match(/try again in\s+([\d.]+)s/i);
            const waitMs = secMatch ? Math.min(12000, Math.ceil(Number(secMatch[1]) * 1000) + 500) : 5000;
            console.log(`Groq 429 on ${modelId}, waiting ${waitMs}ms before retry...`);
            await sleep(waitMs);
            continue;
          }
          console.warn(`RAG evaluation note for ${modelId}:`, errMsg);
          break;
        }
      }
    }
  }

  // 4. Deterministic keyword-based fallback (ONLY if Groq API is unavailable — never random blind marks!)
  const qKeywords = extractKeywords(questionText);
  const lowerOcr = cleanOcr.toLowerCase();
  const matchedKeywords = qKeywords.filter((kw) => lowerOcr.includes(kw));
  const missingKeywords = qKeywords.filter((kw) => !lowerOcr.includes(kw));

  const keywordRatio = qKeywords.length > 0 ? matchedKeywords.length / qKeywords.length : 0.4;
  const lengthFactor = Math.min(1, cleanOcr.length / 600);
  const rawScore = maxMarks * (0.65 * keywordRatio + 0.35 * lengthFactor);
  const calculatedMarks =
    keywordRatio === 0 ? 0 : Math.max(0.5, Math.min(maxMarks, Math.round(rawScore * 2) / 2));

  const evalConfidence = 0.68;
  manualFlags.push('LOW_EVALUATION_CONFIDENCE');

  return {
    suggested_marks: calculatedMarks,
    confidence: evalConfidence,
    explanation:
      calculatedMarks === 0
        ? `The extracted text does not contain key concepts required for this question (${missingKeywords.slice(0, 4).join(', ')}). Awarded 0/${maxMarks}.`
        : `Fallback keyword evaluation awarded ${calculatedMarks}/${maxMarks} based on coverage of key terms (${matchedKeywords.join(', ') || 'partial context'}). Marks deducted for missing/unverified coverage of: ${missingKeywords.join(', ') || 'deeper derivation details'}.`,
    ocr_confidence: ocrConfidence,
    diagram_detected: isDiagramQuestion,
    evidence_sources: evidenceSources,
    rubric_breakdown: defaultRubricBreakdown(calculatedMarks, maxMarks),
    correct_points:
      matchedKeywords.length > 0
        ? [`Addressed key concepts: ${matchedKeywords.join(', ')}`]
        : [],
    missing_points:
      missingKeywords.length > 0
        ? [`Missing or unverified concepts: ${missingKeywords.join(', ')}`]
        : ['Manual faculty verification recommended (LLM offline fallback used).'],
    manual_review_flags: manualFlags,
    has_course_evidence: hasCourseEvidence,
    review_status: 'NEEDS_MANUAL_REVIEW',
  };
}

function defaultRubricBreakdown(score, maxMarks) {
  const safeMax = Number(maxMarks) || 10;
  const qRatio = safeMax > 0 ? score / safeMax : 0;

  const defMax = Math.round(safeMax * 0.3 * 10) / 10;
  const techMax = Math.round(safeMax * 0.4 * 10) / 10;
  const exMax = Math.round((safeMax - defMax - techMax) * 10) / 10;

  if (score <= 0) {
    return [
      { criterion: 'Definition & Core Concepts', max_marks: defMax, awarded_marks: 0 },
      { criterion: 'Technical Explanation & Formulas', max_marks: techMax, awarded_marks: 0 },
      { criterion: 'Examples & Application / Diagram', max_marks: exMax, awarded_marks: 0 },
    ];
  }

  const defAward = Math.min(defMax, Math.round(defMax * Math.min(1, qRatio + 0.05) * 2) / 2);
  const techAward = Math.min(techMax, Math.round(techMax * qRatio * 2) / 2);
  const exAward = Math.max(0, Math.min(exMax, Math.round((score - defAward - techAward) * 2) / 2));

  return [
    { criterion: 'Definition & Core Concepts', max_marks: defMax, awarded_marks: defAward },
    { criterion: 'Technical Explanation & Formulas', max_marks: techMax, awarded_marks: techAward },
    { criterion: 'Examples & Application / Diagram', max_marks: exMax, awarded_marks: exAward },
  ];
}

module.exports = {
  evaluateWithRag,
};
