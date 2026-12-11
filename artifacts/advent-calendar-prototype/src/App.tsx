import { type ReactNode, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import './app.css';
import {
  ArrowLeft, ArrowRight, BookOpen, Check, ChevronRight, CircleHelp, Clock3,
  Gift, LockKeyhole, Sparkles, Users, WandSparkles, Leaf, ShieldCheck,
} from 'lucide-react';
import {
  Link,
  Route,
  Switch,
  useParams,
  useLocation,
  Router as WouterRouter,
} from 'wouter';

const queryClient = new QueryClient();

type Calendar = {
  id: string; title: string; goal: string; type: string; theme: string;
  ownership: 'owned' | 'shared'; progress: number;
};
type CalendarDay = {
  dayNumber: number; state: 'complete' | 'available' | 'locked';
  title: string; body: string; image?: string;
};
type CalendarDraft = {
  goal: string; type: ActivityKind; typeDetail: string; artMode: 'coloring' | 'image';
  progressiveDifficulty: boolean; theme: string;
};
type ActivityKind = 'Art' | 'Build' | 'Prompt' | 'Recipe' | 'Quiz' | 'Challenge' | 'Mini-lesson';
type SampleKey = 'gentle' | 'curious' | 'focused';
type Sample = { label: string; title: string; body: string; extra?: string };

const tutorialCalendar: Calendar = {
  id: 'advent-calendar-creator', title: 'Advent Calendar Creator',
  goal: 'Learn the little steps behind a meaningful 24-day learning ritual.',
  type: 'Mini-lesson', theme: 'Pine & paper', ownership: 'owned', progress: 2,
};
const days: CalendarDay[] = [
  { dayNumber: 1, state: 'complete', title: 'Choose one thing to learn', body: 'A good calendar begins with a goal that feels clear and personal. Think of something you have been curious about, then name it in a few words.' },
  { dayNumber: 2, state: 'complete', title: 'Make it delightfully small', body: 'Twenty-four days works best when each day feels easy to begin. A tiny lesson, a short practice, or one useful idea is plenty.' },
  { dayNumber: 3, state: 'available', title: 'Start with one small promise', body: 'Your calendar turns a learning goal into a gentle daily ritual. Each day offers one little step, so you can build momentum without making a big plan.' },
  ...Array.from({ length: 21 }, (_, index) => ({
    dayNumber: index + 4, state: 'locked' as const,
    title: 'A note about your next day',
    body: 'A small step is waiting when this day opens.',
  })),
];
const lessons: Record<number, { title: string; body: string; prompt: string }> = {
  1: { title: 'Choose one thing to learn', body: days[0].body, prompt: 'What would you love to know a little more about?' },
  2: { title: 'Make it delightfully small', body: days[1].body, prompt: 'Keep each day light enough to fit into real life.' },
  3: { title: 'Start with one small promise', body: days[2].body, prompt: 'Today: write down one thing you hope to learn this season.' },
};
const sharedCalendars = [
  { title: 'Tiny Italian, Every Morning', subject: 'Italian · 24 small lessons', author: 'Mara Bellini', initials: 'MB', progress: 9, note: 'A little language before the kettle boils.' },
  { title: 'Draw a Winter Bird', subject: 'Sketching · 24 prompts', author: 'Theo Park', initials: 'TP', progress: 14, note: 'One loose, lovely sketch each day.' },
  { title: 'The Art of Better Bread', subject: 'Baking · 24 tiny practices', author: 'June Holloway', initials: 'JH', progress: 5, note: 'From first fold to a proper crust.' },
];

function Header({ active }: { active?: 'dashboard' | 'create' }) {
  return <header className="topbar">
    <Link className="brand" href="/dashboard" data-testid="link-brand">
      <span className="brand-mark">24</span><span className="brand-name">Day by Day</span>
    </Link>
    <nav className="nav" aria-label="Main navigation">
      <Link href="/dashboard" aria-current={active === 'dashboard' ? 'page' : undefined} data-testid="link-calendars">My calendars</Link>
      <Link href="/create" aria-current={active === 'create' ? 'page' : undefined} data-testid="link-create">Create</Link>
      <Link className="profile" href="/dashboard" aria-label="Demo profile" data-testid="link-demo-profile">D</Link>
    </nav>
  </header>;
}

function Shell({ children, active }: { children: ReactNode; active?: 'dashboard' | 'create' }) {
  return <div className="daybyday"><Header active={active} />{children}</div>;
}

function SignIn() {
  const [, setLocation] = useLocation();
  return <div className="daybyday">
    <header className="topbar">
      <Link className="brand" href="/" data-testid="link-brand">
        <span className="brand-mark">24</span><span className="brand-name">Day by Day</span>
      </Link>
      <Link className="nav" href="/dashboard" data-testid="link-preview-dashboard">Preview dashboard <ArrowRight size={14} /></Link>
    </header>
    <main className="page signin">
      <section className="signin-art">
        <p className="eyebrow">A gentler way to learn</p>
        <h1 className="display">Make room for<br />a little wonder.</h1>
        <p className="body-copy">Pick up where your next good habit begins. Twenty-four small steps, tucked into one lovely daily ritual.</p>
        <div className="keepsake" aria-hidden="true">
          <div className="paper">
            <span className="paper-kicker">a little each day</span>
            <div className="paper-grid">{Array.from({ length: 8 }, (_, i) => <span key={i}>{String(i + 1).padStart(2, '0')}</span>)}</div>
            <span className="paper-title">Day by Day</span>
          </div>
          <span className="seal">24</span>
        </div>
        <div className="signin-footer"><span className="initials">M</span><span>Made for curious minds and slow mornings</span></div>
      </section>
      <section className="signin-form">
        <span className="demo-note"><ShieldCheck size={13} /> DEMO ENTRY · NO ACCOUNT</span>
        <h2>Your next day<br />is waiting.</h2>
        <p className="body-copy">This prototype has no real sign-in. Continue to explore the sample calendars without entering personal details.</p>
        <button className="btn signin-submit" type="button" onClick={() => setLocation('/dashboard')} data-testid="button-demo-continue">
          Continue to the demo <ArrowRight size={16} />
        </button>
        <p className="small-muted" style={{ marginTop: 15 }}>No email or password is requested, stored, or sent.</p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 34, color: '#92978b', fontSize: 10 }}>
          <span style={{ height: 1, background: '#e4dccd', flex: 1 }} />One small step at a time<span style={{ height: 1, background: '#e4dccd', flex: 1 }} />
        </div>
      </section>
    </main>
  </div>;
}

function Dashboard() {
  return <Shell active="dashboard"><main className="page">
    <section className="welcome">
      <div className="welcome-copy">
        <p className="eyebrow">Your little corner of the season</p>
        <h1 className="display">Make room for a little wonder.</h1>
        <p className="body-copy">A good habit grows one small day at a time. Pick up where you left off, or borrow a little inspiration from someone you know.</p>
        <Link href="/create" className="btn" data-testid="button-create-calendar"><Sparkles size={16} /> Make a calendar <ArrowRight size={15} /></Link>
      </div>
      <div className="welcome-art" aria-hidden="true"><div className="art-sun" /><div className="branch" /><div className="ticket"><small>A SMALL THING, DAILY</small><strong>24</strong><small>DAYS TO GROW</small></div></div>
    </section>
    <section className="owned-section" aria-labelledby="owned-heading">
      <div className="section-head"><div><p className="eyebrow">Made by you</p><h2 id="owned-heading">Your calendars</h2></div><span className="count-pill">1 calendar</span></div>
      <Link href="/calendar/advent-calendar-creator" className="owned-card" data-testid="card-owned-tutorial">
        <div className="owned-visual"><div className="owned-paper"><em>A DAY BY DAY GUIDE</em><strong>The Advent<br />Calendar Creator</strong><span>24 days to make it yours</span></div><span className="yours">YOUR STARTING POINT</span></div>
        <div className="owned-info">
          <span className="tagline">YOUR STARTING POINT</span><h3>Advent Calendar Creator</h3>
          <p>Learn the little steps behind a meaningful 24-day learning ritual.</p>
          <div className="owned-meta"><span><BookOpen size={14} /> Tutorial calendar</span><span><Clock3 size={14} /> About 5 min a day</span><span><span style={{ width: 6, height: 6, borderRadius: '50%', background: '#86a16d' }} /> Ready when you are</span></div>
        </div>
      </Link>
    </section>
    <section className="shared-section" aria-labelledby="shared-heading">
      <div className="section-head"><div><p className="eyebrow">A little kindness, passed along</p><h2 id="shared-heading">Shared with you</h2><p className="section-intro">Three tiny journeys someone thought you might like.</p></div><span className="shared-count"><Users size={14} /> 3 shared</span></div>
      <div className="shared-grid">{sharedCalendars.map((calendar, index) => <Link key={calendar.title} href="/calendar/advent-calendar-creator" className="shared-card" data-testid={`card-shared-${index + 1}`}>
        <div className="shared-card-top"><span className="mini-calendar"><small>DAY</small><strong>24</strong></span><span style={{ color: '#7d8778', fontSize: 9, fontWeight: 750 }}>{calendar.progress} of 24 opened</span></div>
        <h3>{calendar.title}</h3><p className="subject">{calendar.subject}</p><p className="note">{calendar.note}</p>
        <div className="progress-track"><span style={{ width: `${calendar.progress / 24 * 100}%` }} /></div>
        <div className="share-footer"><span className="share-avatar">{calendar.initials}</span>Shared by {calendar.author}<ChevronRight size={15} style={{ marginLeft: 'auto' }} /></div>
      </Link>)}</div>
      <Link className="text-link" href="/calendar/advent-calendar-creator">See what’s inside a calendar <ArrowRight size={14} /></Link>
    </section>
    <aside className="bottom-note"><span className="mini-calendar"><strong>24</strong></span><span><strong>No catching up required.</strong> These calendars are made for your own pace.</span></aside>
  </main></Shell>;
}

function DayTile({ day, onOpen }: { day: CalendarDay; onOpen: () => void }) {
  const isComplete = day.state === 'complete';
  const isAvailable = day.state === 'available';
  return <button type="button" className={`day-tile ${isComplete ? 'complete' : isAvailable ? 'available' : ''}`} disabled={day.state === 'locked'} onClick={onOpen} aria-label={`Day ${day.dayNumber}, ${day.state}`} title={day.state === 'locked' ? 'This day is not available yet' : day.title} data-testid={`button-day-${day.dayNumber}`}>
    <span className="day-num">{String(day.dayNumber).padStart(2, '0')}{isComplete ? <Check size={15} /> : isAvailable ? <Sparkles size={14} /> : <LockKeyhole size={12} />}</span>
    <span className="day-status">{isComplete ? 'Opened' : isAvailable ? 'Open today' : 'Soon'}</span>
  </button>;
}

function CalendarPage() {
  const [, setLocation] = useLocation();
  const params = useParams<{ calendarId: string }>();
  const [selectedDay, setSelectedDay] = useState(3);
  const lesson = lessons[selectedDay] ?? lessons[3];
  const openDay = (day: CalendarDay) => {
    if (day.state !== 'locked') setLocation(`/calendar/${params.calendarId || tutorialCalendar.id}/day/${day.dayNumber}`);
  };
  return <Shell><main className="page">
    <Link href="/dashboard" className="guide-back" data-testid="link-back-dashboard"><ArrowLeft size={15} /> Back to my calendars</Link>
    <div className="guide-grid">
      <section>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 9, color: '#a76a32' }}><Gift size={16} /><p className="eyebrow" style={{ margin: 0 }}>A little guide to getting started</p></div>
        <h1 className="display guide-title">The Advent Calendar Creator</h1>
        <p className="body-copy" style={{ maxWidth: 620 }}>Twenty-four gentle steps to turn a learning goal into a ritual you’ll look forward to. Open a day to see how Day by Day works.</p>
        <div className="guide-legend"><span><i className="legend-dot" /> Opened</span><span><i className="legend-dot available" /> Available today</span><span><i className="legend-dot locked" /> Opens soon</span></div>
        <section className="calendar-board" aria-label="24-day Advent calendar">
          <div className="board-head"><div><span className="board-kicker">Your December ritual</span><strong>A little learning, every day</strong></div><span className="opened-pill"><Clock3 size={13} /> 3 of 24 days</span></div>
          <div className="days-grid">{days.map(day => <DayTile key={day.dayNumber} day={day} onOpen={() => { setSelectedDay(day.dayNumber); openDay(day); }} />)}</div>
          <div className="board-foot"><span>A small step counts.</span><strong><Check size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />Ready when you are</strong></div>
        </section>
        <div className="note-box"><CircleHelp size={16} style={{ flex: 'none', color: '#a76a32', marginTop: 1 }} /><span><strong>A note on the little locks:</strong> For this preview, days 1 and 2 are complete, day 3 is ready, and the rest are waiting their turn. The published tutorial content is fixed for everyone.</span></div>
      </section>
      <aside className="side-stack">
        <div className="lesson-card">
          <div className="lesson-card-head"><div className="lesson-meta"><span><BookOpen size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />DAY {String(selectedDay).padStart(2, '0')}</span><span>{selectedDay < 3 ? 'COMPLETED' : '2 MIN READ'}</span></div><h2>{lesson.title}</h2><p>{lesson.body}</p></div>
          <div className="lesson-content"><span className="prompt-kicker">A tiny prompt</span><blockquote>{lesson.prompt}</blockquote><div className="entry-foot"><Sparkles size={14} />One small step is enough.</div>
            <button className="btn lesson-cta" type="button" onClick={() => openDay(days[selectedDay - 1])} data-testid="button-open-selected-day">Open day {selectedDay} <ChevronRight size={15} /></button>
          </div>
        </div>
        <div className="create-callout"><p className="eyebrow">Your turn</p><h3>Make a calendar of your own.</h3><p>Choose a goal, set a pace, and fill the days with little discoveries.</p><Link href="/create" className="text-link" data-testid="link-create-from-calendar">Create a calendar <ArrowRight size={14} /></Link></div>
      </aside>
    </div>
  </main></Shell>;
}

function DayEntry() {
  const params = useParams<{ calendarId: string; dayNumber: string }>();
  const [, setLocation] = useLocation();
  const dayNumber = Number(params.dayNumber);
  const lesson = lessons[dayNumber];
  if (!lesson || ![1, 2, 3].includes(dayNumber)) return <NotFound />;
  return <div className="daybyday"><Header /><main className="day-screen">
    <article className="day-entry"><div className="day-entry-inner">
      <div className="day-entry-top"><span>THE ADVENT CALENDAR CREATOR</span><span>DAY {String(dayNumber).padStart(2, '0')} / 24</span></div>
      <div className="day-entry-number">{String(dayNumber).padStart(2, '0')}</div>
      <p className="eyebrow">A small step, just for today</p>
      <h1>{lesson.title}</h1>
      <p className="body-copy">{lesson.body}</p>
      <div className="entry-prompt">{lesson.prompt}</div>
      <div className="entry-foot"><Sparkles size={15} />One small step is enough. There’s no need to catch up.</div>
      <div className="entry-actions">
        <Link href={`/calendar/${params.calendarId || tutorialCalendar.id}`} className="btn soft" data-testid="link-return-calendar"><ArrowLeft size={15} /> Return to calendar</Link>
        {dayNumber < 3 ? <button type="button" className="btn" onClick={() => setLocation(`/calendar/${params.calendarId || tutorialCalendar.id}/day/${dayNumber + 1}`)} data-testid="button-next-day">Next open day <ArrowRight size={15} /></button> : <Link href="/create" className="btn" data-testid="link-make-calendar">Make your own calendar <ArrowRight size={15} /></Link>}
      </div>
    </div></article>
  </main></div>;
}

const typeConfig: Record<ActivityKind, { detailLabel: string; detail: string; format: string; description: string; samples: Record<SampleKey, Sample> }> = {
  Art: { detailLabel: 'What should the art show?', detail: 'A winter woodland scene', format: 'IMAGE-FIRST ENTRY', description: 'Choose a coloring page or a finished standalone image. A title is optional.', samples: {
    gentle: { label: 'Coloring page', title: 'A tiny winter fox', body: 'An image-only coloring page; a title is optional.' },
    curious: { label: 'Quiet scene', title: 'A quiet snowy forest', body: 'Standalone image; no extra activity is implied.' },
    focused: { label: 'Woodland', title: 'Woodland friends', body: 'A printable coloring-page style image.' },
  } },
  Build: { detailLabel: 'What should the build images inspire?', detail: 'Small winter-inspired objects someone could make', format: 'IMAGE-ONLY BUILD REFERENCE', description: 'Each day shows an image reference. The app does not create a 3D model or STL file.', samples: {
    gentle: { label: 'Pocket planter', title: 'Pocket planter', body: 'A reference image for an object to model or make.' },
    curious: { label: 'Cable holder', title: 'Cable holder', body: 'A reference image only. Make the model separately.' },
    focused: { label: 'Window ornament', title: 'Window ornament', body: 'An object reference; no model or STL is generated.' },
  } },
  Prompt: { detailLabel: 'What should each day’s prompt invite?', detail: 'Notice one small thing that made today better', format: 'SHORT TEXT + SOFT BACKGROUND', description: 'A few thoughtful words over a subtle, low-contrast background.', samples: {
    gentle: { label: 'Gentle start', title: 'What felt like a small win today?', body: 'A few words are enough. Let the day settle before you answer.' },
    curious: { label: 'A little stretch', title: 'What would you like to make more room for?', body: 'Name one thing you want to carry into tomorrow.' },
    focused: { label: 'More focused', title: 'What changed when you kept showing up?', body: 'Notice a detail you might have missed at the start.' },
  } },
  Recipe: { detailLabel: 'What kind of recipes should appear?', detail: 'Easy, cozy winter breakfasts', format: 'IMAGE + RECIPE', description: 'Pair an image with ingredients and steps; some days may be text-only.', samples: {
    gentle: { label: 'Simple', title: 'Warm apple porridge', body: 'Oats simmered with apple, cinnamon, and a little maple.', extra: '15 min · 5 ingredients · ingredients and steps' },
    curious: { label: 'A little more', title: 'Crisp-edged potato cakes', body: 'Grated potato, herbs, and a hot pan make a cozy breakfast.', extra: '25 min · 7 ingredients · ingredients and steps' },
    focused: { label: 'Weekend recipe', title: 'Spiced pear loaf', body: 'A tender loaf with ripe pears, warm spice, and a crunchy oat top.', extra: '50 min · 9 ingredients · ingredients and steps' },
  } },
  Quiz: { detailLabel: 'What should the quiz cover?', detail: 'Everyday nature and winter traditions', format: 'QUESTION + ANSWER REVEAL', description: 'A question appears first, followed by a fixed answer and explanation.', samples: {
    gentle: { label: 'One question', title: 'Which birds stay through winter?', body: 'A small question to make you look twice at the world outside.', extra: 'Answer and explanation included' },
    curious: { label: 'A little stretch', title: 'Why do some leaves change color?', body: 'Choose an answer, then reveal the short explanation.', extra: 'Answer and explanation included' },
    focused: { label: 'More to think about', title: 'How do animals prepare for winter?', body: 'Connect a few clues before checking the answer.', extra: 'Answer and explanation included' },
  } },
  Challenge: { detailLabel: 'What should each day ask someone to try?', detail: 'Small creative exercises that fit into a few minutes', format: 'TASK + COMPLETION CUE', description: 'A concrete action with a few clear steps or constraints.', samples: {
    gentle: { label: 'Small first step', title: 'Make something from three lines', body: 'Use only three lines. Turn them into a tiny drawing, pattern, or idea.', extra: 'One small task' },
    curious: { label: 'Try a new way', title: 'Change one everyday routine', body: 'Pick one small habit and try doing it in a different order today.', extra: 'One small task' },
    focused: { label: 'Build on it', title: 'Combine two things you learned', body: 'Use two ideas from earlier days to make one small finished thing.', extra: 'One small task' },
  } },
  'Mini-lesson': { detailLabel: 'What should the mini-lessons teach?', detail: 'One useful idea about how plants grow', format: 'IDEA + EXAMPLE', description: 'A short explanation with an example and an optional source.', samples: {
    gentle: { label: 'One idea', title: 'Plants lean toward light', body: 'A shoot can grow toward a light source. This response is called phototropism.', extra: 'Example: turn a plant' },
    curious: { label: 'Add an example', title: 'Roots follow water', body: 'Roots can grow toward moisture in the soil, helping a plant find what it needs.', extra: 'Example: follow the damp soil' },
    focused: { label: 'Connect the ideas', title: 'Leaves help make food', body: 'Leaves use light, water, and carbon dioxide to make sugars the plant can use.', extra: 'Example: trace the ingredients' },
  } },
};
const themeChoices = ['Pine & paper', 'Cranberry quilt', 'Midwinter sky'];
const typeIcons: Record<ActivityKind, string> = { Art: 'ART', Build: 'BUILD', Prompt: '—', Recipe: 'B', Quiz: 'Q?', Challenge: 'TRY', 'Mini-lesson': 'IDEA' };

function Generator() {
  const [, setLocation] = useLocation();
  const [draft, setDraft] = useState<CalendarDraft>({
    goal: 'Make winter days feel a little cozier', type: 'Recipe', typeDetail: typeConfig.Recipe.detail,
    artMode: 'coloring', progressiveDifficulty: false, theme: themeChoices[0],
  });
  const [sample, setSample] = useState<SampleKey>('gentle');
  const config = typeConfig[draft.type];
  const activeSample = config.samples[sample];
  const update = <K extends keyof CalendarDraft>(key: K, value: CalendarDraft[K]) => setDraft(previous => ({ ...previous, [key]: value }));
  const changeType = (type: ActivityKind) => { update('type', type); update('typeDetail', typeConfig[type].detail); setSample('gentle'); };
  const sampleKeys: SampleKey[] = ['gentle', 'curious', 'focused'];
  const sampleDescription = sample === 'gentle' ? 'A softer first step.' : sample === 'curious' ? 'A playful prompt to explore.' : 'A more involved entry.';
  return <Shell active="create"><main className="page">
    <div className="generator-intro"><div><p className="eyebrow">A small ritual, made for you</p><h1 className="display">Make room for a little wonder.</h1><p className="body-copy">Start with a goal, type, and theme. Explore how they shape a sample day. Nothing is generated or saved in this demo.</p></div><span className="demo-note"><ShieldCheck size={13} /> LOCAL PREVIEW ONLY</span></div>
    <div className="generator-layout">
      <section className="form-panel">
        <div className="section-kicker"><span>First, the good part</span><span>01 / 03</span></div>
        <label className="form-title" htmlFor="goal">What should this calendar be about?</label>
        <p className="help">Describe the goal, theme, or idea you want to build around.</p>
        <textarea id="goal" className="textarea-field" maxLength={240} rows={3} value={draft.goal} onChange={event => update('goal', event.target.value)} data-testid="input-calendar-goal" />
        <div className="input-foot"><span>Specific is lovely, but not required.</span><span>{draft.goal.length} / 240</span></div>
        <div className="divider" />
        <div className="section-kicker"><span>Choose a calendar type</span><span>02 / 03</span></div>
        <label className="form-title" htmlFor="calendar-type">Type of calendar</label>
        <p className="help">The type shapes the entry format and first-day preview.</p>
        <select id="calendar-type" className="select-field" value={draft.type} onChange={event => changeType(event.target.value as ActivityKind)} data-testid="select-calendar-type">
          {Object.keys(typeConfig).map(type => <option key={type} value={type}>{type}</option>)}
        </select>
        {draft.type === 'Art' && <label className="detail-label">Art format
          <select className="select-field" value={draft.artMode} onChange={event => update('artMode', event.target.value as CalendarDraft['artMode'])} data-testid="select-art-mode">
            <option value="coloring">Coloring page</option><option value="image">Standalone image</option>
          </select>
        </label>}
        <label className="detail-label" htmlFor="type-detail">{config.detailLabel}
          <input id="type-detail" className="text-field" value={draft.typeDetail} onChange={event => update('typeDetail', event.target.value)} data-testid="input-type-detail" />
        </label>
        <div className="output-note"><span className="output-label">{draft.type === 'Build' ? 'IMAGE-ONLY REFERENCE' : config.format}</span><span>{draft.type === 'Art' ? `${draft.artMode === 'coloring' ? 'Coloring page' : 'Standalone image'}; title optional. ` : ''}{config.description}</span></div>
        <label className="check-row"><input type="checkbox" checked={draft.progressiveDifficulty} onChange={event => update('progressiveDifficulty', event.target.checked)} data-testid="checkbox-progressive-difficulty" /><span><strong>Make each day more difficult</strong><small>Increase complexity gradually across 24 days where it fits this type.</small></span></label>
        <div className="divider" />
        <div className="section-kicker"><span>Set the scene</span><span>03 / 03</span></div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><span className="form-title">Choose a whole-calendar theme</span><span className="output-label">FREE</span></div>
        <p className="help">A little wrapping paper for all 24 days.</p>
        <div className="themes" role="group" aria-label="Calendar themes">{themeChoices.map((theme, index) => <button key={theme} className={`theme-option ${draft.theme === theme ? 'selected' : ''}`} type="button" aria-pressed={draft.theme === theme} onClick={() => update('theme', theme)} data-testid={`button-theme-${index + 1}`}>
          <span className={`swatch ${index === 1 ? 'quilt' : index === 2 ? 'sky' : ''}`}><span className="swatch-card">24</span></span><strong>{theme}</strong><small>Included</small>{draft.theme === theme && <span className="theme-check"><Check size={11} /></span>}
        </button>)}</div>
      </section>
      <aside>
        <section className="preview-card">
          <div className="preview-top"><span>A peek behind door one</span><span className="preview-day">DAY 01 OF 24</span></div>
          <div className={`preview-paper theme-${themeChoices.indexOf(draft.theme)}`}>
            <div className="preview-paper-top"><span>YOUR DAY ONE</span><span>01 / 24</span></div>
            <div className={`preview-illustration ${draft.type.toLowerCase().replace('-', '')}`} aria-hidden="true"><span className={`illustration-mark ${draft.type === 'Build' || draft.type === 'Challenge' || draft.type === 'Mini-lesson' ? 'word' : ''}`}>{draft.type === 'Art' && draft.artMode === 'coloring' ? 'COLOR' : typeIcons[draft.type]}</span></div>
            {draft.type !== 'Build' && <div className="preview-copy">
              <span className="mini-kicker">{draft.type === 'Art' ? 'OPTIONAL TITLE' : draft.type === 'Prompt' ? 'TODAY’S PROMPT' : draft.type === 'Quiz' ? 'TODAY’S QUESTION' : draft.type === 'Challenge' ? 'TODAY’S CHALLENGE' : draft.type === 'Mini-lesson' ? 'TODAY’S MINI-LESSON' : 'TODAY’S RECIPE'}</span>
              <h2>{activeSample.title}</h2><p>{draft.type === 'Art' ? `${activeSample.body} ${draft.artMode === 'coloring' ? 'Coloring page' : 'Standalone image'}.` : activeSample.body}</p>
              {draft.type === 'Recipe' && <div className="extra"><strong>INGREDIENTS &amp; STEPS</strong>{activeSample.extra}. Image is optional.</div>}
              {['Quiz', 'Challenge', 'Mini-lesson'].includes(draft.type) && <div className="extra"><strong>{draft.type === 'Quiz' ? 'AFTER YOU ANSWER' : draft.type === 'Challenge' ? 'TO TRY TODAY' : 'EXAMPLE'}</strong>{activeSample.extra}</div>}
              {draft.type === 'Art' && <div className="extra">Image-first entry · title optional</div>}
            </div>}
            {draft.type === 'Build' && <div className="preview-copy"><span className="mini-kicker">IMAGE-ONLY BUILD REFERENCE</span><h2>{activeSample.title}</h2><p>Reference image only. No 3D model or STL file.</p></div>}
            <div className="preview-paper-foot"><span>ONE THING AT A TIME</span><span>01 — 24</span></div>
          </div>
          <p className="help" style={{ margin: '10px 0 0' }}>Preview of your first day · Sample only · {draft.theme}<br />Goal: {draft.goal || 'Your idea will appear here.'}</p>
        </section>
        <section className="sample-card">
          <div className="sample-card-head"><div><span className="eyebrow">A few sample entries</span><h3>See how the day can change.</h3></div><WandSparkles size={18} /></div>
          <div className="sample-tabs" role="tablist" aria-label="Sample entries">{sampleKeys.map(key => <button key={key} type="button" role="tab" aria-selected={sample === key} className={sample === key ? 'active' : ''} onClick={() => setSample(key)} data-testid={`button-sample-${key}`}>{config.samples[key].label}</button>)}</div>
          <div className="sample-explain"><Leaf size={14} style={{ flex: 'none', color: '#6f8b6c' }} /><span><strong>{sampleDescription}</strong> Your goal, type, and optional difficulty setting shape the sample. This is a local preview only; no AI generation or saved calendar.</span></div>
        </section>
      </aside>
    </div>
    <section className="rules"><div><p className="eyebrow">The promise of Day by Day</p><h2>Small enough to keep.</h2></div><div className="rule"><span className="rule-num">01</span><span><strong>Gentle by design.</strong><br />One small thing at a time.</span></div><div className="rule"><span className="rule-num">02</span><span><strong>Safe and thoughtful.</strong><br />No dangerous content.</span></div><div className="rule"><span className="rule-num">03</span><span><strong>One shared version.</strong><br />Published content is the same for everyone.</span></div></section>
    <div className="generator-bottom"><p><LockKeyhole size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />Your answers stay in this page only.</p><button className="btn" type="button" onClick={() => setLocation('/calendar/advent-calendar-creator')} data-testid="button-preview-calendar">Preview the tutorial calendar <ArrowRight size={15} /></button></div>
    <p className="disclaimer">This is a front-end prototype. Nothing is generated, created, or saved.</p>
  </main></Shell>;
}

function Router() {
  return (
    // Keep a shared shell (sidebar, navbar) outside the boundary so it
    // survives a page crash.
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={SignIn} />
        <Route path="/dashboard" component={Dashboard} />
        <Route path="/create" component={Generator} />
        <Route path="/calendar/:calendarId/day/:dayNumber" component={DayEntry} />
        <Route path="/calendar/:calendarId" component={CalendarPage} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
