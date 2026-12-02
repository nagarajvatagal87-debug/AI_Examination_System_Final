import React from 'react'
import { BrowserRouter, Routes, Route, Navigate, useParams } from 'react-router-dom'
import { AuthProvider } from './context/AuthContext.jsx'
import ProtectedRoute from './routes/ProtectedRoute.jsx'

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }
  componentDidCatch(error, info) {
    console.error('Application Error:', error, info)
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, background: '#f8fafc', fontFamily: 'Inter, system-ui, sans-serif' }}>
          <div style={{ maxWidth: 480, width: '100%', background: '#ffffff', border: '1.5px solid #e2e8f0', borderRadius: 16, padding: 28, textAlign: 'center', boxShadow: '0 8px 24px rgba(15, 23, 42, 0.06)' }}>
            <h2 style={{ margin: '0 0 8px 0', color: '#dc2626', fontSize: 20, fontWeight: 800 }}>Something went wrong loading this page</h2>
            <p style={{ margin: '0 0 18px 0', color: '#475569', fontSize: 13 }}>{this.state.error?.message || 'Unexpected application error'}</p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.removeItem('user_avatar')
                    localStorage.removeItem('user_session')
                    localStorage.removeItem('auth_token')
                  } catch (e) {}
                  window.location.href = '/'
                }}
                style={{ padding: '10px 18px', borderRadius: 10, border: 'none', background: '#2563eb', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
              >
                Reset Session &amp; Reload
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                style={{ padding: '10px 18px', borderRadius: 10, border: '1.5px solid #cbd5e1', background: '#fff', color: '#0f172a', fontWeight: 700, cursor: 'pointer' }}
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

import Landing from './pages/Landing.jsx'
import Login from './pages/auth/Login.jsx'
import Register from './pages/auth/Register.jsx'
import CollegeInfo from './pages/public/CollegeInfo.jsx'
import VerifyDocument from './pages/public/VerifyDocument.jsx'

import StudentDashboard from './pages/student/StudentDashboard.jsx'
import HodDashboard from './pages/hod/HodDashboard.jsx'
import PrincipalDashboard from './pages/principal/PrincipalDashboard.jsx'

import FacultyLayout from './pages/faculty/FacultyLayout.jsx'
import DashboardHome from './pages/faculty/DashboardHome.jsx'
import MySubjects from './pages/faculty/MySubjects.jsx'
import Examinations from './pages/faculty/Examinations.jsx'
import CreateExamination from './pages/faculty/CreateExamination.jsx'
import Evaluation from './pages/faculty/Evaluation.jsx'
import EvaluationDetail from './pages/faculty/EvaluationDetail.jsx'
import Results from './pages/faculty/Results.jsx'
import Analytics from './pages/faculty/Analytics.jsx'
import ExamPreview from './pages/faculty/ExamPreview.jsx'
import FacultyComplaints from './pages/faculty/FacultyComplaints.jsx'
import HODMessages from './pages/faculty/HODMessages.jsx'
import Notifications from './pages/faculty/Notifications.jsx'
import FacultyAcademicCalendar from './pages/faculty/FacultyAcademicCalendar.jsx'
import FacultySports from './pages/faculty/FacultySports.jsx'
import FacultyClubs from './pages/faculty/FacultyClubs.jsx'
import ProfileSettings from './components/ProfileSettings.jsx'

import ExamDeptLayout from './pages/examdept/ExamDeptLayout.jsx'
import ExamDeptDashboard from './pages/examdept/ExamDeptDashboard.jsx'
import ExamDeptExaminations from './pages/examdept/ExamDeptExaminations.jsx'
import ExamDeptQuestionPapers from './pages/examdept/ExamDeptQuestionPapers.jsx'
import ExamDeptScripts from './pages/examdept/ExamDeptScripts.jsx'
import ExamDeptEvaluation from './pages/examdept/ExamDeptEvaluation.jsx'
import ExamDeptEvaluationDetail from './pages/examdept/ExamDeptEvaluationDetail.jsx'
import ExamDeptResults from './pages/examdept/ExamDeptResults.jsx'
import ExamDeptRevaluation from './pages/examdept/ExamDeptRevaluation.jsx'
import ExamDeptReports from './pages/examdept/ExamDeptReports.jsx'
import ExamDeptAuditLog from './pages/examdept/ExamDeptAuditLog.jsx'

// ExamPreview.jsx expects an examId PROP, but this route gives us a URL param —
// this wrapper bridges the two so ExamPreview itself doesn't need to change.
function ExamPreviewWrapper() {
  const { examId } = useParams()
  return <ExamPreview examId={examId} />
}

export default function App() {
  return (
    <AppErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
          {/* Public routes — no login required */}
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/college-info" element={<CollegeInfo />} />
          <Route path="/verify/document/:token" element={<VerifyDocument />} />

          {/* Authenticated, role-restricted routes */}
          <Route
            path="/student/*"
            element={
              <ProtectedRoute allowedRoles={['student']}>
                <StudentDashboard />
              </ProtectedRoute>
            }
          />

          <Route
            path="/faculty"
            element={
              <ProtectedRoute allowedRoles={['faculty']}>
                <FacultyLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<DashboardHome />} />
            <Route path="subjects" element={<MySubjects />} />
            <Route path="examinations" element={<Examinations />} />
            <Route path="examinations/create" element={<CreateExamination />} />
            <Route path="examinations/:examId/preview" element={<ExamPreviewWrapper />} />
            <Route path="evaluation" element={<Evaluation />} />
            <Route path="evaluation/:examId/:studentId" element={<EvaluationDetail />} />
            <Route path="results" element={<Results />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="complaints" element={<FacultyComplaints />} />
            <Route path="messages" element={<HODMessages />} />
            <Route path="academic-calendar" element={<FacultyAcademicCalendar />} />
            <Route path="sports" element={<FacultySports />} />
            <Route path="clubs" element={<FacultyClubs />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="settings" element={<ProfileSettings />} />
          </Route>

          <Route
            path="/examdept"
            element={
              <ProtectedRoute allowedRoles={['examdept']}>
                <ExamDeptLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<ExamDeptDashboard />} />
            <Route path="examinations" element={<ExamDeptExaminations />} />
            <Route path="question-papers" element={<ExamDeptQuestionPapers />} />
            <Route path="scripts" element={<ExamDeptScripts />} />
            <Route path="evaluation" element={<ExamDeptEvaluation />} />
            <Route path="evaluation/:examId/:studentId" element={<ExamDeptEvaluationDetail />} />
            <Route path="results" element={<ExamDeptResults />} />
            <Route path="revaluation" element={<ExamDeptRevaluation />} />
            <Route path="reports" element={<ExamDeptReports />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="audit-log" element={<ExamDeptAuditLog />} />
            <Route path="settings" element={<ProfileSettings />} />
          </Route>

          {/* HOD keeps its existing section-switching dashboard (Sidebar.jsx + internal sections) */}
          <Route
            path="/hod/*"
            element={
              <ProtectedRoute allowedRoles={['hod']}>
                <HodDashboard />
              </ProtectedRoute>
            }
          />

          <Route
            path="/principal/*"
            element={
              <ProtectedRoute allowedRoles={['principal']}>
                <PrincipalDashboard />
              </ProtectedRoute>
            }
          />

          {/* Default: unknown paths go to the landing page, where every role can pick where to go */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
    </AppErrorBoundary>
  )
}