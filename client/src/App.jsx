import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { ToastProvider } from './context/ToastContext';
import { ThemeProvider } from './context/ThemeContext';
import { TrackProvider } from './context/TrackContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { ManagerLayout, StudentLayout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { ForcePasswordChangePage } from './pages/ForcePasswordChangePage';

// Manager pages (Single Sidebar with 7 items)
import { ManagerDashboard } from './pages/manager/ManagerDashboard';
import { StudentsPage } from './pages/manager/StudentsPage';
import { CreateTaskPage } from './pages/manager/CreateTaskPage';
import { TaskReviewPage } from './pages/manager/TaskReviewPage';
import { AttendancePage } from './pages/manager/AttendancePage';
import { SettingsPage } from './pages/manager/SettingsPage';

// Student pages (4 items)
import { StudentDashboard } from './pages/student/StudentDashboard';
import { StudentTasksPage } from './pages/student/StudentTasksPage';
import { StudentAttendancePage } from './pages/student/StudentAttendancePage';
import { StudentProfilePage } from './pages/student/StudentProfilePage';

function HomeRedirect() {
  const { user, mustChangePassword, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (mustChangePassword) return <Navigate to="/change-password" replace />;
  return <Navigate to={user.role === 'manager' ? '/manager' : '/student'} replace />;
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <SocketProvider>
            <BrowserRouter>
              <Routes>
                <Route path="/" element={<HomeRedirect />} />
                <Route path="/login" element={<LoginPage />} />
                <Route
                  path="/change-password"
                  element={
                    <ProtectedRoute allowPasswordPending>
                      <ForcePasswordChangePage />
                    </ProtectedRoute>
                  }
                />

                {/* ─── SINGLE SIDEBAR 7 MANAGER ROUTES ─── */}
                <Route
                  path="/manager"
                  element={
                    <ProtectedRoute role="manager">
                      <TrackProvider>
                        <ManagerLayout />
                      </TrackProvider>
                    </ProtectedRoute>
                  }
                >
                  <Route index element={<ManagerDashboard />} />
                  <Route path="python" element={<StudentsPage category="Python" />} />
                  <Route path="mern" element={<StudentsPage category="MERN" />} />
                  <Route path="create-task" element={<CreateTaskPage />} />
                  <Route path="review" element={<TaskReviewPage />} />
                  <Route path="attendance" element={<AttendancePage />} />
                  <Route path="settings" element={<SettingsPage />} />

                  {/* Fallback & Backward Compatibility Redirects */}
                  <Route path="students" element={<Navigate to="/manager/python" replace />} />
                  <Route path="tasks" element={<Navigate to="/manager/create-task" replace />} />
                </Route>

                {/* ─── STUDENT ROUTES ─── */}
                <Route
                  path="/student"
                  element={
                    <ProtectedRoute role="student">
                      <StudentLayout />
                    </ProtectedRoute>
                  }
                >
                  <Route index element={<StudentDashboard />} />
                  <Route path="tasks" element={<StudentTasksPage />} />
                  <Route path="attendance" element={<StudentAttendancePage />} />
                  <Route path="profile" element={<StudentProfilePage />} />
                </Route>

                <Route path="*" element={<HomeRedirect />} />
              </Routes>
            </BrowserRouter>
          </SocketProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
