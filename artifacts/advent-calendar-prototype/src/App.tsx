import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import './app.css';
import {
  ArrowLeft, ArrowRight, BookOpen, Check, ChevronRight, CircleHelp, Clock3,
  Copy, Gift, LockKeyhole, Send, Share2, Sparkles, Users, WandSparkles, Leaf, ShieldCheck,
} from 'lucide-react';
import {
  generateCalendarDay,
  getGetCalendarQueryKey,
  getGetMeQueryKey,
  getListCalendarsQueryKey,
  useCreateCalendar,
  useDeleteCalendar,
  useGenerateCalendarDay,
  useGetCalendar,
  useGetMe,
  useGetSharedCalendar,
  useListCalendars,
  usePublishCalendar,
} from '@workspace/api-client-react';
import type {
  CalendarDetail as ApiCalendarDetail,
  CalendarSummary,
  CalendarType as ApiCalendarType,
  CurrentUser,
} from '@workspace/api-client-react';
import {
  Link,
  Route,
  Switch,
  useParams,
  useLocation,
  useSearch,
  Router as WouterRouter,
} from 'wouter';

const queryClient = new QueryClient();

type TutorialDay = {
  dayNumber: number; state: 'complete' | 'available' | 'locked' | 'empty';
  title: string; body: string; image?: string;
};
type CalendarDraft = {
  title: string; goal: string; type: ActivityKind; typeDetail: string; artMode: 'coloring' | 'image';
  progressiveDifficulty: boolean; theme: string;
};
type ActivityKind = 'Art' | 'Build' | 'Prompt' | 'Recipe' | 'Quiz' | 'Challenge' | 'Mini-lesson';
type SampleKey = 'gentle' | 'curious' | 'focused';
type Sample = { label: string; title: string; body: string; extra?: string };

const tutorialCalendarId = 'advent-calendar-creator';
const days: TutorialDay[] = [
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

const apiCalendarTypes: Record<ActivityKind, ApiCalendarType> = {
  Art: 'art',
  Build: 'build',
  Prompt: 'prompt',
  Recipe: 'recipe',
  Quiz: 'quiz',
  Challenge: 'challenge',
  'Mini-lesson': 'mini_lesson',
};

function signInHref(returnTo: string) {
  return `/api/login?returnTo=${encodeURIComponent(returnTo)}`;
}

function getErrorStatus(error: unknown): number | undefined {
  if (error && typeof error === 'object' && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === 'number' ? status : undefined;
  }
  return undefined;
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === 'object' && 'data' in error) {
    const data = (error as { data?: { message?: unknown } }).data;
    if (typeof data?.message === 'string') return data.message;
  }
  return fallback;
}

function calendarTypeLabel(type: ApiCalendarType): string {
  return type === 'mini_lesson'
    ? 'Mini-lesson'
    : type.charAt(0).toUpperCase() + type.slice(1);
}

function hasDayContent(day: ApiCalendarDetail['days'][number]): boolean {
  return Boolean(day.title?.trim() || day.body?.trim() || day.imageKey || Object.keys(day.content ?? {}).length);
}

function LoadingPage({ message = 'Loading your calendars…' }: { message?: string }) {
  return <main className="page"><div className="empty-state" role="status">{message}</div></main>;
}

function SignInRequired({ returnTo }: { returnTo: string }) {
  return <main className="page">
    <section className="empty-state">
      <p className="eyebrow">Your calendars are private</p>
      <h1 className="display" style={{ fontSize: 34 }}>Sign in to continue.</h1>
      <p className="body-copy">Use your Replit account to open this page and manage your calendars.</p>
      <a className="btn" href={signInHref(returnTo)} data-testid="link-sign-in-required">Sign in with Replit <ArrowRight size={15} /></a>
    </section>
  </main>;
}

function Header({ active, user }: { active?: 'dashboard' | 'create'; user?: CurrentUser }) {
  return <header className="topbar">
    <Link className="brand" href="/dashboard" data-testid="link-brand">
      <span className="brand-mark">24</span><span className="brand-name">Day by Day</span>
    </Link>
    <nav className="nav" aria-label="Main navigation">
      <Link href="/dashboard" aria-current={active === 'dashboard' ? 'page' : undefined} data-testid="link-calendars">My calendars</Link>
      <Link href="/create" aria-current={active === 'create' ? 'page' : undefined} data-testid="link-create">Create</Link>
      {user
        ? <a className="profile" href="/api/logout" aria-label={`Sign out${user.displayName ? ` ${user.displayName}` : ''}`} data-testid="link-sign-out">{user.displayName?.trim().charAt(0).toUpperCase() || 'U'}</a>
        : <a href={signInHref('/dashboard')} data-testid="link-sign-in">Sign in</a>}
    </nav>
  </header>;
}

function Shell({ children, active, user }: { children: ReactNode; active?: 'dashboard' | 'create'; user?: CurrentUser }) {
  return <div className="daybyday"><Header active={active} user={user} />{children}</div>;
}

function SignIn() {
  const [, setLocation] = useLocation();
  const account = useGetMe({ query: { retry: false, refetchOnWindowFocus: false } });
  useEffect(() => {
    if (account.data) setLocation('/dashboard');
  }, [account.data, setLocation]);
  return <div className="daybyday">
    <header className="topbar">
      <Link className="brand" href="/" data-testid="link-brand">
        <span className="brand-mark">24</span><span className="brand-name">Day by Day</span>
      </Link>
      <a className="nav" href={signInHref('/dashboard')} data-testid="link-sign-in-top">Sign in <ArrowRight size={14} /></a>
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
        <span className="demo-note"><ShieldCheck size={13} /> REPLIT ACCOUNT</span>
        <h2>Your next day<br />is waiting.</h2>
        <p className="body-copy">Sign in with Replit to create and share calendars. Day by Day never asks for your Replit password.</p>
        {account.isLoading && <p className="small-muted" role="status">Checking your sign-in…</p>}
        {account.isError && getErrorStatus(account.error) !== 401 && <p className="form-error" role="alert">{getErrorMessage(account.error, 'Sign-in is temporarily unavailable. Try again in a moment.')}</p>}
        <a className="btn signin-submit" href={signInHref('/dashboard')} data-testid="button-replit-sign-in">
          Sign in with Replit <ArrowRight size={16} />
        </a>
        <p className="small-muted" style={{ marginTop: 15 }}>Your account identity is stored securely by the app backend.</p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 34, color: '#92978b', fontSize: 10 }}>
          <span style={{ height: 1, background: '#e4dccd', flex: 1 }} />One small step at a time<span style={{ height: 1, background: '#e4dccd', flex: 1 }} />
        </div>
      </section>
    </main>
  </div>;
}

function Dashboard() {
  const account = useGetMe({ query: { retry: false } });
  const calendars = useListCalendars({ query: { enabled: Boolean(account.data), retry: false } });
  if (account.isLoading || (account.data && calendars.isLoading)) return <div className="daybyday"><Header user={account.data} /><LoadingPage /></div>;
  if (account.isError && getErrorStatus(account.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo="/dashboard" /></div>;
  if (!account.data) return <div className="daybyday"><Header /><SignInRequired returnTo="/dashboard" /></div>;
  if (calendars.isError && getErrorStatus(calendars.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo="/dashboard" /></div>;
  if (calendars.isError) return <Shell active="dashboard" user={account.data}><main className="page"><div className="empty-state" role="alert">{getErrorMessage(calendars.error, 'Your calendars could not be loaded. Refresh to try again.')}</div></main></Shell>;
  const calendarList = calendars.data ?? [];
  return <Shell active="dashboard" user={account.data}><main className="page">
    <section className="welcome">
      <div className="welcome-copy">
        <p className="eyebrow">Your little corner of the season</p>
        <h1 className="display">Welcome{account.data.displayName ? `, ${account.data.displayName.split(' ')[0]}` : ''}.</h1>
        <p className="body-copy">Build a gentle daily ritual around something you want to learn, practice, or make.</p>
        <Link href="/create" className="btn" data-testid="button-create-calendar"><Sparkles size={16} /> Make a calendar <ArrowRight size={15} /></Link>
      </div>
      <div className="welcome-art" aria-hidden="true"><div className="art-sun" /><div className="branch" /><div className="ticket"><small>A SMALL THING, DAILY</small><strong>24</strong><small>DAYS TO GROW</small></div></div>
    </section>
    <section className="owned-section" aria-labelledby="owned-heading">
      <div className="section-head"><div><p className="eyebrow">Made by you</p><h2 id="owned-heading">Your calendars</h2></div><span className="count-pill">{calendarList.length} {calendarList.length === 1 ? 'calendar' : 'calendars'}</span></div>
      {calendarList.length > 0 ? <div className="calendar-list">{calendarList.map((calendar: CalendarSummary) => <div className="calendar-list-item" key={calendar.id}>
        <Link href={`/calendar/${calendar.id}`} className="owned-card" data-testid={`card-calendar-${calendar.id}`}>
          <div className="owned-visual"><div className="owned-paper"><em>{calendar.status === 'published' ? 'SHARED CALENDAR' : 'CALENDAR DRAFT'}</em><strong>{calendar.title}</strong><span>24 little steps</span></div><span className="yours">{calendar.status.toUpperCase()}</span></div>
          <div className="owned-info">
            <span className="tagline">{calendarTypeLabel(calendar.type)} · {calendar.theme.name}</span><h3>{calendar.title}</h3>
            <p>{calendar.goal}</p>
            <div className="owned-meta"><span><BookOpen size={14} /> 24 days</span><span><Clock3 size={14} /> {calendar.status === 'published' ? `${calendar.unlockedDays} open` : 'Draft'}</span><span>{calendar.status === 'published' ? 'Published' : 'Not published'}</span></div>
          </div>
        </Link>
        {calendar.shareToken && <div className="calendar-share-actions"><CopyShareLinkButton shareToken={calendar.shareToken} label="Copy share link" /><a className="text-link calendar-share-link" href={`/share/${calendar.shareToken}`} data-testid={`link-share-${calendar.id}`}>Open public page <ArrowRight size={14} /></a></div>}
      </div>)}</div> : <div className="empty-state"><strong>No calendars yet.</strong><br />Create your first 24-day calendar. It will be saved to your account.</div>}
    </section>
    <section className="shared-section" aria-labelledby="shared-heading">
      <div className="section-head"><div><p className="eyebrow">A little kindness, passed along</p><h2 id="shared-heading">Shared with you</h2><p className="section-intro">Shared calendars open straight from their link; no account needed.</p></div><span className="shared-count"><Users size={14} /> Link access</span></div>
      <div className="empty-state">When someone shares a calendar link, open it to view the same published calendar they created.</div>
    </section>
    <aside className="bottom-note"><span className="mini-calendar"><strong>24</strong></span><span><strong>New to Day by Day?</strong> <Link href="/guide" className="text-link">Read the calendar guide <ArrowRight size={14} /></Link></span></aside>
  </main></Shell>;
}

function DayTile({ day, onOpen }: { day: TutorialDay; onOpen: () => void }) {
  const isComplete = day.state === 'complete';
  const isAvailable = day.state === 'available';
  const isEmpty = day.state === 'empty';
  const isDisabled = day.state === 'locked';
  return <button type="button" className={`day-tile ${isComplete ? 'complete' : isAvailable ? 'available' : isEmpty ? 'empty' : ''}`} disabled={isDisabled} onClick={onOpen} aria-label={`Day ${day.dayNumber}, ${day.state}`} title={isDisabled ? 'This day is not available yet' : isEmpty ? 'Open this empty draft day' : day.title} data-testid={`button-day-${day.dayNumber}`}>
    <span className="day-num">{String(day.dayNumber).padStart(2, '0')}{isComplete ? <Check size={15} /> : isAvailable ? <Sparkles size={14} /> : isEmpty ? <CircleHelp size={12} /> : <LockKeyhole size={12} />}</span>
    <span className="day-status">{isComplete ? 'Opened' : isAvailable ? 'Open today' : isEmpty ? 'Empty · open' : 'Soon'}</span>
  </button>;
}

function TutorialCalendarPage() {
  const [, setLocation] = useLocation();
  const [selectedDay, setSelectedDay] = useState(3);
  const lesson = lessons[selectedDay] ?? lessons[3];
  const openDay = (day: TutorialDay) => {
    if (day.state !== 'locked') setLocation(`/guide/day/${day.dayNumber}`);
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

function TutorialDayEntry() {
  const params = useParams<{ dayNumber: string }>();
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
        <Link href="/guide" className="btn soft" data-testid="link-return-calendar"><ArrowLeft size={15} /> Return to calendar</Link>
        {dayNumber < 3 ? <button type="button" className="btn" onClick={() => setLocation(`/guide/day/${dayNumber + 1}`)} data-testid="button-next-day">Next open day <ArrowRight size={15} /></button> : <Link href="/create" className="btn" data-testid="link-make-calendar">Make your own calendar <ArrowRight size={15} /></Link>}
      </div>
    </div></article>
  </main></div>;
}

function asTextList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    : [];
}

function asText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function DayContentDetails({ content }: { content: Record<string, unknown> | null | undefined }) {
  const [revealAnswer, setRevealAnswer] = useState(false);
  if (!content || Object.keys(content).length === 0) return null;

  const prepTime = asText(content.prepTime);
  const ingredients = asTextList(content.ingredients);
  const steps = asTextList(content.steps);
  const question = asText(content.question);
  const options = asTextList(content.options);
  const answer = asText(content.answer);
  const explanation = asText(content.explanation);
  const completionCue = asText(content.completionCue);
  const example = asText(content.example);
  const takeaway = asText(content.takeaway);
  const reflectionCue = asText(content.reflectionCue);
  const artPrompt = asText(content.artPrompt);
  const styleNote = asText(content.styleNote);
  const referenceDescription = asText(content.referenceDescription);
  const dimensionsHint = asText(content.dimensionsHint);

  const hasKnown = Boolean(
    prepTime || ingredients.length || steps.length || question || options.length ||
    answer || explanation || completionCue || example || takeaway || reflectionCue ||
    artPrompt || styleNote || referenceDescription || dimensionsHint
  );
  if (!hasKnown) return null;

  return <div className="day-structured">
    {prepTime && <p className="structured-pill">Time: {prepTime}</p>}
    {question && <div className="structured-block"><strong>Question</strong><p>{question}</p></div>}
    {options.length > 0 && <div className="structured-block"><strong>Options</strong><ul>{options.map((opt, idx) => <li key={idx}>{opt}</li>)}</ul></div>}
    {(answer || explanation) && <div className="structured-block">
      {!revealAnswer
        ? <button type="button" className="btn soft" onClick={() => setRevealAnswer(true)} data-testid="button-reveal-answer">Reveal answer</button>
        : <>
            {answer && <p><strong>Answer:</strong> {answer}</p>}
            {explanation && <p>{explanation}</p>}
          </>}
    </div>}
    {ingredients.length > 0 && <div className="structured-block"><strong>Ingredients</strong><ul>{ingredients.map((item, idx) => <li key={idx}>{item}</li>)}</ul></div>}
    {steps.length > 0 && <div className="structured-block"><strong>Steps</strong><ol>{steps.map((item, idx) => <li key={idx}>{item}</li>)}</ol></div>}
    {completionCue && <div className="structured-block"><strong>Done when</strong><p>{completionCue}</p></div>}
    {example && <div className="structured-block"><strong>Example</strong><p>{example}</p></div>}
    {takeaway && <div className="structured-block"><strong>Key takeaway</strong><p>{takeaway}</p></div>}
    {reflectionCue && <div className="structured-block"><strong>Prompt to sit with</strong><p>{reflectionCue}</p></div>}
    {artPrompt && <div className="structured-block"><strong>Art direction</strong><p>{artPrompt}</p>{styleNote && <p className="small-muted" style={{ textAlign: 'left', marginTop: 4 }}>{styleNote}</p>}</div>}
    {referenceDescription && <div className="structured-block"><strong>Build reference</strong><p>{referenceDescription}</p>{dimensionsHint && <p className="small-muted" style={{ textAlign: 'left', marginTop: 4 }}>Size hint: {dimensionsHint}</p>}</div>}
  </div>;
}

function shareUrl(shareToken: string): string {
  return `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}/share/${shareToken}`;
}

function localDateInputValue(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function CopyShareLinkButton({ shareToken, label = 'Copy link' }: { shareToken: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const url = shareUrl(shareToken);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this link:', url);
    }
  };
  return <button type="button" className="btn" onClick={copy} data-testid={`button-copy-share-${shareToken}`}>
    {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : label}
  </button>;
}

function SharePanel({ title, shareToken }: { title: string; shareToken: string }) {
  const url = shareUrl(shareToken);
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  return <section className="share-panel" aria-labelledby="share-heading">
    <p className="eyebrow">Your calendar is published</p>
    <h2 id="share-heading">Share it with anyone.</h2>
    <p className="body-copy">Anyone with this link can open the calendar without signing in. Everyone sees the same days, opening on the same schedule.</p>
    <div className="share-row">
      <input className="text-field share-url" readOnly value={url} aria-label="Share link" onFocus={(event) => event.currentTarget.select()} data-testid="input-share-url" />
      <CopyShareLinkButton shareToken={shareToken} />
      {canNativeShare && <button type="button" className="btn soft" onClick={() => { navigator.share({ title, url }).catch(() => undefined); }} data-testid="button-native-share"><Share2 size={15} /> Share</button>}
      <a className="btn soft" href={url} target="_blank" rel="noreferrer" data-testid="link-open-share">Open <ArrowRight size={14} /></a>
    </div>
  </section>;
}

function PublishPanel({ calendar }: { calendar: ApiCalendarDetail }) {
  const queryClient = useQueryClient();
  const publish = usePublishCalendar();
  const [startDate, setStartDate] = useState(() => localDateInputValue());
  const [timeZone, setTimeZone] = useState(browserTimeZone);
  const [error, setError] = useState('');
  const timeZones = useMemo(() => {
    try {
      const zones = Intl.supportedValuesOf('timeZone');
      return zones.includes(timeZone) ? zones : [timeZone, ...zones];
    } catch {
      return [timeZone];
    }
    // The browser's zone list is fixed; only compute it once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = () => {
    setError('');
    if (!startDate) {
      setError('Choose the date Day 1 opens.');
      return;
    }
    if (!window.confirm(`Publish “${calendar.title}”? Its content will be locked and a share link will be created.`)) return;
    publish.mutate({ calendarId: calendar.id, data: { startDate, timeZone } }, {
      onSuccess: async (updated) => {
        queryClient.setQueryData(getGetCalendarQueryKey(calendar.id), updated);
        await queryClient.invalidateQueries({ queryKey: getListCalendarsQueryKey() });
      },
      onError: (publishError) => setError(getErrorMessage(publishError, 'The calendar could not be published. Try again.')),
    });
  };

  return <section className="share-panel" aria-labelledby="publish-heading">
    <p className="eyebrow">All 24 days are ready</p>
    <h2 id="publish-heading">Publish and get a share link.</h2>
    <p className="body-copy">Day 1 opens on the start date, then one new day opens each midnight in the chosen time zone. After publishing, the content can’t be changed.</p>
    <div className="publish-fields">
      <label className="detail-label">Day 1 opens on
        <input type="date" className="text-field" value={startDate} onChange={(event) => setStartDate(event.target.value)} data-testid="input-start-date" />
      </label>
      <label className="detail-label">Time zone
        <select className="select-field" value={timeZone} onChange={(event) => setTimeZone(event.target.value)} data-testid="select-time-zone">
          {timeZones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
        </select>
      </label>
      <button type="button" className="btn" onClick={submit} disabled={publish.isPending} data-testid="button-publish-calendar">
        <Send size={15} /> {publish.isPending ? 'Publishing…' : 'Publish calendar'}
      </button>
    </div>
    {error && <div className="form-error" role="alert" data-testid="alert-publish-error">{error}</div>}
  </section>;
}

/** Days generated at once when filling a draft; small enough for the AI provider's rate limits. */
const GENERATION_CONCURRENCY = 3;

function CalendarPage() {
  const params = useParams<{ calendarId: string }>();
  const search = useSearch();
  const account = useGetMe({ query: { retry: false } });
  const calendarQuery = useGetCalendar(params.calendarId, {
    query: { enabled: Boolean(account.data), retry: false },
  });
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const [deleteError, setDeleteError] = useState('');
  const [generateError, setGenerateError] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const stopRequested = useRef(false);
  const autoStarted = useRef(false);
  const deleteCalendar = useDeleteCalendar();

  const emptyDayNumbers = (calendar: ApiCalendarDetail) => Array.from({ length: 24 }, (_, idx) => idx + 1).filter((num) => {
    const candidate = calendar.days.find((d) => d.dayNumber === num);
    return !candidate || !hasDayContent(candidate);
  });

  /** Generate every empty day with AI, a few at a time, saving each as it lands. */
  const generateRemaining = async (calendar: ApiCalendarDetail) => {
    const queue = emptyDayNumbers(calendar);
    if (!queue.length || progress) return;
    stopRequested.current = false;
    setGenerateError('');
    setProgress({ done: 0, total: queue.length });
    const outcome = { failure: '' };
    const worker = async () => {
      while (queue.length && !stopRequested.current && !outcome.failure) {
        const dayNumber = queue.shift()!;
        try {
          const updated = await generateCalendarDay(calendar.id, dayNumber, {});
          const fresh = updated.days.find((d) => d.dayNumber === dayNumber);
          // Merge only this day: responses can arrive out of order.
          queryClient.setQueryData<ApiCalendarDetail>(getGetCalendarQueryKey(calendar.id), (old) =>
            old && fresh ? { ...old, days: old.days.map((d) => (d.dayNumber === dayNumber ? fresh : d)) } : updated);
          setProgress((current) => current && { ...current, done: current.done + 1 });
        } catch (error) {
          outcome.failure ||= getErrorMessage(error, `Day ${dayNumber} could not be generated.`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(GENERATION_CONCURRENCY, queue.length) }, worker));
    setProgress(null);
    if (outcome.failure) setGenerateError(`${outcome.failure} Finished days were saved. Select “Generate remaining days” to continue.`);
    await queryClient.invalidateQueries({ queryKey: getListCalendarsQueryKey() });
  };

  // Arriving from the creator with ?generate=all starts filling the draft right away.
  useEffect(() => {
    const calendar = calendarQuery.data;
    if (!calendar || autoStarted.current) return;
    if (new URLSearchParams(search).get('generate') !== 'all') return;
    autoStarted.current = true;
    setLocation(`/calendar/${calendar.id}`, { replace: true });
    if (calendar.status === 'draft') void generateRemaining(calendar);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calendarQuery.data, search]);

  if (account.isLoading) return <div className="daybyday"><Header /><LoadingPage /></div>;
  if (account.isError && getErrorStatus(account.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}`} /></div>;
  if (!account.data) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}`} /></div>;
  if (calendarQuery.isLoading) return <Shell user={account.data}><LoadingPage message="Opening your calendar…" /></Shell>;
  if (calendarQuery.isError && getErrorStatus(calendarQuery.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}`} /></div>;
  if (!calendarQuery.data) return <Shell user={account.data}><main className="page"><div className="empty-state" role="alert">{getErrorMessage(calendarQuery.error, 'This calendar could not be found.')}</div></main></Shell>;

  const calendar = calendarQuery.data;
  const contentDays = calendar.days.filter(hasDayContent).length;
  const remaining = 24 - contentDays;
  const tileDays: TutorialDay[] = Array.from({ length: 24 }, (_, index) => {
    const dayNumber = index + 1;
    const day = calendar.days.find((candidate) => candidate.dayNumber === dayNumber);
    const hasContent = day ? hasDayContent(day) : false;
    const canOpen = calendar.status === 'draft'
      ? hasContent
      : dayNumber <= calendar.unlockedDays && hasContent;
    return {
      dayNumber,
      state: calendar.status === 'draft' && !hasContent
        ? 'empty'
        : canOpen ? 'available' : 'locked',
      title: day?.title ?? `Day ${dayNumber}`,
      body: day?.body ?? '',
    };
  });
  const deleteThisCalendar = () => {
    if (!window.confirm(`Delete “${calendar.title}”? This removes it from your account and immediately revokes its shared link.`)) return;
    deleteCalendar.mutate({ calendarId: calendar.id }, {
      onSuccess: async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getListCalendarsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() }),
        ]);
        setLocation('/dashboard');
      },
      onError: (error) => setDeleteError(getErrorMessage(error, 'The calendar could not be deleted. Try again.')),
    });
  };

  return <Shell user={account.data}><main className="page">
    <Link href="/dashboard" className="guide-back" data-testid="link-back-dashboard"><ArrowLeft size={15} /> Back to my calendars</Link>
    <div className="calendar-detail-heading">
      <div>
        <p className="eyebrow">{calendarTypeLabel(calendar.type)} · {calendar.status}</p>
        <h1 className="display guide-title">{calendar.title}</h1>
        <p className="body-copy">{calendar.goal}</p>
        <p className="small-muted" style={{ textAlign: 'left' }}>Theme: {calendar.theme.name} · {contentDays} of 24 days have content</p>
      </div>
      <div className="calendar-header-actions">
        {calendar.status === 'draft' && remaining > 0 && (progress
          ? <button type="button" className="btn soft" onClick={() => { stopRequested.current = true; }} data-testid="button-stop-generating">Stop after current days</button>
          : <button type="button" className="btn" onClick={() => void generateRemaining(calendar)} data-testid="button-generate-remaining">
              <WandSparkles size={15} /> {remaining === 24 ? 'Generate all 24 days' : `Generate remaining days (${remaining})`}
            </button>)}
        <button type="button" className="btn soft" onClick={deleteThisCalendar} disabled={deleteCalendar.isPending || Boolean(progress)} data-testid="button-delete-calendar">
          {deleteCalendar.isPending ? 'Deleting…' : 'Delete calendar'}
        </button>
      </div>
    </div>
    {progress && <div className="generation-progress" role="status" data-testid="status-generation-progress">
      <div className="generation-progress-text"><WandSparkles size={14} /> Writing your days with AI… {progress.done} of {progress.total} done</div>
      <div className="generation-progress-track"><span style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} /></div>
      <p className="small-muted" style={{ textAlign: 'left' }}>Each day is checked for NSFW and harmful content before it is saved. You can open finished days while the rest are written.</p>
    </div>}
    {deleteError && <div className="form-error" role="alert">{deleteError}</div>}
    {generateError && <div className="form-error" role="alert" data-testid="alert-generate-error">{generateError}</div>}
    {calendar.status === 'published' && calendar.shareToken && <SharePanel title={calendar.title} shareToken={calendar.shareToken} />}
    {calendar.status === 'draft' && remaining === 0 && <PublishPanel calendar={calendar} />}
    {calendar.status === 'draft' && contentDays === 0 && !progress && <div className="empty-state draft-empty"><strong>This draft is saved to your account.</strong><br />Select <strong>Generate all 24 days</strong> to have AI write the calendar, or open any day to generate it with your own guidance.</div>}
    <section className="calendar-board" aria-label="24-day Advent calendar">
        <div className="board-head"><div><span className="board-kicker">Your calendar</span><strong>One small step at a time</strong></div><span className="opened-pill"><Clock3 size={13} /> {calendar.status === 'published' ? `${calendar.unlockedDays} open` : 'Draft'}</span></div>
        <div className="days-grid">{tileDays.map((day) => <DayTile key={day.dayNumber} day={day} onOpen={() => {
          if (day.state !== 'locked') setLocation(`/calendar/${calendar.id}/day/${day.dayNumber}`);
        }} />)}</div>
        <div className="board-foot"><span>{calendar.status === 'published' ? `Day 1: ${calendar.startDate ?? 'not set'}` : 'Draft content is visible only to you.'}</span><strong>{calendar.timeZone}</strong></div>
      </section>
  </main></Shell>;
}

function CalendarDayEntry() {
  const params = useParams<{ calendarId: string; dayNumber: string }>();
  const dayNumber = Number(params.dayNumber);
  const account = useGetMe({ query: { retry: false } });
  const calendarQuery = useGetCalendar(params.calendarId, {
    query: { enabled: Boolean(account.data), retry: false },
  });
  const queryClient = useQueryClient();
  const generateDay = useGenerateCalendarDay();
  const [instructions, setInstructions] = useState('');
  const [generateError, setGenerateError] = useState('');

  useEffect(() => {
    setInstructions('');
    setGenerateError('');
  }, [dayNumber, params.calendarId]);

  if (account.isLoading) return <div className="daybyday"><Header /><LoadingPage /></div>;
  if (account.isError && getErrorStatus(account.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}/day/${params.dayNumber}`} /></div>;
  if (!account.data) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}/day/${params.dayNumber}`} /></div>;
  if (calendarQuery.isLoading) return <Shell user={account.data}><LoadingPage message="Opening this day…" /></Shell>;
  if (calendarQuery.isError && getErrorStatus(calendarQuery.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}/day/${params.dayNumber}`} /></div>;
  if (!calendarQuery.data) return <Shell user={account.data}><main className="page"><div className="empty-state" role="alert">{getErrorMessage(calendarQuery.error, 'This calendar could not be found.')}</div></main></Shell>;

  const calendar = calendarQuery.data;
  const day = calendar.days.find((candidate) => candidate.dayNumber === dayNumber);
  if (!day || dayNumber < 1 || dayNumber > 24) return <NotFound />;
  const locked = calendar.status === 'published' && dayNumber > calendar.unlockedDays;
  if (locked) return <Shell user={account.data}><main className="page"><div className="empty-state"><strong>This day is not open yet.</strong><br />It will open according to the calendar’s shared schedule.</div></main></Shell>;

  const dayPopulated = hasDayContent(day);
  const handleGenerate = () => {
    setGenerateError('');
    generateDay.mutate(
      {
        calendarId: calendar.id,
        dayNumber,
        data: instructions.trim() ? { instructions: instructions.trim() } : {},
      },
      {
        onSuccess: async (updated) => {
          queryClient.setQueryData(getGetCalendarQueryKey(calendar.id), updated);
          await queryClient.invalidateQueries({ queryKey: getListCalendarsQueryKey() });
          setInstructions('');
        },
        onError: (error) => {
          setGenerateError(getErrorMessage(error, `Day ${dayNumber} could not be generated. Try again.`));
        },
      },
    );
  };

  return <div className="daybyday"><Header user={account.data} /><main className="day-screen">
    <article className="day-entry"><div className="day-entry-inner">
      <div className="day-entry-top"><span>{calendar.title}</span><span>DAY {String(dayNumber).padStart(2, '0')} / 24</span></div>
      <div className="day-entry-number">{String(dayNumber).padStart(2, '0')}</div>
      <p className="eyebrow">A small step, just for today</p>
      <h1>{day.title || `Day ${dayNumber}`}</h1>
      {day.body ? <p className="body-copy">{day.body}</p> : <p className="body-copy">This day has not been written yet.</p>}
      <DayContentDetails content={day.content} />
      {day.imageKey && <p className="small-muted" style={{ textAlign: 'left' }}>Image reference: {day.imageKey}</p>}
      {calendar.status === 'draft' && (
        <section className="day-generator-box" aria-label={`Generate Day ${dayNumber}`}>
          <label className="detail-label" htmlFor="day-instructions" style={{ marginTop: 0 }}>
            Extra guidance for Day {dayNumber} (optional)
            <input
              id="day-instructions"
              className="text-field"
              maxLength={500}
              placeholder="Example: Focus on a 5-minute beginner exercise"
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              disabled={generateDay.isPending}
              data-testid="input-day-instructions"
            />
          </label>
          <div className="day-generator-actions">
            <button
              type="button"
              className="btn"
              onClick={handleGenerate}
              disabled={generateDay.isPending}
              data-testid="button-generate-day"
            >
              <WandSparkles size={15} />
              {generateDay.isPending
                ? 'Checking safety & generating…'
                : dayPopulated ? `Regenerate Day ${dayNumber}` : `Generate Day ${dayNumber}`}
            </button>
            <span className="small-muted" style={{ textAlign: 'left', margin: 0 }}>
              <ShieldCheck size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Checked for NSFW &amp; inappropriate language before saving.
            </span>
          </div>
          {generateError && <div className="form-error" role="alert" data-testid="alert-day-generate-error">{generateError}</div>}
        </section>
      )}
      <div className="entry-actions">
        <Link href={`/calendar/${calendar.id}`} className="btn soft" data-testid="link-return-calendar"><ArrowLeft size={15} /> Return to calendar</Link>
        {dayNumber < 24 && <Link href={`/calendar/${calendar.id}/day/${dayNumber + 1}`} className="btn" data-testid="link-next-day">Next day <ArrowRight size={15} /></Link>}
      </div>
    </div></article>
  </main></div>;
}

function SharedCalendarPage() {
  const params = useParams<{ shareToken: string }>();
  const [, setLocation] = useLocation();
  const sharedQuery = useGetSharedCalendar(params.shareToken, { query: { retry: false } });
  const [selectedDay, setSelectedDay] = useState(1);
  if (sharedQuery.isLoading) return <div className="daybyday"><Header /><LoadingPage message="Opening the shared calendar…" /></div>;
  if (!sharedQuery.data) return <div className="daybyday"><Header /><main className="page"><div className="empty-state" role="alert">{getErrorMessage(sharedQuery.error, 'This shared calendar could not be found.')}</div></main></div>;
  const calendar = sharedQuery.data;
  const tileDays: TutorialDay[] = calendar.days.map((day) => ({
    dayNumber: day.dayNumber,
    state: day.state === 'open' ? 'available' : 'locked',
    title: day.title ?? `Day ${day.dayNumber}`,
    body: day.body ?? '',
  }));
  const selected = calendar.days.find((day) => day.dayNumber === selectedDay);
  return <Shell><main className="page">
    <p className="eyebrow">A calendar shared with you</p>
    <h1 className="display guide-title">{calendar.title}</h1>
    <p className="body-copy">{calendar.goal}</p>
    <div className="guide-legend"><span><i className="legend-dot available" /> Available today</span><span><i className="legend-dot locked" /> Opens soon</span></div>
    <div className="guide-grid">
      <section className="calendar-board" aria-label="24-day shared Advent calendar">
        <div className="board-head"><div><span className="board-kicker">{calendar.theme.name}</span><strong>One shared calendar, same for everyone</strong></div><span className="opened-pill"><Clock3 size={13} /> {calendar.unlockedDays} open</span></div>
        <div className="days-grid">{tileDays.map((day) => <DayTile key={day.dayNumber} day={day} onOpen={() => {
          if (day.state !== 'locked') {
            setSelectedDay(day.dayNumber);
            setLocation(`/share/${params.shareToken}/day/${day.dayNumber}`);
          }
        }} />)}</div>
        <div className="board-foot"><span>Day 1: {calendar.startDate}</span><strong>{calendar.timeZone}</strong></div>
      </section>
      <aside className="lesson-card">
        <div className="lesson-card-head"><div className="lesson-meta"><span>DAY {String(selectedDay).padStart(2, '0')}</span><span>{selected?.state === 'open' ? 'AVAILABLE' : 'LOCKED'}</span></div><h2>{selected?.title ?? 'A day is waiting'}</h2><p>{selected?.state === 'open' ? (selected.body || 'This day has no text entry.') : 'This day will open on its shared schedule.'}</p></div>
      </aside>
    </div>
    <div className="shared-actions">
      <CopyShareLinkButton shareToken={params.shareToken} label="Copy this link" />
      <Link href="/create" className="btn soft" data-testid="link-make-own-calendar"><Sparkles size={15} /> Make your own calendar</Link>
    </div>
    <p className="small-muted" style={{ textAlign: 'left' }}>This page is public. Locked-day content is not sent to the browser.</p>
  </main></Shell>;
}

function SharedDayEntry() {
  const params = useParams<{ shareToken: string; dayNumber: string }>();
  const dayNumber = Number(params.dayNumber);
  const sharedQuery = useGetSharedCalendar(params.shareToken, { query: { retry: false } });
  if (sharedQuery.isLoading) return <div className="daybyday"><Header /><LoadingPage message="Opening this day…" /></div>;
  if (!sharedQuery.data) return <div className="daybyday"><Header /><main className="page"><div className="empty-state" role="alert">{getErrorMessage(sharedQuery.error, 'This shared calendar could not be found.')}</div></main></div>;
  const calendar = sharedQuery.data;
  const day = calendar.days.find((candidate) => candidate.dayNumber === dayNumber);
  if (!day || dayNumber < 1 || dayNumber > 24) return <NotFound />;
  if (day.state === 'locked') return <div className="daybyday"><Header /><main className="page"><div className="empty-state"><strong>This day is not open yet.</strong><br />The shared calendar will reveal it on the same date for everyone.</div></main></div>;
  return <div className="daybyday"><Header /><main className="day-screen">
    <article className="day-entry"><div className="day-entry-inner">
      <div className="day-entry-top"><span>{calendar.title}</span><span>DAY {String(dayNumber).padStart(2, '0')} / 24</span></div>
      <div className="day-entry-number">{String(dayNumber).padStart(2, '0')}</div>
      <p className="eyebrow">A small step, just for today</p>
      <h1>{day.title || `Day ${dayNumber}`}</h1>
      <p className="body-copy">{day.body || 'This day has no text entry.'}</p>
      <DayContentDetails content={day.content} />
      <div className="entry-actions"><Link href={`/share/${params.shareToken}`} className="btn soft"><ArrowLeft size={15} /> Return to calendar</Link></div>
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
  const account = useGetMe({ query: { retry: false } });
  const queryClient = useQueryClient();
  const createCalendar = useCreateCalendar();
  const [submitError, setSubmitError] = useState('');
  const [draft, setDraft] = useState<CalendarDraft>({
    title: 'A little winter ritual', goal: 'Make winter days feel a little cozier', type: 'Recipe', typeDetail: typeConfig.Recipe.detail,
    artMode: 'coloring', progressiveDifficulty: false, theme: themeChoices[0],
  });
  const [sample, setSample] = useState<SampleKey>('gentle');
  const config = typeConfig[draft.type];
  const activeSample = config.samples[sample];
  const update = <K extends keyof CalendarDraft>(key: K, value: CalendarDraft[K]) => setDraft(previous => ({ ...previous, [key]: value }));
  const changeType = (type: ActivityKind) => { update('type', type); update('typeDetail', typeConfig[type].detail); setSample('gentle'); };
  const sampleKeys: SampleKey[] = ['gentle', 'curious', 'focused'];
  const sampleDescription = sample === 'gentle' ? 'A softer first step.' : sample === 'curious' ? 'A playful prompt to explore.' : 'A more involved entry.';
  const submit = async () => {
    setSubmitError('');
    if (!draft.title.trim() || !draft.goal.trim()) {
      setSubmitError('Add a calendar title and goal before saving.');
      return;
    }
    try {
      const calendar = await createCalendar.mutateAsync({
        data: {
          title: draft.title.trim(),
          goal: draft.goal.trim(),
          type: apiCalendarTypes[draft.type],
          typeDetail: draft.typeDetail.trim() || undefined,
          ...(draft.type === 'Art' ? { artMode: draft.artMode } : {}),
          progressiveDifficulty: draft.progressiveDifficulty,
          theme: { name: draft.theme },
        },
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListCalendarsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() }),
      ]);
      setLocation(`/calendar/${calendar.id}?generate=all`);
    } catch (error) {
      setSubmitError(getErrorMessage(error, 'The calendar could not be saved. Try again.'));
    }
  };

  if (account.isLoading) return <div className="daybyday"><Header /><LoadingPage /></div>;
  if (account.isError && getErrorStatus(account.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo="/create" /></div>;
  if (!account.data) return <div className="daybyday"><Header /><SignInRequired returnTo="/create" /></div>;
  return <Shell active="create" user={account.data}><main className="page">
    <div className="generator-intro"><div><p className="eyebrow">A small ritual, made for you</p><h1 className="display">Make room for a little wonder.</h1><p className="body-copy">Describe your calendar and AI will write all 24 days. Review or regenerate any day, then publish it and share the link.</p></div><span className="demo-note"><ShieldCheck size={13} /> SAVED TO YOUR ACCOUNT</span></div>
    <label className="form-title" htmlFor="calendar-title">Calendar title</label>
    <input id="calendar-title" className="text-field" maxLength={120} value={draft.title} onChange={event => update('title', event.target.value)} data-testid="input-calendar-title" />
    <div className="divider" />
    <div className="generator-layout">
      <section className="form-panel">
        <div className="section-kicker"><span>First, the good part</span><span>01 / 03</span></div>
        <label className="form-title" htmlFor="goal">What should this calendar be about?</label>
        <p className="help">Describe the goal, theme, or idea you want to build around.</p>
        <textarea id="goal" className="textarea-field" maxLength={2000} rows={3} value={draft.goal} onChange={event => update('goal', event.target.value)} data-testid="input-calendar-goal" />
        <div className="input-foot"><span>Specific is lovely, but not required.</span><span>{draft.goal.length} / 2000</span></div>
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
          <div className="sample-explain"><Leaf size={14} style={{ flex: 'none', color: '#6f8b6c' }} /><span><strong>{sampleDescription}</strong> These are examples. After you create the calendar, AI writes its 24 days from your goal, type, and difficulty setting.</span></div>
        </section>
      </aside>
    </div>
    <section className="rules"><div><p className="eyebrow">The promise of Day by Day</p><h2>Small enough to keep.</h2></div><div className="rule"><span className="rule-num">01</span><span><strong>Gentle by design.</strong><br />One small thing at a time.</span></div><div className="rule"><span className="rule-num">02</span><span><strong>Safe and thoughtful.</strong><br />No dangerous content.</span></div><div className="rule"><span className="rule-num">03</span><span><strong>One shared version.</strong><br />Published content is the same for everyone.</span></div></section>
    <div className="generator-bottom">
      <p><LockKeyhole size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />Your draft is saved to your account.</p>
      <button className="btn" type="button" onClick={submit} disabled={createCalendar.isPending || !account.data.canCreateCalendar} data-testid="button-create-calendar-submit">
        {createCalendar.isPending ? 'Creating…' : 'Create & generate 24 days'} <ArrowRight size={15} />
      </button>
    </div>
    {!account.data.canCreateCalendar && <div className="form-error" role="status">
      {account.data.createBlockedReason === 'free_calendar_limit'
        ? 'Your free account already has an active calendar. Delete it before creating another.'
        : account.data.createBlockedReason === 'generation_interval'
          ? `Your next free calendar can be created${account.data.nextEligibleGenerationAt ? ` after ${new Date(account.data.nextEligibleGenerationAt).toLocaleDateString()}` : ' after the 25-day interval'}.`
          : 'Your current plan has reached its calendar limit.'}
    </div>}
    {submitError && <div className="form-error" role="alert">{submitError}</div>}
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
        <Route path="/guide/day/:dayNumber" component={TutorialDayEntry} />
        <Route path="/guide" component={TutorialCalendarPage} />
        <Route path="/share/:shareToken/day/:dayNumber" component={SharedDayEntry} />
        <Route path="/share/:shareToken" component={SharedCalendarPage} />
        <Route path="/calendar/:calendarId/day/:dayNumber" component={CalendarDayEntry} />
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
