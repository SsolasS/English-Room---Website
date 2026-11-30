import {useState} from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FolderOpen,
  Megaphone,
  RefreshCw,
  Sparkles,
  Ticket,
  Users,
} from 'lucide-react';
import heroClubhouseImg from '../assets/images/student_clubhouse_bench_1796074099601.jpg';
import classDeskImg from '../assets/images/student_class_desk_1796073328249.jpg';
import {
  downloadMaterialFile,
  formatFileSize,
  formatShortDate,
  formatTimeRange,
  safeExternalUrl,
} from '../lib/api';
import type {ClassMaterialItem, ClassSessionItem, StudentOverviewPayload} from '../types/portal';

export type StudentTab = 'overview' | 'classes' | 'announcements';

interface StudentDashboardProps {
  studentName?: string;
  activeTab: StudentTab;
  setActiveTab: (tab: StudentTab) => void;
  data: StudentOverviewPayload;
  onRefresh: () => Promise<void>;
}

function StoryImage({
  src,
  alt,
  fallbackTitle,
  kind = 'hero',
}: {
  src: string;
  alt: string;
  fallbackTitle: string;
  kind?: 'hero' | 'desk';
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    const Icon = kind === 'desk' ? BookOpen : Sparkles;
    return (
      <div className="stu-story-fallback" aria-label={alt}>
        <Icon size={28} />
        <span>{fallbackTitle}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

function formatTicketDay(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return {month: 'CLASS', day: '—'};
  return {
    month: d.toLocaleDateString('en-GB', {month: 'short'}).toUpperCase(),
    day: String(d.getDate()),
  };
}

function getMeetingHost(url: string | null): string {
  const safe = safeExternalUrl(url);
  if (!safe) return '';
  try {
    return new URL(safe).hostname.replace(/^www\./, '');
  } catch {
    return 'Video room';
  }
}

export default function StudentDashboard({
  studentName,
  activeTab,
  setActiveTab,
  data,
  onRefresh,
}: StudentDashboardProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState('');

  const firstName = (studentName || 'Friend').trim().split(/\s+/)[0] || 'Friend';
  const nowIso = new Date().toISOString();

  const upcomingSessions = data.sessions.filter(
    (s) => s.status === 'scheduled' && s.ends_at >= nowIso,
  );
  const pastOrOtherSessions = data.sessions.filter(
    (s) => s.status !== 'scheduled' || s.ends_at < nowIso,
  );
  const readyTickets = upcomingSessions.filter((s) => Boolean(safeExternalUrl(s.meet_url)));
  const nextSession = upcomingSessions[0] ?? null;

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  async function copyMeetingLink(session: ClassSessionItem) {
    const safeUrl = safeExternalUrl(session.meet_url);
    if (!safeUrl) return;
    try {
      await navigator.clipboard.writeText(safeUrl);
      setCopiedId(session.id);
      setTimeout(() => {
        setCopiedId((curr) => (curr === session.id ? null : curr));
      }, 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  async function handleDownloadMaterial(mat: ClassMaterialItem) {
    setDownloadError('');
    setDownloadingId(mat.id);
    try {
      await downloadMaterialFile(mat.id, mat.file_name);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Could not download file.');
    } finally {
      setDownloadingId((curr) => (curr === mat.id ? null : curr));
    }
  }

  function renderMaterialsCard() {
    if (!data.materials || data.materials.length === 0) return null;
    return (
      <section className="stu-card">
        <div className="stu-section-head">
          <div>
            <h3>Class worksheets &amp; files</h3>
            <p>Materials shared by your teachers and administrator</p>
          </div>
        </div>
        {downloadError && (
          <div className="stu-alert is-error" role="status">
            <span>{downloadError}</span>
            <button type="button" onClick={() => setDownloadError('')}>
              Dismiss
            </button>
          </div>
        )}
        <div className="stu-material-list">
          {data.materials.map((mat) => (
            <article key={mat.id} className="stu-material-row">
              <div className="stu-material-info">
                <div className="stu-meta-inline tabular">
                  <span>{mat.group_name}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatFileSize(mat.size_bytes)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatShortDate(mat.created_at)}</span>
                </div>
                <h4>{mat.title}</h4>
                {mat.description && <p>{mat.description}</p>}
              </div>
              <button
                type="button"
                className="stu-btn-ghost"
                disabled={downloadingId === mat.id}
                onClick={() => void handleDownloadMaterial(mat)}
              >
                <Download size={15} />
                <span>{downloadingId === mat.id ? 'Opening…' : 'Download'}</span>
              </button>
            </article>
          ))}
        </div>
      </section>
    );
  }

  function renderClassTicket(session: ClassSessionItem) {
    const url = safeExternalUrl(session.meet_url);
    const badge = formatTicketDay(session.starts_at);
    const host = getMeetingHost(session.meet_url);
    const isCopied = copiedId === session.id;

    return (
      <article key={session.id} className="stu-class-ticket">
        <div className="stu-ticket-main">
          <div className="stu-date-block">
            <span>{badge.month}</span>
            <strong>{badge.day}</strong>
          </div>

          <div className="stu-ticket-info">
            <div className="stu-meta-inline tabular">
              <span className="stu-ticket-code">{session.ticket_code || 'CLASS TICKET'}</span>
              <span aria-hidden="true">·</span>
              <span>{formatShortDate(session.starts_at)}</span>
              <span aria-hidden="true">·</span>
              <span>{formatTimeRange(session.starts_at, session.ends_at)}</span>
            </div>

            <h4>
              {session.group_name}
              {session.title ? ` — ${session.title}` : ''}
            </h4>

            <span className={`stu-state-line ${url ? 'is-ok' : 'is-warn'}`}>
              {url ? (
                <>
                  <CheckCircle2 size={14} /> Meeting link shared
                </>
              ) : (
                <>
                  <Clock size={14} /> Link arriving before class
                </>
              )}
            </span>
          </div>
        </div>

        <div className="stu-ticket-stub">
          {url ? (
            <>
              <span className="stu-link-host">{host}</span>
              <div className="stu-stub-actions">
                <a
                  className="stu-btn-cobalt"
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>Join class</span>
                  <ArrowUpRight size={15} />
                </a>
                <button
                  type="button"
                  className="stu-btn-ghost"
                  onClick={() => void copyMeetingLink(session)}
                >
                  {isCopied ? <Check size={14} /> : <Copy size={14} />}
                  <span>{isCopied ? 'Copied!' : 'Copy link'}</span>
                </button>
              </div>
            </>
          ) : (
            <span className="dash-muted">Your admin will share the meeting link soon</span>
          )}
        </div>
      </article>
    );
  }

  if (activeTab === 'overview') {
    const nextMeetUrl = nextSession ? safeExternalUrl(nextSession.meet_url) : null;

    let heroHeadline = `Welcome back, ${firstName}!`;
    let heroCopy =
      'Your English Clubhouse keeps your class tickets, live meeting links, and teacher notes all in one cheerful spot.';
    if (nextSession && nextMeetUrl) {
      heroHeadline = `Your class ticket is ready, ${firstName}!`;
      heroCopy = `${nextSession.group_name} meets on ${formatShortDate(nextSession.starts_at)} (${formatTimeRange(nextSession.starts_at, nextSession.ends_at)}). Grab your headphones and hop in when it starts!`;
    } else if (nextSession) {
      heroHeadline = `See you in class soon, ${firstName}!`;
      heroCopy = `Your next session with ${nextSession.group_name} is on ${formatShortDate(nextSession.starts_at)}. Your meeting link will pop onto your ticket before class.`;
    }

    return (
      <>
        <section className="stu-hero">
          <div className="stu-hero-copy">
            <span className="stu-kicker">The English Room · Student Clubhouse</span>
            <h1>{heroHeadline}</h1>
            <p>{heroCopy}</p>
            <div className="stu-hero-actions">
              {nextMeetUrl ? (
                <a
                  className="stu-btn-cobalt"
                  href={nextMeetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>Join live class</span>
                  <ArrowUpRight size={16} />
                </a>
              ) : (
                <button
                  type="button"
                  className="stu-btn-primary"
                  onClick={() => setActiveTab('classes')}
                >
                  <Ticket size={16} />
                  <span>Open class tickets</span>
                </button>
              )}

              <button
                type="button"
                className="stu-btn-ghost"
                onClick={() => setActiveTab('classes')}
              >
                <CalendarDays size={16} />
                <span>All class tickets</span>
              </button>
            </div>
          </div>

          <div className="stu-hero-media">
            <StoryImage
              src={heroClubhouseImg}
              alt="Sunny London street corner with red telephone booth and students heading to class"
              fallbackTitle="The English Room Clubhouse"
              kind="hero"
            />
          </div>
        </section>

        <section className="stu-stat-grid" aria-label="Your classroom summary">
          <button
            type="button"
            className="stu-stat-tile"
            onClick={() => setActiveTab('classes')}
          >
            <span className="stu-stat-icon is-cobalt">
              <Ticket size={24} />
            </span>
            <span className="stu-stat-meta">
              <span className="stu-stat-label">Shared class tickets</span>
              <strong className="stu-stat-value tabular">{readyTickets.length}</strong>
              <span className="stu-stat-sub">
                {readyTickets.length > 0
                  ? 'With live meeting links ready'
                  : 'Waiting for next meeting link'}
              </span>
            </span>
          </button>

          <button
            type="button"
            className="stu-stat-tile"
            onClick={() => setActiveTab('classes')}
          >
            <span className="stu-stat-icon is-mint">
              <CalendarDays size={24} />
            </span>
            <span className="stu-stat-meta">
              <span className="stu-stat-label">Upcoming classes</span>
              <strong className="stu-stat-value tabular">{upcomingSessions.length}</strong>
              <span className="stu-stat-sub">
                {nextSession
                  ? `Next: ${formatShortDate(nextSession.starts_at)}`
                  : 'No dates scheduled yet'}
              </span>
            </span>
          </button>

          <button
            type="button"
            className="stu-stat-tile"
            onClick={() => setActiveTab('announcements')}
          >
            <span className="stu-stat-icon is-sun">
              <Users size={24} />
            </span>
            <span className="stu-stat-meta">
              <span className="stu-stat-label">My groups</span>
              <strong className="stu-stat-value tabular">{data.groups.length}</strong>
              <span className="stu-stat-sub">
                {data.groups.length > 0
                  ? data.groups.map((g) => g.name).join(', ')
                  : 'Group assignment coming soon'}
              </span>
            </span>
          </button>
        </section>

        <div className="stu-two-col">
          <section className="stu-card stu-card-sky">
            <div className="stu-section-head">
              <div>
                <h2>Next class ticket</h2>
                <p>Tap your meeting link when class time arrives</p>
              </div>
              <button
                type="button"
                className="stu-link-btn"
                onClick={() => setActiveTab('classes')}
              >
                All tickets <ArrowRight size={14} />
              </button>
            </div>

            {nextSession ? (
              renderClassTicket(nextSession)
            ) : (
              <div className="stu-empty">
                <Ticket size={24} />
                <p>No class tickets yet. Your teacher or admin will share your next class soon.</p>
              </div>
            )}
          </section>

          <section className="stu-card">
            <div className="stu-section-head">
              <div>
                <h2>Teacher pinboard</h2>
                <p>Latest notes and reminders for your group</p>
              </div>
              <button
                type="button"
                className="stu-link-btn"
                onClick={() => setActiveTab('announcements')}
              >
                See all <ArrowRight size={14} />
              </button>
            </div>

            {data.announcements.length === 0 ? (
              <div className="stu-empty">
                <Megaphone size={24} />
                <p>No teacher notes on the pinboard right now.</p>
              </div>
            ) : (
              <div className="stu-compare-list">
                {data.announcements.slice(0, 2).map((ann) => (
                  <article key={ann.id} className="stu-note-card">
                    <div className="stu-meta-inline tabular">
                      <span>{ann.group_name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatShortDate(ann.published_at)}</span>
                    </div>
                    <h4>{ann.title}</h4>
                    <p>{ann.body}</p>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>

        <section className="stu-card">
          <div className="stu-section-head">
            <div>
              <h2>My groups</h2>
              <p>The small groups you learn and practise with</p>
            </div>
          </div>
          {data.groups.length === 0 ? (
            <div className="stu-empty">
              <Users size={24} />
              <p>You aren&apos;t placed in a group yet — check back soon!</p>
            </div>
          ) : (
            <div className="stu-club-grid">
              {data.groups.map((g, idx) => (
                <article key={g.id} className={`stu-club-card tone-${idx % 4}`}>
                  <div className="stu-meta-inline">
                    <BookOpen size={14} />
                    <span>Group {idx + 1}</span>
                  </div>
                  <h4>{g.name}</h4>
                  <p>{g.description || 'Small-group conversation and English practice'}</p>
                </article>
              ))}
            </div>
          )}
        </section>
      </>
    );
  }

  if (activeTab === 'classes') {
    return (
      <>
        <section className="stu-banner-art">
          <div className="stu-hero-copy">
            <span className="stu-kicker">Live Classroom Passes</span>
            <h2>Your class tickets</h2>
            <p>
              {readyTickets.length > 0
                ? `You have ${readyTickets.length} class ${readyTickets.length === 1 ? 'ticket' : 'tickets'} with meeting links shared by your administrator.`
                : upcomingSessions.length > 0
                  ? `You have ${upcomingSessions.length} upcoming class${upcomingSessions.length === 1 ? '' : 'es'}. Meeting links appear on each ticket as soon as they are shared.`
                  : 'When your teacher or administrator shares a class ticket, it will appear right here.'}
            </p>
            <div className="stu-hero-actions">
              <button
                type="button"
                className="stu-btn-ghost"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
              >
                <RefreshCw size={15} />
                <span>{refreshing ? 'Checking…' : 'Refresh tickets'}</span>
              </button>
            </div>
          </div>
          <div className="stu-banner-art-img">
            <StoryImage
              src={classDeskImg}
              alt="Cheerful study desk with headphones, notebook, and laptop ready for English class"
              fallbackTitle="Class Tickets"
              kind="desk"
            />
          </div>
        </section>

        <section className="stu-card">
          <div className="stu-section-head">
            <div>
              <h3>Upcoming class tickets</h3>
              <p>Tap &ldquo;Join class&rdquo; to open the meeting room for your lesson</p>
            </div>
          </div>

          {upcomingSessions.length === 0 ? (
            <div className="stu-empty">
              <Ticket size={24} />
              <p>No upcoming class tickets are scheduled right now.</p>
            </div>
          ) : (
            <div className="stu-compare-list">
              {upcomingSessions.map((s) => renderClassTicket(s))}
            </div>
          )}
        </section>

        {renderMaterialsCard()}

        {pastOrOtherSessions.length > 0 && (
          <section className="stu-card">
            <div className="stu-section-head">
              <div>
                <h3>Earlier &amp; updated classes</h3>
                <p>Previous sessions or dates that changed</p>
              </div>
            </div>
            <div className="stu-stamp-grid">
              {pastOrOtherSessions.map((s) => (
                <article key={s.id} className="stu-stamp-card">
                  <div className="stu-meta-inline tabular">
                    <span>{s.ticket_code || 'TICKET'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatShortDate(s.starts_at)}</span>
                  </div>
                  <h4>{s.group_name}</h4>
                  <span className="dash-muted tabular">
                    {formatTimeRange(s.starts_at, s.ends_at)}
                  </span>
                  <span
                    className={`stu-state-line ${
                      s.status === 'cancelled' || s.status === 'skipped' ? 'is-warn' : 'is-ok'
                    }`}
                  >
                    <Clock size={14} />
                    {s.status.charAt(0).toUpperCase() + s.status.slice(1)}
                  </span>
                </article>
              ))}
            </div>
          </section>
        )}
      </>
    );
  }

  return (
    <>
      <section className="stu-card">
        <div className="stu-section-head">
          <div>
            <h2>Classroom notice board</h2>
            <p>Updates and reminders pinned by your teachers and administrator</p>
          </div>
        </div>
        {data.announcements.length === 0 ? (
          <div className="stu-empty">
            <Megaphone size={24} />
            <p>Nothing pinned to the notice board yet.</p>
          </div>
        ) : (
          <div className="stu-note-grid">
            {data.announcements.map((ann) => (
              <article key={ann.id} className="stu-note-card">
                <div className="stu-meta-inline tabular">
                  <span>{ann.group_name}</span>
                  <span aria-hidden="true">·</span>
                  <span>{ann.author_name}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatShortDate(ann.published_at)}</span>
                </div>
                <h4>{ann.title}</h4>
                <p>{ann.body}</p>
              </article>
            ))}
          </div>
        )}
      </section>

      {data.materials && data.materials.length > 0 ? (
        renderMaterialsCard()
      ) : (
        <section className="stu-card">
          <div className="stu-section-head">
            <div>
              <h3>Class worksheets &amp; files</h3>
              <p>Handouts, worksheets, and audio clips shared with your groups</p>
            </div>
          </div>
          <div className="stu-empty">
            <FolderOpen size={24} />
            <p>No class files have been shared yet.</p>
          </div>
        </section>
      )}
    </>
  );
}
