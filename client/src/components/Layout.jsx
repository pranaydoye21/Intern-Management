import React, { useState, useEffect } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Code,
  Layers,
  PlusCircle,
  ListChecks,
  CalendarDays,
  Settings,
  LogOut,
  Menu,
  X,
  UserCheck,
  UserCircle,
  CheckSquare,
  Sun,
  Moon,
  Search,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { useTheme } from '../context/ThemeContext';
import { api } from '../api/client';

/* ─── EXACT 7 MANAGER SIDEBAR ITEMS (SINGLE SIDEBAR) ─── */
const MANAGER_NAV_ITEMS = [
  { path: '/manager', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { path: '/manager/python', label: 'Python', icon: Code, accent: 'blue' },
  { path: '/manager/mern', label: 'MERN', icon: Layers, accent: 'emerald' },
  { path: '/manager/create-task', label: 'Create Task', icon: PlusCircle },
  { path: '/manager/review', label: 'Task Review', icon: ListChecks },
  { path: '/manager/attendance', label: 'Attendance', icon: CalendarDays },
  { path: '/manager/settings', label: 'Settings', icon: Settings },
];

/* ─── EXACT 4 STUDENT SIDEBAR ITEMS ─── */
const STUDENT_NAV_ITEMS = [
  { path: '/student', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { path: '/student/tasks', label: 'My Tasks', icon: CheckSquare },
  { path: '/student/attendance', label: 'My Attendance', icon: UserCheck },
  { path: '/student/profile', label: 'Profile', icon: UserCircle },
];

/* ─── Global Search Modal/Dropdown in Topbar ─── */
function GlobalSearch() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!query.trim() || query.length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await api.get('/students/lookup', { params: { q: query.trim() } });
        setResults(res.data.items || []);
      } catch {
        // non-blocking search failure
      }
    }, 200);
    return () => clearTimeout(t);
  }, [query]);

  return (
    <div className="relative w-full max-w-xs hidden sm:block">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
        <input
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder="Global search (name, ID, email)..."
          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 py-1.5 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
        />
      </div>

      {open && query.trim().length >= 2 && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 right-0 z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1 shadow-lg text-xs">
            {results.length === 0 ? (
              <div className="p-3 text-center text-slate-400">No interns found</div>
            ) : (
              results.map((st) => (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setQuery('');
                    const targetRoute = (st.track || '').includes('MERN') ? '/manager/mern' : '/manager/python';
                    navigate(`${targetRoute}?search=${encodeURIComponent(st.internId)}`);
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-700/60"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">{st.name}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">{st.internId}</p>
                  </div>
                  <span className="rounded bg-slate-100 dark:bg-slate-700 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                    {st.track}
                  </span>
                </button>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ─── Manager Sidebar Content ─── */
function ManagerSidebarContent({ user, onLogout, onClose, collapsed }) {
  const [badgeCounts, setBadgeCounts] = useState({ pendingReviews: 0 });

  useEffect(() => {
    // Quick load of unreviewed submissions count
    api.get('/reports/dashboard', { params: { track: 'All' } })
      .then((res) => {
        setBadgeCounts({ pendingReviews: res.data?.cards?.unreviewedSubmissions || 0 });
      })
      .catch(() => {});
  }, []);

  return (
    <div className="flex h-full flex-col bg-slate-900 text-slate-300">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 font-mono text-xs font-bold text-white shadow-xs">
            PSK
          </div>
          {!collapsed && (
            <div>
              <p className="text-sm font-bold text-white tracking-tight">Intern Ops</p>
              <p className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">Manager Console</p>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Exactly 7 Menu Items in Single Sidebar */}
      <nav className="flex-1 space-y-1.5 px-3 py-4 overflow-y-auto">
        {MANAGER_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const badge = item.path === '/manager/review' ? badgeCounts.pendingReviews : 0;

          return (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.end}
              onClick={onClose}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs font-semibold transition-colors ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                } ${collapsed ? 'justify-center !px-2' : ''}`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              {!collapsed && <span>{item.label}</span>}
              {!collapsed && badge > 0 && (
                <span className="ml-auto rounded-full bg-red-500 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white animate-pulse">
                  {badge}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* User Footer */}
      <div className="border-t border-slate-800 p-3">
        {!collapsed && (
          <div className="mb-2.5 rounded-lg bg-slate-800/70 px-3 py-2">
            <p className="truncate text-xs font-semibold text-white">{user?.name || 'Manager'}</p>
            <p className="truncate text-[10px] text-slate-400">{user?.email}</p>
          </div>
        )}
        <button
          type="button"
          onClick={onLogout}
          title={collapsed ? 'Sign out' : undefined}
          className={`flex w-full items-center gap-2 rounded-lg border border-slate-700/80 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white ${
            collapsed ? 'justify-center !px-2' : 'justify-center'
          }`}
        >
          <LogOut className="h-3.5 w-3.5 shrink-0" />
          {!collapsed && <span>Sign out</span>}
        </button>
      </div>
    </div>
  );
}

/* ─── Student Sidebar Content ─── */
function StudentSidebarContent({ user, onLogout, onClose, collapsed }) {
  const { socket, connected } = useSocket();
  const [taskCounts, setTaskCounts] = useState({ approved: 0, rework: 0 });

  const loadStudentCounts = () => {
    api.get('/tasks', { params: { limit: 1 } })
      .then((res) => {
        if (res.data?.counts) {
          setTaskCounts({
            approved: res.data.counts.approved || 0,
            rework: res.data.counts.rework || 0,
          });
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadStudentCounts();
    if (!socket) return;
    socket.on('submission:reviewed', loadStudentCounts);
    socket.on('task:created', loadStudentCounts);
    socket.on('task:updated', loadStudentCounts);
    return () => {
      socket.off('submission:reviewed', loadStudentCounts);
      socket.off('task:created', loadStudentCounts);
      socket.off('task:updated', loadStudentCounts);
    };
  }, [socket]);

  return (
    <div className="flex h-full flex-col bg-slate-900 text-slate-300">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 font-mono text-xs font-bold text-white shadow-xs">
            PSK
          </div>
          {!collapsed && (
            <div>
              <p className="text-sm font-bold text-white tracking-tight">Intern Ops</p>
              <p className="text-[10px] text-slate-400 font-mono">{user?.internId}</p>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Student Track Info Banner */}
      {!collapsed && (
        <div className="px-3 pt-3 pb-1">
          <div className="flex items-center justify-between rounded-lg bg-slate-800/80 px-3 py-2 border border-slate-700/60">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-white">{user?.name}</p>
              <span className={`inline-block text-[10px] font-bold ${user?.track?.includes('Python') ? 'text-blue-400' : 'text-emerald-400'}`}>
                {user?.track}
              </span>
            </div>
            <span
              title={connected ? 'Live Socket connected' : 'Sync fallback'}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                connected ? 'bg-emerald-950/60 text-emerald-400' : 'bg-slate-700 text-slate-400'
              }`}
            >
              {connected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {connected ? 'Live' : 'Sync'}
            </span>
          </div>
        </div>
      )}

      {/* Exactly 4 Student Menu Items */}
      <nav className="flex-1 space-y-1 px-3 py-3 overflow-y-auto">
        {STUDENT_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.end}
              onClick={onClose}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs font-semibold transition-colors ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                } ${collapsed ? 'justify-center !px-2' : ''}`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              {!collapsed && <span>{item.label}</span>}
              {!collapsed && item.path === '/student/tasks' && (
                <div className="ml-auto flex items-center gap-1.5">
                  {taskCounts.approved > 0 && (
                    <span
                      title={`${taskCounts.approved} approved`}
                      className="inline-flex items-center gap-1 rounded-full bg-emerald-950/80 text-emerald-400 border border-emerald-500/40 px-1.5 py-0.5 font-mono text-[10px] font-bold"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
                      {taskCounts.approved}
                    </span>
                  )}
                  {taskCounts.rework > 0 && (
                    <span
                      title={`${taskCounts.rework} need rework`}
                      className="inline-flex items-center gap-1 rounded-full bg-red-950/80 text-red-400 border border-red-500/40 px-1.5 py-0.5 font-mono text-[10px] font-bold"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-red-500"></span>
                      {taskCounts.rework}
                    </span>
                  )}
                </div>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Logout */}
      <div className="border-t border-slate-800 p-3">
        <button
          type="button"
          onClick={onLogout}
          title={collapsed ? 'Sign out' : undefined}
          className={`flex w-full items-center gap-2 rounded-lg border border-slate-700/80 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white ${
            collapsed ? 'justify-center !px-2' : 'justify-center'
          }`}
        >
          <LogOut className="h-3.5 w-3.5 shrink-0" />
          {!collapsed && <span>Sign out</span>}
        </button>
      </div>
    </div>
  );
}

/* ─── Outer Shell Layout ─── */
function ShellLayout({ sidebarRender, isManager = false }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const { theme, toggle: toggleTheme } = useTheme();
  const location = useLocation();

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  return (
    <div className="min-h-screen bg-canvas dark:bg-canvas-dark lg:flex">
      {/* Desktop fixed sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-all duration-200 border-r border-slate-800/60 ${
          collapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div className="sticky top-0 h-screen">
          {sidebarRender({ collapsed, onClose: () => {} })}
        </div>
      </aside>

      {/* Mobile slide-in drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs transition-opacity"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-72 max-w-[85vw] h-full shadow-2xl">
            {sidebarRender({ collapsed: false, onClose: () => setMobileOpen(false) })}
          </div>
        </div>
      )}

      {/* Main Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Slim Top Bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 px-4 py-2 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth >= 1024) {
                  setCollapsed(!collapsed);
                } else {
                  setMobileOpen(true);
                }
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Toggle sidebar"
            >
              <Menu className="h-4 w-4" />
            </button>

            <span className="text-sm font-bold text-slate-900 dark:text-white lg:hidden">
              PSK Intern Ops
            </span>

            {isManager && <GlobalSearch />}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-lg p-2 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Content View */}
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export function ManagerLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <ShellLayout
      isManager
      sidebarRender={({ collapsed, onClose }) => (
        <ManagerSidebarContent
          user={user}
          onLogout={handleLogout}
          onClose={onClose}
          collapsed={collapsed}
        />
      )}
    />
  );
}

export function StudentLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <ShellLayout
      sidebarRender={({ collapsed, onClose }) => (
        <StudentSidebarContent
          user={user}
          onLogout={handleLogout}
          onClose={onClose}
          collapsed={collapsed}
        />
      )}
    />
  );
}
