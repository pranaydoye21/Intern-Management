import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, User, ShieldCheck, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getErrorMessage } from '../api/client';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [roleTab, setRoleTab] = useState('student');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const data = await login({
        identifier: identifier.trim(),
        password,
        role: roleTab,
      });
      if (data.mustChangePassword) {
        navigate('/change-password', { replace: true });
      } else if (data.user.role === 'manager') {
        navigate('/manager', { replace: true });
      } else {
        navigate('/student', { replace: true });
      }
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to sign in. Check your credentials.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 font-mono text-sm font-bold text-white shadow-sm">
            PSK
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">
              Intern Attendance & Task Portal
            </h1>
            <p className="text-xs text-slate-500">Python Full Stack & MERN Stack Cohorts</p>
          </div>
        </div>

        <div className="panel overflow-hidden">
          <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-50 p-1.5">
            <button
              type="button"
              onClick={() => {
                setRoleTab('student');
                setError('');
              }}
              className={`flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-semibold transition ${
                roleTab === 'student'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <User className="h-4 w-4" />
              Intern Login
            </button>
            <button
              type="button"
              onClick={() => {
                setRoleTab('manager');
                setError('');
              }}
              className={`flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-semibold transition ${
                roleTab === 'manager'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
              Manager Login
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 p-6">
            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                {roleTab === 'student' ? 'Intern ID (or Phone / Email)' : 'Manager Email or Username'}
              </label>
              <input
                type="text"
                required
                autoFocus
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={
                  roleTab === 'student' ? 'PSK/INT/2026/#1' : 'manager@psk.local'
                }
                className={`input-field ${roleTab === 'student' ? 'font-mono' : ''}`}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    roleTab === 'student'
                      ? 'Registered 10-digit phone number or password'
                      : 'Enter manager password'
                  }
                  className="input-field pl-9"
                />
              </div>
            </div>

            <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5">
              {submitting ? 'Signing in...' : 'Sign in'}
              {!submitting && <ArrowRight className="h-4 w-4" />}
            </button>

            {roleTab === 'student' ? (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
                First-time sign in: enter your registered 10-digit phone number as your temporary
                password. You will set a personal password right after.
              </p>
            ) : (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
                Manager portal access for cohort administration, attendance verification, and task review.
              </p>
            )}

            {/* Quick Demo Credentials for Fast Testing */}
            <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-3 text-xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-semibold text-slate-700">Quick Fill Credentials:</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRoleTab('manager');
                    setIdentifier('manager@psk.local');
                    setPassword('ChangeMe@2026!');
                    setError('');
                  }}
                  className="flex flex-col rounded-lg border border-slate-200 bg-white p-2 text-left transition hover:border-slate-300 hover:bg-slate-50 shadow-2xs"
                >
                  <span className="font-semibold text-slate-800">Fill Manager</span>
                  <span className="font-mono text-[11px] text-slate-500">manager@psk.local</span>
                  <span className="font-mono text-[10px] text-slate-400">ChangeMe@2026!</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRoleTab('student');
                    setIdentifier('PSK/INT/2026/#1');
                    setPassword('9876500001');
                    setError('');
                  }}
                  className="flex flex-col rounded-lg border border-slate-200 bg-white p-2 text-left transition hover:border-slate-300 hover:bg-slate-50 shadow-2xs"
                >
                  <span className="font-semibold text-slate-800">Fill Student</span>
                  <span className="font-mono text-[11px] text-slate-500">PSK/INT/2026/#1</span>
                  <span className="font-mono text-[10px] text-slate-400">9876500001</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
