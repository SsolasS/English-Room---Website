import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, BookOpen, CalendarDays, ChevronDown, CircleHelp, Menu, ShieldCheck, X } from 'lucide-react';
const BoothScene = lazy(() => import('./BoothScene'));

type Panel = 'signin' | 'join' | null;
type SignedInUser = { id:string; email:string; name:string; role:'student'|'owner'|'admin' };
const welcomeConfig = {
  language: 'en',
  heading: 'English, in conversation.',
  supporting: 'A thoughtful place to find your voice.',
  introduction: 'Small groups. Real teachers. Room to grow.',
  cta: 'Explore the way we learn',
  timing: { delay: 0.5, stagger: 0.12 },
  position: { x: '66%', y: '44%' },
};

export default function App() {
  const [panel, setPanel] = useState<Panel>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [signedIn, setSignedIn] = useState<SignedInUser|null>(null);

  useEffect(() => {
    document.documentElement.lang = welcomeConfig.language;
  }, []);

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
  return <main>
    <header className="nav-shell">
      <a className="brand" href="#home" aria-label="The English Room home"><span className="brand-mark">E</span><span>THE ENGLISH ROOM</span></a>
      <nav className={menuOpen ? 'nav-links is-open' : 'nav-links'} aria-label="Main navigation">
        <a href="#approach" onClick={() => setMenuOpen(false)}>Our approach</a>
        <a href="#learning" onClick={() => setMenuOpen(false)}>Learning</a>
        <a href="#questions" onClick={() => setMenuOpen(false)}>Questions</a>
        <button className="mobile-signin" onClick={() => { signedIn?setSignedIn(signedIn):setPanel('signin'); setMenuOpen(false); }}>{signedIn?'My learning':'Sign in'}</button>
      </nav>
      <div className="nav-actions">{signedIn?<button className="join-button" onClick={()=>setSignedIn(signedIn)}>My learning <ArrowUpRight size={15}/></button>:<><button className="signin" onClick={() => setPanel('signin')}>Sign in</button><button className="join-button" onClick={openJoin}>Join us <ArrowUpRight size={15}/></button></>}</div>
      <button className="menu-toggle" onClick={() => setMenuOpen(v => !v)} aria-label={menuOpen ? 'Close menu' : 'Open menu'}>{menuOpen ? <X/> : <Menu/>}</button>
    </header>

    <section id="home" className="hero">
      <div className="hero-copy">
        <span className="eyebrow"><span className="status-dot"/> ENGLISH, TAUGHT WITH INTENTION</span>
        <h1>Find your<br/><em>own words.</em></h1>
        <p className="hero-description">A more human way to learn English. Thoughtful teaching, small groups and the confidence to take part.</p>
        <div className="hero-buttons"><button className="primary-button" onClick={openJoin}>Begin your story <ArrowRight size={16}/></button><button className="text-button" onClick={() => document.querySelector('#approach')?.scrollIntoView({behavior:'smooth'})}>Discover our approach <ArrowDown size={15}/></button></div>
      </div>
      <div className="scene-wrap" aria-label="Interactive 3D London telephone booth">
        <Suspense fallback={<div className="scene-loading" aria-label="Loading the telephone booth"><span/></div>}><BoothScene config={welcomeConfig}/></Suspense>
      </div>
      <a className="scroll-cue" href="#approach" aria-label="Scroll to our approach"><span>SCROLL TO EXPLORE</span><i/></a>
    </section>

    <section id="approach" className="approach-section section-pad">
      <div className="section-kicker"><span>01</span><span>OUR APPROACH</span></div>
      <div className="approach-grid"><h2>Language lives<br/>in the <em>everyday.</em></h2><div className="approach-copy"><p>Learning a language is more than memorising the rules. It is the small courage of speaking up, the pleasure of being understood, and the connections that follow.</p><p>We build calm, welcoming classrooms where practice feels purposeful and progress feels like your own.</p><button className="underlined-link" onClick={() => document.querySelector('#learning')?.scrollIntoView({behavior:'smooth'})}>How learning works <ArrowRight size={15}/></button></div></div>
    </section>

    <section id="learning" className="learning-section section-pad"><div className="section-kicker"><span>02</span><span>THE LEARNING EXPERIENCE</span></div><div className="learning-header"><h2>A little more<br/>room to <em>grow.</em></h2><p>Steady progress, made together. Every part of the experience is designed to make learning feel clear, supportive and connected to real life.</p></div><div className="learning-list"><article><span>01</span><div><h3>Learn in a small group</h3><p>Join a welcoming class where you have time to practise, ask questions and be heard.</p></div><BookOpen/></article><article><span>02</span><div><h3>Find your rhythm</h3><p>A consistent weekly schedule gives new language time to settle in.</p></div><CalendarDays/></article><article><span>03</span><div><h3>Keep your progress close</h3><p>Your learning space brings together upcoming sessions, useful materials and updates.</p></div><ShieldCheck/></article></div></section>

    <section className="invite-section"><div className="invite-orbit"/><span className="section-kicker"><span>03</span><span>YOUR NEXT CHAPTER</span></span><h2>Come in.<br/><em>Let's begin.</em></h2><p>Tell us a little about what you want to learn. We'll help you find the right next step.</p><button className="light-button" onClick={openJoin}>Start a conversation <ArrowUpRight size={16}/></button><span className="invite-foot">SMALL GROUPS · HUMAN TEACHING · ROOM TO GROW</span></section>

    <section id="questions" className="questions-section section-pad"><div className="section-kicker"><span>04</span><span>A FEW THINGS YOU MAY WONDER</span></div><div className="questions-grid"><h2>Good to<br/><em>know.</em></h2><div className="faq-list"><details><summary>How do I get started?<ChevronDown size={16}/></summary><p>Share your details through the enquiry form and our team will get in touch about your goals and suitable class options.</p></details><details><summary>Who will I learn with?<ChevronDown size={16}/></summary><p>You'll learn with a small group and a teacher who guides the class, makes space for practice and helps you build confidence.</p></details><details><summary>Where can I see my classes?<ChevronDown size={16}/></summary><p>Once your registration is reviewed and your account is approved, your personal learning space will show your schedule and class updates.</p></details></div></div></section>

    <footer><a className="brand footer-brand" href="#home"><span className="brand-mark">E</span><span>THE ENGLISH ROOM</span></a><span>ENGLISH, IN CONVERSATION.</span><a href="#home">BACK TO TOP ↑</a><span>© THE ENGLISH ROOM 2026</span></footer>
    {panel && <AccountPanel mode={panel} close={() => setPanel(null)} onAuthenticated={u=>{setSignedIn(u);setPanel(null)}}/>}
    {signedIn&&<Portal user={signedIn} close={()=>setSignedIn(null)}/>}
  </main>
}

function AccountPanel({mode, close,onAuthenticated}:{mode:Exclude<Panel,null>;close:()=>void;onAuthenticated:(u:SignedInUser)=>void}) {
  const [status,setStatus]=useState('');
  const isJoin=mode==='join';
  async function submit(e:React.FormEvent<HTMLFormElement>) { e.preventDefault();const formElement=e.currentTarget;setStatus('');const form=new FormData(formElement);const body=isJoin?{name:form.get('name'),email:form.get('email'),password:form.get('password'),goal:''}:{email:form.get('email'),password:form.get('password')};try{const r=await fetch(isJoin?'/api/auth/register':'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),credentials:'same-origin'});const data=await r.json();if(!r.ok){setStatus(data.error||'The request could not be completed.');return;}if(isJoin){setStatus(data.message||'Check your email to continue.');formElement.reset();return;}onAuthenticated(data.user as SignedInUser)}catch{setStatus('We could not reach the account service. Try again shortly.');} }
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><section className="account-panel" role="dialog" aria-modal="true" aria-labelledby="panel-heading"><button className="close-button" onClick={close} aria-label="Close"><X size={20}/></button><span className="eyebrow"><span className="status-dot"/> THE ENGLISH ROOM</span><h2 id="panel-heading">{isJoin?'Start with a hello.':'Welcome back.'}</h2><p>{isJoin?'Tell us about yourself and what you would like to work towards.':'Your learning space is ready when your account is approved.'}</p><form onSubmit={submit}>{isJoin&&<label>Your name<input name="name" autoComplete="name" required maxLength={100} placeholder="How should we address you?"/></label>}<label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} placeholder="you@example.com"/></label><label>Password<input name="password" type="password" autoComplete={isJoin?'new-password':'current-password'} required minLength={isJoin?12:1} maxLength={128} placeholder={isJoin?'At least 12 characters':'Your password'}/></label><button className="primary-button panel-submit" type="submit">{isJoin?'Send an enquiry':'Sign in'} <ArrowRight size={16}/></button></form>{status&&<p className="form-status" role="status">{status}</p>}<span className="panel-note"><CircleHelp size={14}/> {isJoin?'Your registration is reviewed before access is granted.':'Need help? Get in touch.'}</span></section></div>
}

function Portal({user,close}:{user:SignedInUser;close:()=>void}) {
  const [rows,setRows]=useState<any[]>([]),[message,setMessage]=useState('Loading…');
  async function load(){const path=user.role==='student'?'/api/student/sessions':user.role==='admin'?'/api/admin/registrations':'/api/owner/groups';try{const r=await fetch(path,{credentials:'same-origin'}),d=await r.json();if(!r.ok)throw new Error(d.error);setRows(user.role==='student'?d.sessions:user.role==='admin'?d.registrations:d.groups);setMessage('')}catch(e){setRows([]);setMessage(e instanceof Error?e.message:'Could not load your learning space.')}}
  useEffect(()=>{void load()},[]);
  async function review(id:string,action:'approve'|'reject'){const r=await fetch(`/api/admin/registrations/${id}/${action}`,{method:'POST',credentials:'same-origin'});if(r.ok){setMessage(`Registration ${action}ed.`);void load()}else{const d=await r.json();setMessage(d.error||'Action failed.')}}
  async function logout(){await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin'});close()}
  const title=user.role==='student'?'Your learning':user.role==='owner'?'Teaching overview':'Registration review';
  return <div className="modal-backdrop portal-backdrop"><section className="portal-panel" role="dialog" aria-modal="true" aria-labelledby="portal-title"><header><div><span className="eyebrow"><span className="status-dot"/> {user.role.toUpperCase()} SPACE</span><h2 id="portal-title">{title}</h2><p>{user.name} · {user.email}</p></div><div className="portal-actions"><button className="portal-close" onClick={close} aria-label="Close"><X/></button><button className="signout" onClick={logout}>Sign out</button></div></header>{message&&<p className="portal-message" role="status">{message}</p>}{rows.length===0&&!message&&<div className="empty-state"><span className="empty-icon">—</span><h3>{user.role==='student'?'A little space to begin.':user.role==='admin'?'No registrations to review.':'No groups created yet.'}</h3><p>{user.role==='student'?'Your upcoming sessions will appear here once you have been assigned to a group.':'New records will appear here when they are added.'}</p></div>}<div className="portal-list">{rows.map(row=><article key={row.id} className="portal-row">{user.role==='student'?<><span className="portal-date">{new Date(row.starts_at).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'})}</span><div><h3>{row.group_name}</h3><p>{new Date(row.starts_at).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})} – {new Date(row.ends_at).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})}</p></div>{row.meet_url&&<a className="meet-link" href={row.meet_url} target="_blank" rel="noreferrer">Join session ↗</a>}</>:user.role==='admin'?<><div><h3>{row.display_name}</h3><p>{row.email} · {row.learning_goal||'No learning goal supplied'}{!row.email_verified_at?' · Email not verified':''}</p></div><div className="review-actions"><button disabled={!row.email_verified_at} onClick={()=>void review(row.id,'approve')}>Approve</button><button onClick={()=>void review(row.id,'reject')}>Reject</button></div></>:<><div><h3>{row.name}</h3><p>{row.student_count} enrolled</p></div><span className="group-state">ACTIVE</span></>}</article>)}</div></section></div>
}
