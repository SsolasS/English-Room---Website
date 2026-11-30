import {useEffect, useState} from 'react';
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Compass,
  FileText,
  FolderOpen,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Settings,
  Shield,
  Ticket,
  Users,
} from 'lucide-react';
import {signOut} from 'firebase/auth';
import {apiFetch, clearSessionToken} from '../lib/api';
import {auth} from '../lib/firebase';
import type {SignedInUser, StudentOverviewPayload} from '../types/portal';
import StaffDashboard, {type StaffTab} from './StaffDashboard';
import StudentDashboard, {type StudentTab} from './StudentDashboard';

interface DashboardProps {
  user: SignedInUser;
  close: () => void;
  onSignedOut: () => void;
  onSessionExpired?: () => void;
}

const STUDENT_NAV: Array<{id: StudentTab; label: string; icon: typeof Compass}> = [
  {id: 'overview', label: 'Home Base', icon: Compass},
  {id: 'classes', label: 'Class Tickets', icon: Ticket},
  {id: 'announcements', label: 'Notice Board', icon: Megaphone},
];

const STAFF_NAV: Array<{id: StaffTab; label: string; icon: typeof LayoutDashboard}> = [
  {id: 'overview', label: 'Overview', icon: LayoutDashboard},
  {id: 'groups', label: 'Groups & Roster', icon: Users},
  {id: 'schedules', label: 'Schedules & Tickets', icon: CalendarDays},
  {id: 'materials', label: 'Class Materials', icon: FolderOpen},
  {id: 'attendance', label: 'Attendance', icon: CheckCircle2},
  {id: 'announcements', label: 'Announcements', icon: Megaphone},
  {id: 'exams', label: 'Exams & Results', icon: FileText},
];

const ADMIN_NAV: Array<{id: StaffTab; label: string; icon: typeof LayoutDashboard}> = [
  {id: 'registrations', label: 'Registrations', icon: ClipboardList},
  {id: 'users', label: 'Users & Operators', icon: Users},
  {id: 'settings', label: 'Platform Settings', icon: Settings},
  {id: 'audit', label: 'Audit Log', icon: Shield},
];

export default function Dashboard({user, close, onSignedOut, onSessionExpired}: DashboardProps) {
  const [studentTab, setStudentTab] = useState<StudentTab>('overview');
  const [staffTab, setStaffTab] = useState<StaffTab>('overview');
  const [studentData, setStudentData] = useState<StudentOverviewPayload | null>(null);
  const [loading, setLoading] = useState(user.role === 'student');
  const [loadError, setLoadError] = useState('');

  async function loadStudentOverview() {
    if (user.role !== 'student') return;
    setLoading(true);
    setLoadError('');
    try {
      const payload = await apiFetch<StudentOverviewPayload>('/api/student/overview');
      setStudentData(payload);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load your learning clubhouse.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (user.role === 'student') {
      void loadStudentOverview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id, user.role]);

  async function handleLogout() {
    try {
      await Promise.all([
        apiFetch('/api/auth/logout', {method: 'POST'}).catch(() => undefined),
        signOut(auth).catch(() => undefined),
      ]);
    } finally {
      clearSessionToken();
      onSignedOut();
    }
  }

  if (user.role === 'student') {
    const firstName = user.name.trim().split(/\s+/)[0] || user.name;
    const initial = firstName.charAt(0).toUpperCase() || 'S';

    return (
      <div className="stu-shell" role="dialog" aria-modal="true" aria-label="The English Room Clubhouse">
        <header className="stu-topbar">
          <div className="stu-brand">
            <span className="stu-brand-crest">E</span>
            <span className="stu-brand-text">The English Room</span>
          </div>

          <nav className="stu-nav" aria-label="Student learning sections">
            {STUDENT_NAV.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`stu-nav-btn ${studentTab === item.id ? 'is-active' : ''}`}
                  onClick={() => setStudentTab(item.id)}
                >
                  <Icon size={16} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="stu-topbar-actions">
            <div className="stu-user-chip" title={user.email}>
              <span className="stu-avatar-dot">{initial}</span>
              <span>{firstName}</span>
            </div>
            <button type="button" className="stu-btn-ghost" onClick={close}>
              <ArrowLeft size={15} />
              <span>Site</span>
            </button>
            <button type="button" className="stu-btn-ghost" onClick={() => void handleLogout()}>
              <LogOut size={15} />
              <span>Sign out</span>
            </button>
          </div>
        </header>

        <div className="stu-viewport">
          <div className="stu-stack">
            {loading ? (
              <div className="stu-card">
                <p className="dash-muted">Getting your English clubhouse ready…</p>
              </div>
            ) : loadError ? (
              <div className="stu-alert is-error" role="status">
                <span>{loadError}</span>
                <button type="button" onClick={() => void loadStudentOverview()}>
                  Try again
                </button>
              </div>
            ) : studentData ? (
              <StudentDashboard
                studentName={user.name}
                activeTab={studentTab}
                setActiveTab={setStudentTab}
                data={studentData}
                onRefresh={loadStudentOverview}
              />
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const roleLabel = user.role === 'admin' ? 'Administrator' : 'Teacher / Owner';
  const operatorInitial = user.name.trim().charAt(0).toUpperCase() || 'A';
  const currentTitle =
    [...STAFF_NAV, ...ADMIN_NAV].find((n) => n.id === staffTab)?.label ?? 'Overview';

  return (
    <div className="dash-overlay" role="dialog" aria-modal="true" aria-label="The English Room Workspace">
      <aside className="dash-sidebar">
        <div className="dash-sidebar-top">
          <div className="dash-sidebar-brand">
            <span className="brand-mark">E</span>
            <div className="dash-brand-copy">
              <strong>THE ENGLISH ROOM</strong>
              <span className="dash-brand-role">{roleLabel}</span>
            </div>
          </div>

          <nav className="dash-nav" aria-label="Workspace sections">
            <div className="dash-nav-group">
              <span className="dash-nav-heading">Classroom</span>
              {STAFF_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`dash-nav-item ${staffTab === item.id ? 'is-active' : ''}`}
                    onClick={() => setStaffTab(item.id)}
                  >
                    <Icon size={16} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
            {user.role === 'admin' && (
              <div className="dash-nav-group">
                <span className="dash-nav-heading">Administration</span>
                {ADMIN_NAV.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`dash-nav-item ${staffTab === item.id ? 'is-active' : ''}`}
                      onClick={() => setStaffTab(item.id)}
                    >
                      <Icon size={16} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </nav>
        </div>

        <div className="dash-sidebar-foot">
          <div className="dash-user-card">
            <span className="dash-user-avatar" aria-hidden="true">
              {operatorInitial}
            </span>
            <div className="dash-user-meta">
              <strong>{user.name}</strong>
              <span>{user.email}</span>
            </div>
          </div>
        </div>
      </aside>

      <div className="dash-main">
        <header className="dash-topbar">
          <div className="dash-topbar-left">
            <span className="dash-breadcrumb">
              The English Room / {roleLabel} / {currentTitle}
            </span>
            <h1>{currentTitle}</h1>
          </div>
          <div className="dash-topbar-actions">
            <button type="button" className="dash-secondary-btn" onClick={close}>
              <ArrowLeft size={14} /> Return to site
            </button>
            <button type="button" className="dash-secondary-btn" onClick={() => void handleLogout()}>
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </header>

        <div className="dash-viewport">
          <StaffDashboard
            user={user}
            activeTab={staffTab}
            setActiveTab={setStaffTab}
            onSessionExpired={() => {
              clearSessionToken();
              onSessionExpired?.();
            }}
          />
        </div>
      </div>
    </div>
  );
}
