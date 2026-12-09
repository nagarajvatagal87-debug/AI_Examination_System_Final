const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const { PDFParse } = require('pdf-parse');

let cachedGcpToken = { token: null, expiresAt: 0 };

function loadGcpCredentials() {
  if (process.env.GCP_VISION_CREDENTIALS_JSON) {
    try {
      return JSON.parse(process.env.GCP_VISION_CREDENTIALS_JSON);
    } catch (e) { }
  }

  const candidatePaths = [
    process.env.GOOGLE_APPLICATION_CREDENTIALS,
    path.resolve(__dirname, '../../../ai-service/gcp-vision-credentials.json'),
    path.resolve(__dirname, '../../../ai-service/gcp-vision-key.json'),
    path.resolve(__dirname, '../../gcp-vision-credentials.json'),
  ].filter(Boolean);

  for (const p of candidatePaths) {
    try {
      if (fs.existsSync(p)) {
        return JSON.parse(fs.readFileSync(p, 'utf8'));
      }
    } catch (e) { }
  }

  return null;
}

async function getGcpAccessToken(creds) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedGcpToken.token && cachedGcpToken.expiresAt > now + 60) {
    return cachedGcpToken.token;
  }

  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: creds.client_email,
      scope: 'https://www.googleapis.com/auth/cloud-vision',
      aud: creds.token_uri || 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  ).toString('base64url');

  const sig = crypto
    .sign('RSA-SHA256', Buffer.from(`${header}.${claim}`), creds.private_key)
    .toString('base64url');

  const tokRes = await axios.post(
    creds.token_uri || 'https://oauth2.googleapis.com/token',
    new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claim}.${sig}`,
    }).toString(),
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 }
  );

  cachedGcpToken = {
    token: tokRes.data.access_token,
    expiresAt: now + (tokRes.data.expires_in || 3600),
  };
  return cachedGcpToken.token;
}

/**
 * Call Google Cloud Vision files:annotate directly on a PDF buffer (batches of 5 pages).
 */
async function runGoogleVisionPdfOcr(pdfBuffer, totalPages = 5) {
  const creds = loadGcpCredentials();
  if (!creds) {
    throw new Error('GCP Vision credentials not found.');
  }

  const accessToken = await getGcpAccessToken(creds);
  const base64Pdf = pdfBuffer.toString('base64');
  const maxPages = Math.min(Math.max(1, totalPages || 5), 25);

  const allPagesText = [];
  const confidences = [];

  for (let start = 1; start <= maxPages; start += 5) {
    const pagesBatch = [];
    for (let p = start; p < start + 5 && p <= maxPages; p++) {
      pagesBatch.push(p);
    }

    const resp = await axios.post(
      'https://vision.googleapis.com/v1/files:annotate',
      {
        requests: [
          {
            inputConfig: {
              content: base64Pdf,
              mimeType: 'application/pdf',
            },
            features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
            pages: pagesBatch,
          },
        ],
      },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        timeout: 45000,
      }
    );

    const fileResp = resp.data?.responses?.[0];
    const pageResponses = fileResp?.responses || [];
    for (const pageResp of pageResponses) {
      if (pageResp.error) continue;
      const annotation = pageResp.fullTextAnnotation;
      const text = (annotation?.text || '').trim();
      if (text) {
        allPagesText.push(text);
      }
      if (Array.isArray(annotation?.pages)) {
        for (const pg of annotation.pages) {
          if (typeof pg.confidence === 'number' && pg.confidence > 0) {
            confidences.push(pg.confidence);
          } else if (Array.isArray(pg.blocks)) {
            for (const blk of pg.blocks) {
              if (typeof blk.confidence === 'number' && blk.confidence > 0) {
                confidences.push(blk.confidence);
              }
            }
          }
        }
      }
    }
  }

  const fullText = allPagesText.join('\n\n--- Page Break ---\n\n').trim();
  const avgConfidence =
    confidences.length > 0
      ? Math.round((confidences.reduce((a, b) => a + b, 0) / confidences.length) * 100) / 100
      : fullText.length > 20
        ? 0.88
        : 0.35;

  return {
    fullText,
    confidence: avgConfidence,
    method: 'google_vision_ocr',
  };
}

/**
 * Extract readable text from an uploaded student answer PDF.
 * Uses embedded PDF text extraction first; automatically falls back to Google Cloud Vision OCR
 * when the PDF is scanned/handwritten (sparse or no embedded text).
 */
async function extractPdfOcrText(pdfBuffer) {
  if (!pdfBuffer || pdfBuffer.length === 0) {
    return { fullText: '', confidence: 0, method: 'empty', pageCount: 0 };
  }

  let embeddedText = '';
  let pageCount = 1;

  try {
    const parser = new PDFParse({ data: pdfBuffer });
    const textRes = await parser.getText();
    embeddedText = (textRes?.text || '').trim();
    pageCount = textRes?.total || 1;
    await parser.destroy().catch(() => { });
  } catch (err) {
    console.warn('PDFParse note:', err.message);
  }

  // Strip auto page markers like "-- 1 of 10 --" to measure real content density
  const meaningfulEmbedded = embeddedText.replace(/--\s*\d+\s+of\s+\d+\s*--/gi, '').trim();
  const looksLikeDigitalNotes = meaningfulEmbedded.length >= Math.max(80, pageCount * 40);

  if (looksLikeDigitalNotes) {
    return {
      fullText: embeddedText,
      confidence: 0.96,
      method: 'pdf_text_extract',
      pageCount,
    };
  }

  // Scanned / Handwritten PDF -> run Google Cloud Vision DOCUMENT_TEXT_DETECTION
  try {
    const visionResult = await runGoogleVisionPdfOcr(pdfBuffer, pageCount);
    if (visionResult.fullText && visionResult.fullText.length > meaningfulEmbedded.length) {
      return {
        fullText: visionResult.fullText,
        confidence: visionResult.confidence,
        method: visionResult.method,
        pageCount,
      };
    }
  } catch (err) {
    console.warn('Google Vision PDF OCR warning:', err.response?.data?.error?.message || err.message);
  }

  return {
    fullText: meaningfulEmbedded,
    confidence: meaningfulEmbedded.length > 20 ? 0.72 : 0.25,
    method: meaningfulEmbedded.length > 0 ? 'pdf_text_fallback' : 'no_text_detected',
    pageCount,
  };
}

/**
 * Split extracted full PDF answer script into per-question answers mapped to the exam's questions.
 * Uses heading detection first, and lightweight line-range LLM mapping if headings are missing/ambiguous.
 * Unanswered questions strictly map to empty string "" (never fabricated).
 */
async function splitAnswerScriptByQuestion(fullText, questions = []) {
  const mapped = {};
  for (const q of questions) {
    mapped[String(q.question_no)] = '';
  }

  if (!fullText || !fullText.trim() || !Array.isArray(questions) || questions.length === 0) {
    return mapped;
  }

  const lines = fullText.split(/\r?\n/);
  const qNumbersSet = new Set(questions.map((q) => String(q.question_no)));

  // 1. Deterministic heading-based split (matches "1. Neural Network", "Q3:", "Ans 5.", etc.)
  let currentQNo = null;
  const buckets = {};
  for (const line of lines) {
    const trimmed = line.trim();
    // Skip page markers & figure captions
    if (/^--\s*\d+\s+of\s+\d+\s*--$/i.test(trimmed) || /^Fig\s*\d+/i.test(trimmed)) {
      if (currentQNo) buckets[currentQNo].push(line);
      continue;
    }

    const explicitMatch = trimmed.match(/^(?:Q(?:uestion)?\s*#?\s*|Ans(?:wer)?\s*(?:No\.?)?\s*)(\d{1,2})(?:\s*[.):\-]\s*(.*))?$/i);
    const numberedTopicMatch = trimmed.match(/^(\d{1,2})\s*[.)]\s+([A-Za-z].+)$/);
    const match = explicitMatch || numberedTopicMatch;

    if (match && qNumbersSet.has(match[1])) {
      const candidateTitle = (match[2] || '').trim();
      // Avoid matching short numbered sub-bullets inside a tiny line unless explicit Q/Ans prefix
      const isLongEnoughOrExplicit = Boolean(explicitMatch) || candidateTitle.length >= 4;
      if (isLongEnoughOrExplicit) {
        currentQNo = match[1];
        if (!buckets[currentQNo]) buckets[currentQNo] = [];
        buckets[currentQNo].push(trimmed);
        continue;
      }
    }

    if (currentQNo) {
      buckets[currentQNo].push(line);
    }
  }

  let matchedCount = 0;
  for (const q of questions) {
    const key = String(q.question_no);
    const txt = buckets[key] ? buckets[key].join('\n').trim() : '';
    mapped[key] = txt;
    if (txt.length >= 20) matchedCount++;
  }

  // If heading detection cleanly matched answered sections, return immediately (0 LLM tokens used!)
  if (matchedCount > 0) {
    return mapped;
  }

  // 2. Fallback for unnumbered scripts: ask Groq ONLY for line ranges [startLine, endLine] (tiny JSON!)
  const groqApiKey = process.env.GROQ_API_KEY;
  if (groqApiKey) {
    const numberedLines = lines
      .slice(0, 350)
      .map((l, idx) => `L${idx + 1}: ${l}`)
      .join('\n')
      .slice(0, 12000);

    const questionList = questions
      .map((q) => `Q${q.question_no}: ${q.question_text}`)
      .join('\n');

    const prompt = `Identify which line ranges in the student's script answer each exam question.

EXAM QUESTIONS:
${questionList}

NUMBERED SCRIPT LINES:
${numberedLines}

RULES:
- Return ONLY a JSON object mapping question number strings ("1", "2", ...) to [startLine, endLine] (1-based inclusive) OR null if that question is NOT answered anywhere in the script.
- Never assign unrelated text to an unanswered question; return null for skipped questions.
- JSON ONLY, no markdown.`;

    const modelsToTry = Array.from(
      new Set([
        process.env.EVALUATION_MODEL || 'openai/gpt-oss-120b',
        'openai/gpt-oss-120b',
        'openai/gpt-oss-20b',
      ])
    );

    for (const modelId of modelsToTry) {
      try {
        const resp = await axios.post(
          'https://api.groq.com/openai/v1/chat/completions',
          {
            model: modelId,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.1,
            response_format: { type: 'json_object' },
          },
          {
            headers: { Authorization: `Bearer ${groqApiKey}`, 'Content-Type': 'application/json' },
            timeout: 20000,
          }
        );

        const raw = resp.data?.choices?.[0]?.message?.content;
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            for (const q of questions) {
              const key = String(q.question_no);
              const range = parsed[key] ?? parsed[`Q${key}`];
              if (Array.isArray(range) && range.length === 2) {
                const start = Math.max(1, Number(range[0]) || 1) - 1;
                const end = Math.min(lines.length, Number(range[1]) || start);
                if (end > start) {
                  mapped[key] = lines.slice(start, end).join('\n').trim();
                }
              }
            }
            return mapped;
          }
        }
      } catch (err) {
        console.warn(`Question range mapper note (${modelId}):`, err.response?.data?.error?.message || err.message);
      }
    }
  }

  return mapped;
}

module.exports = {
  extractPdfOcrText,
  splitAnswerScriptByQuestion,
};
