import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, BookOpen, CalendarDays, ChevronDown, Menu, MessageCircle, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import AccountPanel, { type AccountPanelMode } from './components/AccountPanel';
import Dashboard from './components/Dashboard';
import { apiFetch, setSessionToken } from './lib/api';
import { auth } from './lib/firebase';
import type { SetupStatus, SignedInUser } from './types/portal';
import speakingClubImg from './assets/images/home_speaking_club_1796076019943.jpg';
import ticketsDeskImg from './assets/images/home_tickets_desk_1796076020370.jpg';
import progressStarsImg from './assets/images/home_progress_stars_1796076020839.jpg';

const BoothScene = lazy(() => import('./BoothScene'));

const welcomeConfig = {
  language: 'en',
  heading: 'English, in conversation.',
  supporting: 'A thoughtful place to find your voice.',
  introduction: 'Small groups. Real teachers. Room to grow.',
  cta: 'Explore the way we learn',
  timing: { delay: 0.5, stagger: 0.12 },
  position: { x: '66%', y: '44%' },
};

type PromptTopic = 'story' | 'choices' | 'describe' | 'show';

const PROMPT_DECK: Record<PromptTopic, {label: string; items: Array<{question: string; starter: string}>}> = {
  story: {
    label: 'Storytelling',
    items: [
      {
        question: 'If you stepped inside a London red telephone booth and it took you anywhere for one afternoon, where would you go?',
        starter: 'I would open the door in... and the first thing I would see is...',
      },
      {
        question: 'Invent a brand-new sandwich with three unusual ingredients and convince your group to try a bite.',
        starter: 'Hear me out—my signature sandwich combines... because it tastes...',
      },
      {
        question: 'A friendly pigeon drops a tiny brass key on your windowsill. What does it unlock?',
        starter: 'When I picked up the key, I noticed a tiny engraving that said...',
      },
    ],
  },
  choices: {
    label: 'Would You Rather',
    items: [
      {
        question: 'Would you rather have a backpack that is always lighter than a feather or shoes that never get muddy?',
        starter: 'I would definitely choose... because on rainy school mornings...',
      },
      {
        question: 'Would you rather speak every language to animals for a day or understand every joke in the world?',
        starter: 'Talking to animals would be amazing because my first question would be...',
      },
      {
        question: 'Would you rather live in a treehouse above Hyde Park or a cosy houseboat on the river?',
        starter: 'A houseboat sounds better to me since every morning I could...',
      },
    ],
  },
  describe: {
    label: 'Quick Describe',
    items: [
      {
        question: 'Describe your favourite snack using three lively adjectives without saying its name—can your group guess it?',
        starter: 'It is crunchy on the outside, warm inside, and usually eaten when...',
      },
      {
        question: 'Tell us about the cosiest corner in your home using only sound and colour words.',
        starter: 'My favourite spot is pale yellow, quiet except for..., and soft like...',
      },
      {
        question: 'Explain how to play your favourite game in three clear steps.',
        starter: 'First you set up..., next everyone takes turns..., and you win by...',
      },
    ],
  },
  show: {
    label: 'Show & Tell',
    items: [
      {
        question: 'Pick any object within arm’s reach right now. Why is it secretly the most useful thing on your desk?',
        starter: 'At first glance this looks ordinary, yet without it I could never...',
      },
      {
        question: 'Which book, comic, or film scene always makes you laugh, and what happens right before the funny line?',
        starter: 'My favourite part starts when the main character tries to...',
      },
      {
        question: 'If our English club designed a mascot together, what animal would it be and what hat would it wear?',
        starter: 'Our mascot should be a... wearing a... because...',
      },
    ],
  },
};

export default function App() {
  const [panel, setPanel] = useState<AccountPanelMode | null>(null);
  const [resetToken, setResetToken] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [signedIn, setSignedIn] = useState<SignedInUser | null>(null);
  const [portalOpen, setPortalOpen] = useState(false);
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [promptTopic, setPromptTopic] = useState<PromptTopic>('story');
  const [promptIndex, setPromptIndex] = useState(0);
  const [showStarter, setShowStarter] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  useEffect(() => {
    document.documentElement.lang = welcomeConfig.language;
  }, []);

  const refreshSetupStatus = () => {
    void apiFetch<SetupStatus>('/api/setup/status')
      .then((res) => setSetupStatus(res))
      .catch(() => undefined);
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('reset_token');
    if (token) {
      setResetToken(token);
      setPanel('reset');
      window.history.replaceState({}, '', window.location.pathname);
    }

    let active = true;
    void apiFetch<{user: SignedInUser | null}>('/api/auth/me')
      .then((res) => {
        if (active && res.user) setSignedIn(res.user);
      })
      .catch(() => undefined);

    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) return;
      void (async () => {
        try {
          const idToken = await fbUser.getIdToken();
          setSessionToken(idToken);
          const res = await apiFetch<{user: SignedInUser}>('/api/auth/firebase', {
            method: 'POST',
            body: JSON.stringify({idToken}),
          });
          if (active && res.user) {
            setSignedIn(res.user);
            refreshSetupStatus();
          }
        } catch {
          // Ignore pending/unverified or signed-out Firebase states
        }
      })();
    });

    refreshSetupStatus();
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (panel) refreshSetupStatus();
  }, [panel]);

  useEffect(() => {
    const locked = Boolean(panel) || Boolean(signedIn && portalOpen);
    if (!locked) return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [panel, signedIn, portalOpen]);

  useEffect(() => {
    let audio: AudioContext | undefined;
    const playButtonSound = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest('button, [role="button"]')) return;
      audio ??= new AudioContext();
      if (audio.state === 'suspended') void audio.resume();
      const now = audio.currentTime;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(660, now);
      oscillator.frequency.exponentialRampToValueAtTime(880, now + 0.055);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.035, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(now);
      oscillator.stop(now + 0.12);
    };
    document.addEventListener('click', playButtonSound);
    return () => { document.removeEventListener('click', playButtonSound); void audio?.close(); };
  }, []);

  const openJoin = () => setPanel('join');
  const workspaceLabel = signedIn?.role === 'student' ? 'My learning' : 'Dashboard';
  const activeTopicDeck = PROMPT_DECK[promptTopic];
  const activePrompt = activeTopicDeck.items[promptIndex % activeTopicDeck.items.length];

  const markImageFailed = (key: string) => {
    setFailedImages((prev) => (prev[key] ? prev : {...prev, [key]: true}));
  };

  return <main>
    <header className="nav-shell">
      <a className="brand" href="#home" aria-label="The English Room home"><span className="brand-mark">E</span><span>THE ENGLISH ROOM</span></a>
      <nav className={menuOpen ? 'nav-links is-open' : 'nav-links'} aria-label="Main navigation">
        <a href="#approach" onClick={() => setMenuOpen(false)}>Club warm-up</a>
        <a href="#learning" onClick={() => setMenuOpen(false)}>Inside the club</a>
        <a href="#questions" onClick={() => setMenuOpen(false)}>Questions</a>
        <button className="mobile-signin" onClick={() => { signedIn ? setPortalOpen(true) : setPanel('signin'); setMenuOpen(false); }}>{signedIn ? workspaceLabel : 'Sign in'}</button>
      </nav>
      <div className="nav-actions">
        {signedIn ? (
          <button className="join-button" onClick={() => setPortalOpen(true)}>
            {workspaceLabel} <ArrowUpRight size={15}/>
          </button>
        ) : (
          <>
            <button className="signin" onClick={() => setPanel('signin')}>Sign in</button>
            <button className="join-button" onClick={openJoin}>Join us <ArrowUpRight size={15}/></button>
          </>
        )}
      </div>
      <button className="menu-toggle" onClick={() => setMenuOpen(v => !v)} aria-label={menuOpen ? 'Close menu' : 'Open menu'}>{menuOpen ? <X/> : <Menu/>}</button>
    </header>

    <section id="home" className="hero">
      <div className="hero-copy animate-fade-in-up">
        <span className="eyebrow">SMALL-GROUP ENGLISH CLUBS</span>
        <h1>Find your<br/><em>own words.</em></h1>
        <p className="hero-description">Lively small groups, playful speaking prompts, and real teachers who make every lesson feel welcoming.</p>
        <div className="hero-buttons">
          <button className="primary-button" onClick={openJoin}>Begin your story <ArrowRight size={16}/></button>
          <button className="text-button" onClick={() => document.querySelector('#approach')?.scrollIntoView({behavior:'smooth'})}>Try a speaking prompt <ArrowDown size={15}/></button>
        </div>
        <p className="hero-booth-hint">Click the London booth beside you to open its door.</p>
      </div>
      <div className="scene-wrap" aria-label="Interactive 3D London telephone booth">
        <Suspense fallback={<div className="scene-loading" aria-label="Loading the telephone booth"><span/></div>}><BoothScene config={welcomeConfig}/></Suspense>
      </div>
      <a className="scroll-cue" href="#approach" aria-label="Scroll to speaking warm-up"><span>SCROLL TO PLAY</span><i/></a>
      <div className="hero-orbit" aria-hidden="true"/>
    </section>

    <section id="approach" className="approach-section section-pad">
      <div className="section-kicker"><span>01</span><span>SPEAK OUT LOUD</span></div>
      <div className="home-approach-split">
        <div className="home-approach-lead">
          <h2>Language lives<br/>in the <em>everyday.</em></h2>
          <p>Learning English should never feel like filling in endless silent worksheets. Every club session opens with a quick warm-up prompt so young learners start talking, laughing, and building confidence from minute one.</p>
          <div className="home-rhythm-notes">
            <div><span>01</span><p>Pick a playful prompt and try out new words in a low-pressure circle.</p></div>
            <div><span>02</span><p>Use a sentence starter whenever you need a quick springboard.</p></div>
            <div><span>03</span><p>Get warm, real-time coaching from your teacher alongside friends.</p></div>
          </div>
        </div>

        <div className="home-prompt-board" aria-label="Interactive conversation starter game">
          <div className="home-prompt-top">
            <div>
              <span className="home-prompt-kicker">Try a 30-second warm-up</span>
              <h3>Clubhouse Prompt Jar</h3>
            </div>
            <button
              type="button"
              className="home-shuffle-btn"
              onClick={() => {
                setPromptIndex((i) => (i + 1) % activeTopicDeck.items.length);
                setShowStarter(false);
              }}
            >
              <RefreshCw size={14}/> New prompt
            </button>
          </div>

          <div className="home-topic-tabs" role="tablist" aria-label="Speaking prompt topics">
            {(Object.keys(PROMPT_DECK) as PromptTopic[]).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={promptTopic === key}
                className={`home-topic-tab ${promptTopic === key ? 'is-active' : ''}`}
                onClick={() => {
                  setPromptTopic(key);
                  setPromptIndex(0);
                  setShowStarter(false);
                }}
              >
                {PROMPT_DECK[key].label}
              </button>
            ))}
          </div>

          <div className="home-prompt-card">
            <p className="home-prompt-question">{activePrompt.question}</p>
            {showStarter && (
              <div className="home-prompt-starter">
                <span>Sentence starter</span>
                <p>“{activePrompt.starter}”</p>
              </div>
            )}
          </div>

          <div className="home-prompt-foot">
            <button
              type="button"
              className="home-starter-toggle"
              onClick={() => setShowStarter((v) => !v)}
            >
              <MessageCircle size={15}/>
              <span>{showStarter ? 'Hide starter phrase' : 'Need a starter phrase?'}</span>
            </button>
            <button type="button" className="underlined-link" onClick={openJoin}>
              Join a live club <ArrowRight size={15}/>
            </button>
          </div>
        </div>
      </div>
    </section>

    <section id="learning" className="learning-section section-pad">
      <div className="section-kicker"><span>02</span><span>INSIDE THE CLUBHOUSE</span></div>
      <div className="learning-header">
        <h2>A little more<br/>room to <em>grow.</em></h2>
        <p>Everything students and parents need lives in one bright, easy clubhouse—live class tickets, shared materials, and friendly answer-key checks.</p>
      </div>

      <div className="home-showcase-grid">
        <article className="home-showcase-card tone-rose">
          <div className="home-showcase-media">
            {failedImages.clubCard ? (
              <div className="home-art-fallback"><BookOpen size={26}/><strong>Small speaking groups</strong></div>
            ) : (
              <img
                src={speakingClubImg}
                alt="Students chatting together with word cards and a teacher"
                referrerPolicy="no-referrer"
                onError={() => markImageFailed('clubCard')}
              />
            )}
          </div>
          <div className="home-showcase-body">
            <span className="home-card-step">01 · Speaking Clubs</span>
            <h3>Small groups where everyone gets a turn</h3>
            <p>Friendly cohorts keep classes intimate so shy speakers feel comfortable jumping into conversations and storytelling games.</p>
          </div>
        </article>

        <article className="home-showcase-card tone-sky">
          <div className="home-showcase-media">
            {failedImages.ticketsCard ? (
              <div className="home-art-fallback"><CalendarDays size={26}/><strong>Weekly class tickets</strong></div>
            ) : (
              <img
                src={ticketsDeskImg}
                alt="Study desk with class video call and crimson class ticket"
                referrerPolicy="no-referrer"
                onError={() => markImageFailed('ticketsCard')}
              />
            )}
          </div>
          <div className="home-showcase-body">
            <span className="home-card-step">02 · Class Tickets & Files</span>
            <h3>One-click links and ready-to-download sheets</h3>
            <p>No hunting through emails before class. Weekly schedules, live meeting tickets, and teacher worksheets wait right inside My learning.</p>
          </div>
        </article>

        <article className="home-showcase-card tone-mint">
          <div className="home-showcase-media">
            {failedImages.starsCard ? (
              <div className="home-art-fallback"><ShieldCheck size={26}/><strong>Clear answer keys</strong></div>
            ) : (
              <img
                src={progressStarsImg}
                alt="Colorful open notebook with flashcards, green checkmarks, and stars"
                referrerPolicy="no-referrer"
                onError={() => markImageFailed('starsCard')}
              />
            )}
          </div>
          <div className="home-showcase-body">
            <span className="home-card-step">03 · Assessments & Results</span>
            <h3>Instant answer comparisons that actually teach</h3>
            <p>Learners submit short assessments and immediately see their answers side-by-side with the teacher’s answer key.</p>
          </div>
        </article>
      </div>
    </section>

    <section className="invite-section">
      <div className="invite-orbit"/>
      <span className="section-kicker"><span>03</span><span>YOUR NEXT CHAPTER</span></span>
      <h2>Come in.<br/><em>Your seat is waiting.</em></h2>
      <p>Tell us a little about the learner and their goals. We’ll match them with a welcoming group and share their first class ticket.</p>
      <button className="light-button" onClick={openJoin}>Start a conversation <ArrowUpRight size={16}/></button>
      <span className="invite-foot">Small groups · Live teachers · Weekly class tickets</span>
    </section>

    <section id="questions" className="questions-section section-pad">
      <div className="section-kicker"><span>04</span><span>A FEW THINGS YOU MAY WONDER</span></div>
      <div className="questions-grid">
        <h2>Good to<br/><em>know.</em></h2>
        <div className="faq-list">
          <details>
            <summary>How do we join a group?<ChevronDown size={16}/></summary>
            <p>Send a quick enquiry through Join us. Once our team approves your spot, you’ll have instant access to the student clubhouse with your group schedule and class tickets.</p>
          </details>
          <details>
            <summary>Who will my child learn with?<ChevronDown size={16}/></summary>
            <p>Learners join a small, age-friendly club led by a real teacher who keeps everyone engaged with storytelling, everyday chat, and practical feedback.</p>
          </details>
          <details>
            <summary>Where do class links and study files live?<ChevronDown size={16}/></summary>
            <p>Inside My learning, every upcoming session appears as a Class Ticket with its meeting link alongside shared teacher worksheets and assessment results.</p>
          </details>
        </div>
      </div>
    </section>

    <footer><a className="brand footer-brand" href="#home"><span className="brand-mark">E</span><span>THE ENGLISH ROOM</span></a><span>English, in conversation.</span><a href="#home">Back to top ↑</a><span>© The English Room 2026</span></footer>

    {panel && (
      <AccountPanel
        mode={panel}
        resetToken={resetToken}
        setupStatus={setupStatus}
        close={() => setPanel(null)}
        onAuthenticated={(user) => {
          setSignedIn(user);
          setPanel(null);
          setPortalOpen(true);
        }}
        onSetupCompleted={() => {
          refreshSetupStatus();
        }}
      />
    )}

    {signedIn && portalOpen && (
      <Dashboard
        user={signedIn}
        close={() => setPortalOpen(false)}
        onSignedOut={() => {
          setSignedIn(null);
          setPortalOpen(false);
          refreshSetupStatus();
        }}
        onSessionExpired={() => {
          setSignedIn(null);
          setPortalOpen(false);
          refreshSetupStatus();
          setPanel('signin');
        }}
      />
    )}
  </main>;
}
