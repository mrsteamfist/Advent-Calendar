import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ClerkProvider, SignIn as ClerkSignIn, SignUp as ClerkSignUp, useAuth, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { calendarTypeLabel, INSPIRE_DESCRIPTION } from '@/lib/calendarTypes';
import { adSlotMode, liveAdConfig } from '@/lib/adsense';
import { PageAdSlot } from '@/lib/adSlotPreview';
import { BillingSection } from '@/components/billing-section';

/**
 * Build-time AdSense settings (Replit env): "preview" shows the inert
 * placeholder; "live" shows the real unit only if every gate passes
 * (see lib/adsense.ts liveAdConfig); anything else shows nothing.
 */
const AD_SLOT_MODE = adSlotMode(import.meta.env.VITE_ADSENSE_SLOT);
const LIVE_AD = liveAdConfig(import.meta.env);
import { sponsorDisplay, type SponsorData } from '@/lib/sponsor';
import { calendarProgress, dayView, needsEveryPicture, type DayInput, type DayView } from '@/lib/dayView';
import { allowanceErrorMessage, createBlockedText, FREE_CALENDAR_COUNTED, FREE_CALENDAR_RULE } from '@/lib/freeAllowance';
import { clearPreviewSession, loadPreviewSession, savePreviewSession } from '@/lib/previewSession';
import './app.css';
import {
  ArrowLeft, ArrowRight, BookOpen, Check, ChevronRight, CircleHelp, Clock3,
  Copy, Gift, LockKeyhole, Send, Share2, Sparkles, Users, WandSparkles, ShieldCheck,
} from 'lucide-react';
import {
  getGetCalendarQueryKey,
  getGetMeQueryKey,
  getListCalendarsQueryKey,
  useApprovePreview,
  useCreatePreview,
  useDiscardPreview,
  useRetryPreview,
  getGetPreviewQueryKey,
  useGetPreview,
  useDeleteCalendar,
  useGenerateCalendar,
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
  Redirect,
  Route,
  Switch,
  useParams,
  useLocation,
  useSearch,
  Router as WouterRouter,
} from 'wouter';

const queryClient = new QueryClient();
const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || '/'
    : path;
}

if (!clerkPubKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY in .env file');
}

const clerkAppearance = {
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: '#245d43',
    colorForeground: '#1e382d',
    colorMutedForeground: '#6c756a',
    colorDanger: '#b33e42',
    colorBackground: '#fffdf7',
    colorInput: '#fffdf7',
    colorInputForeground: '#1e382d',
    colorNeutral: '#1e382d',
    fontFamily: '"DM Sans", "Avenir Next", sans-serif',
    borderRadius: '0.7rem',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'bg-[#fffdf7] rounded-2xl w-[440px] max-w-full overflow-hidden shadow-lg',
    card: '!shadow-none !border-0 !bg-transparent !rounded-none',
    footer: '!shadow-none !border-0 !bg-transparent !rounded-none',
    headerTitle: 'text-[#1e382d]',
    headerSubtitle: 'text-[#6c756a]',
    socialButtonsBlockButtonText: 'text-[#1e382d]',
    formFieldLabel: 'text-[#1e382d]',
    footerActionLink: 'text-[#245d43]',
    footerActionText: 'text-[#6c756a]',
    dividerText: 'text-[#6c756a]',
    identityPreviewEditButton: 'text-[#245d43]',
    formFieldSuccessText: 'text-[#245d43]',
    alertText: 'text-[#1e382d]',
    logoBox: 'h-12',
    logoImage: 'h-10 w-10',
    socialButtonsBlockButton: 'border-[#ded8ca] bg-white',
    formButtonPrimary: 'bg-[#245d43] hover:bg-[#1b4a35]',
    formFieldInput: 'border-[#ded8ca] bg-white',
    footerAction: 'text-[#6c756a]',
    dividerLine: 'bg-[#ded8ca]',
    alert: 'border-[#ded8ca]',
    otpCodeFieldInput: 'border-[#ded8ca]',
    formFieldRow: 'text-[#1e382d]',
    main: 'gap-4',
  },
};

type TutorialDay = {
  dayNumber: number; state: 'complete' | 'available' | 'locked' | 'empty';
  title: string; body: string; image?: string;
};
type CalendarLength = 12 | 24;
const calendarLengths: { value: CalendarLength; hint: string }[] = [
  { value: 12, hint: 'A shorter run, about two weeks' },
  { value: 24, hint: 'The classic advent countdown' },
];
type CalendarDraft = {
  title: string; goal: string; type: ActivityKind; typeDetail: string; artMode: 'coloring' | 'image';
  progressiveDifficulty: boolean; theme: string; dayCount: CalendarLength;
};
type ActivityKind = 'Art' | 'Build' | 'Inspire' | 'Recipe' | 'Quiz' | 'Challenge' | 'Mini-lesson';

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
  Inspire: 'prompt', // shown as "Inspire"; the stored type stays `prompt`
  Recipe: 'recipe',
  Quiz: 'quiz',
  Challenge: 'challenge',
  'Mini-lesson': 'mini_lesson',
};

/** Keep post-sign-in destinations on this site. */
function signInHref(returnTo: string) {
  return `/sign-in?redirect_url=${encodeURIComponent(returnTo)}`;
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
    // Show the next free calendar date in the viewer's own locale and zone.
    const allowance = allowanceErrorMessage(data);
    if (allowance) return allowance;
    if (typeof data?.message === 'string') return data.message;
  }
  return fallback;
}

function hasDayContent(day: ApiCalendarDetail['days'][number]): boolean {
  return Boolean(day.title?.trim() || day.body?.trim() || day.imageKey || Object.keys(day.content ?? {}).length);
}

function ownerDayImageUrl(calendarId: string, dayNumber: number, imageKey: string): string {
  return `/api/calendars/${calendarId}/days/${dayNumber}/image?v=${encodeURIComponent(imageKey)}`;
}

function sharedDayImageUrl(shareToken: string, dayNumber: number, imageKey: string): string {
  return `/api/shared/${shareToken}/days/${dayNumber}/image?v=${encodeURIComponent(imageKey)}`;
}

function LoadingPage({ message = 'Loading your calendars…' }: { message?: string }) {
  return <main className="page"><div className="empty-state" role="status">{message}</div></main>;
}

function SignInRequired({ returnTo }: { returnTo: string }) {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return <LoadingPage message="Checking your account…" />;
  return <main className="page">
    <section className="empty-state">
      {isSignedIn
        ? <>
            <p className="eyebrow">Account access</p>
            <h1 className="display" style={{ fontSize: 34 }}>Your account could not be loaded.</h1>
            <p className="body-copy">You are signed in, but this account does not have an available My Advent Calendar profile yet.</p>
          </>
        : <>
            <p className="eyebrow">Your calendars are private</p>
            <h1 className="display" style={{ fontSize: 34 }}>Sign in to continue.</h1>
            <p className="body-copy">Sign in to open this page and manage your calendars.</p>
            <Link className="btn" href={signInHref(returnTo)} data-testid="link-sign-in-required">Sign in <ArrowRight size={15} /></Link>
          </>}
    </section>
  </main>;
}

function SignOutButton({ user }: { user: CurrentUser }) {
  const { signOut } = useClerk();
  return <button
    className="profile"
    type="button"
    onClick={() => void signOut({ redirectUrl: basePath || '/' })}
    aria-label={`Sign out${user.displayName ? ` ${user.displayName}` : ''}`}
    data-testid="link-sign-out"
  >
    {user.displayName?.trim().charAt(0).toUpperCase() || 'U'}
  </button>;
}

function Header({ active, user }: { active?: 'dashboard' | 'create'; user?: CurrentUser }) {
  return <header className="topbar">
    <Link className="brand" href="/dashboard" data-testid="link-brand">
      <span className="brand-mark" aria-hidden="true">24</span><span className="brand-name">My Advent Calendar</span>
    </Link>
    <nav className="nav" aria-label="Main navigation">
      <Link href="/dashboard" aria-current={active === 'dashboard' ? 'page' : undefined} data-testid="link-calendars">My calendars</Link>
      <Link href="/create" aria-current={active === 'create' ? 'page' : undefined} data-testid="link-create">Create</Link>
      {user
        ? <SignOutButton user={user} />
        : <Link href={signInHref('/dashboard')} data-testid="link-sign-in">Sign in</Link>}
    </nav>
  </header>;
}

function Shell({ children, active, user }: { children: ReactNode; active?: 'dashboard' | 'create'; user?: CurrentUser }) {
  return <div className="daybyday"><Header active={active} user={user} />{children}</div>;
}

/**
 * The one AdSense slot, placed at the end of every page that shows real
 * content. Left off sign-in/sign-up, 404, loading, error, locked-day and
 * sign-in-required screens: AdSense doesn't allow ads on screens without
 * publisher content.
 */
function PageAd() {
  return <PageAdSlot mode={AD_SLOT_MODE} live={LIVE_AD} />;
}

function HomePage() {
  return <div className="daybyday">
    <header className="topbar">
      <Link className="brand" href="/" data-testid="link-brand">
        <span className="brand-mark" aria-hidden="true">24</span><span className="brand-name">My Advent Calendar</span>
      </Link>
      <nav className="nav" aria-label="Account">
        <Link href="/sign-in" data-testid="link-sign-in-top">Sign in</Link>
        <Link className="btn" href="/sign-up" data-testid="link-sign-up-top">Get started <ArrowRight size={14} aria-hidden="true" /></Link>
      </nav>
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
            <span className="paper-title">My Advent Calendar</span>
          </div>
          <span className="seal" aria-hidden="true">24</span>
        </div>
        <div className="signin-footer"><span className="initials">M</span><span>Made for curious minds and slow mornings</span></div>
      </section>
      <section className="signin-form" id="signin-options">
        <span className="demo-note"><ShieldCheck size={13} aria-hidden="true" /> A DAILY RITUAL, MADE FOR YOU</span>
        <h2>Your next day<br />is waiting.</h2>
        <p className="body-copy">Create a small, thoughtful calendar around something you want to learn, practice, or make. Each day is yours to shape and share.</p>
        <div className="signin-options">
          <Link className="btn signin-submit" href="/sign-up" data-testid="button-create-account">Create your account <ArrowRight size={16} aria-hidden="true" /></Link>
          <Link className="btn soft signin-submit" href="/guide" data-testid="link-calendar-guide">Explore the calendar guide</Link>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 34, color: '#92978b', fontSize: 10 }}>
          <span style={{ height: 1, background: '#e4dccd', flex: 1 }} />One small step at a time<span style={{ height: 1, background: '#e4dccd', flex: 1 }} />
        </div>
      </section>
    </main>
    <div className="page-ad-band"><PageAd /></div>
  </div>;
}

function SignInPage() {
  const search = new URLSearchParams(useSearch());
  const returnTo = search.get('redirect_url');
  const redirectUrl =
    returnTo && /^\/(?!\/)/.test(returnTo) ? returnTo : '/dashboard';
  return <AuthPage eyebrow="SIGN IN" title="Your next day is waiting.">
    <ClerkSignIn
      routing="path"
      path={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      forceRedirectUrl={`${basePath}${redirectUrl}`}
    />
  </AuthPage>;
}

function SignUpPage() {
  return <AuthPage eyebrow="CREATE YOUR ACCOUNT" title="Make room for a little wonder.">
    <ClerkSignUp
      routing="path"
      path={`${basePath}/sign-up`}
      signInUrl={`${basePath}/sign-in`}
      forceRedirectUrl={`${basePath}/dashboard`}
    />
  </AuthPage>;
}

function AuthPage({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return <div className="daybyday">
    <header className="topbar">
      <Link className="brand" href="/" data-testid="link-brand">
        <span className="brand-mark" aria-hidden="true">24</span><span className="brand-name">My Advent Calendar</span>
      </Link>
      <Link className="nav" href="/" data-testid="link-home">Home</Link>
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
            <span className="paper-title">My Advent Calendar</span>
          </div>
          <span className="seal" aria-hidden="true">24</span>
        </div>
      </section>
      <section className="signin-form">
        <span className="demo-note"><ShieldCheck size={13} aria-hidden="true" /> {eyebrow}</span>
        <h2>{title}</h2>
        {children}
      </section>
    </main>
  </div>;
}

function HomeRedirect() {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return <LoadingPage message="Getting My Advent Calendar ready…" />;
  return isSignedIn ? <Redirect to="/dashboard" /> : <HomePage />;
}

function ProtectedPage({ children, returnTo }: { children: ReactNode; returnTo: string }) {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return <LoadingPage message="Checking your account…" />;
  return isSignedIn ? <>{children}</> : <div className="daybyday"><Header /><SignInRequired returnTo={returnTo} /></div>;
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const client = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== userId) {
        client.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener, client]);

  return null;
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
        {account.data.canCreateCalendar
          ? <><Link href="/create" className="btn" data-testid="button-create-calendar"><Sparkles size={16} /> New calendar <ArrowRight size={15} /></Link>
              <p className="small-muted" style={{ textAlign: 'left' }} data-testid="note-free-allowance">{FREE_CALENDAR_RULE}</p></>
          : <p className="small-muted" style={{ textAlign: 'left' }} role="status" data-testid="note-allowance-blocked">{createBlockedText(account.data)}{calendarList.length > 0 ? ' Your calendars are below.' : ''}</p>}
      </div>
      <div className="welcome-art" aria-hidden="true"><div className="art-sun" /><div className="branch" /><div className="ticket"><small>A SMALL THING, DAILY</small><strong>24</strong><small>DAYS TO GROW</small></div></div>
    </section>
    <section className="owned-section" aria-labelledby="owned-heading">
      <div className="section-head"><div><p className="eyebrow">Made by you</p><h2 id="owned-heading">Your calendars</h2></div><span className="count-pill">{calendarList.length} {calendarList.length === 1 ? 'calendar' : 'calendars'}</span></div>
      {calendarList.length > 0 ? <div className="calendar-list">{calendarList.map((calendar: CalendarSummary) => <div className="calendar-list-item" key={calendar.id}>
        <Link href={`/calendar/${calendar.id}`} className="owned-card" data-testid={`card-calendar-${calendar.id}`}>
          <div className="owned-visual"><div className="owned-paper"><em>{calendar.status === 'published' ? 'SHARED CALENDAR' : 'YOUR CALENDAR'}</em><strong>{calendar.title}</strong><span>{calendar.dayCount} little steps</span></div><span className="yours">{calendar.status === 'published' ? 'SHARED' : 'NOT SHARED YET'}</span></div>
          <div className="owned-info">
            <span className="tagline">{calendarTypeLabel(calendar.type)} · {calendar.theme.name}</span><h3>{calendar.title}</h3>
            <p>{calendar.goal}</p>
            <div className="owned-meta"><span><BookOpen size={14} /> {calendar.dayCount} days</span><span><Clock3 size={14} /> {calendar.status === 'published' ? `${calendar.unlockedDays} open` : calendar.generationStatus === 'generating' ? 'Writing days…' : calendar.generationStatus === 'failed' ? 'Needs finishing' : 'Ready to share'}</span><span>{calendar.status === 'published' ? 'Published' : 'Not published'}</span></div>
          </div>
        </Link>
        {calendar.shareToken && <div className="calendar-share-actions"><CopyShareLinkButton shareToken={calendar.shareToken} label="Copy share link" /><a className="text-link calendar-share-link" href={`/share/${calendar.shareToken}`} data-testid={`link-share-${calendar.id}`}>Open public page <ArrowRight size={14} /></a></div>}
      </div>)}</div> : <div className="empty-state"><strong>No calendars yet.</strong><br />Make your first calendar, 12 or 24 days long. It’s saved to your account.</div>}
    </section>
    <BillingSection />
    <section className="shared-section" aria-labelledby="shared-heading">
      <div className="section-head"><div><p className="eyebrow">A little kindness, passed along</p><h2 id="shared-heading">Shared with you</h2><p className="section-intro">Shared calendars open straight from their link; no account needed.</p></div><span className="shared-count"><Users size={14} /> Link access</span></div>
      <div className="empty-state">When someone shares a calendar link, open it to view the same published calendar they created.</div>
    </section>
    <aside className="bottom-note"><span className="mini-calendar" aria-hidden="true"><strong>24</strong></span><span><strong>New to My Advent Calendar?</strong> <Link href="/guide" className="text-link">Read the calendar guide <ArrowRight size={14} /></Link></span></aside>
    <PageAd />
  </main></Shell>;
}

function DayTile({ day, onOpen }: { day: TutorialDay; onOpen: () => void }) {
  const isComplete = day.state === 'complete';
  const isAvailable = day.state === 'available';
  const isEmpty = day.state === 'empty';
  const isDisabled = day.state === 'locked';
  return <button type="button" className={`day-tile ${isComplete ? 'complete' : isAvailable ? 'available' : isEmpty ? 'empty' : ''}`} disabled={isDisabled} onClick={onOpen} aria-label={`Day ${day.dayNumber}, ${day.state}`} title={isDisabled ? 'This day is not available yet' : isEmpty ? 'This day isn’t written yet' : day.title} data-testid={`button-day-${day.dayNumber}`}>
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
        <p className="body-copy" style={{ maxWidth: 620 }}>Twenty-four gentle steps to turn a learning goal into a ritual you’ll look forward to. Open a day to see how My Advent Calendar works.</p>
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
    <PageAd />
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
    <PageAd />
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

/** The API's day, plus its calendar's type, as input for dayView. */
function toDayInput(
  calendar: { type: ApiCalendarType; artMode?: 'coloring' | 'image' | null },
  day: { title: string | null; body: string | null; imageKey: string | null; content: Record<string, unknown> | null | undefined },
): DayInput {
  return { type: calendar.type, artMode: calendar.artMode ?? null, ...day };
}

/** A day's picture, text and type-specific details, laid out per dayView. */
function DayBody({ view, body, imageUrl }: { view: DayView; body: string | null; imageUrl: string | null }) {
  const [revealAnswer, setRevealAnswer] = useState(false);
  return <div className={`day-view layout-${view.layout}`}>
    {view.image === 'shown' && imageUrl && <img className={view.layout === 'standard' || view.layout === 'prompt' ? 'day-entry-image' : 'day-entry-image lead'} src={imageUrl} alt={view.imageAlt} />}
    {view.image === 'missing' && view.imageNote && <p className="day-image-note" role="note" data-testid="note-image-missing">{view.imageNote}</p>}
    {view.showBody && body && <p className={view.layout === 'prompt' ? 'day-prompt-text' : 'body-copy'}>{body}</p>}
    {view.sections.length > 0 && <div className="day-structured">
      {view.sections.map((section) => {
        if (section.kind === 'pill') return <p key={section.label} className="structured-pill">{section.label}: {section.text}</p>;
        if (section.kind === 'list') {
          const items = section.items.map((item, idx) => <li key={idx}>{item}</li>);
          return <div key={section.label} className="structured-block"><strong>{section.label}</strong>{section.ordered ? <ol>{items}</ol> : <ul>{items}</ul>}</div>;
        }
        if (section.kind === 'reveal') {
          return <div key={section.label} className="structured-block">
            {!revealAnswer
              ? <button type="button" className="btn soft" onClick={() => setRevealAnswer(true)} data-testid="button-reveal-answer">Reveal the answer</button>
              : <div aria-live="polite">
                  {section.answer && <p><strong>{section.label}:</strong> {section.answer}</p>}
                  {section.explanation && <p>{section.explanation}</p>}
                </div>}
          </div>;
        }
        return <div key={section.label} className="structured-block"><strong>{section.label}</strong><p>{section.text}</p></div>;
      })}
    </div>}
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
    if (!window.confirm(`Publish “${calendar.title}”? Its ${calendar.dayCount} days will be locked and a share link will be created.`)) return;
    publish.mutate({ calendarId: calendar.id, data: { startDate, timeZone } }, {
      onSuccess: async (updated) => {
        queryClient.setQueryData(getGetCalendarQueryKey(calendar.id), updated);
        await queryClient.invalidateQueries({ queryKey: getListCalendarsQueryKey() });
      },
      onError: (publishError) => setError(getErrorMessage(publishError, 'The calendar could not be published. Try again.')),
    });
  };

  return <section className="share-panel" aria-labelledby="publish-heading">
    <p className="eyebrow">All {calendar.dayCount} days are ready</p>
    <h2 id="publish-heading">Publish and get a share link.</h2>
    <p className="body-copy">Day 1 opens on the start date, then one more day opens each midnight in the time zone you choose, until all {calendar.dayCount} are open. After publishing, the days can’t be changed.</p>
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

/** Day 1 preview: shown while it is written, then accepted or retried. */
/**
 * The create page's Day 1 preview. Nothing is saved as a calendar until the
 * owner approves Day 1; then it is theirs, the rest is written to match, and
 * it can't be restarted (the API enforces this).
 */
function PreviewPanel({ calendar, onApprove, onRetry, onStartOver, busy }: {
  calendar: ApiCalendarDetail;
  onApprove: () => void;
  onRetry: () => void;
  onStartOver: () => void;
  busy: boolean;
}) {
  const day1 = calendar.days.find((day) => day.dayNumber === 1);
  const ready = calendar.generationStatus === 'preview_ready' && day1 && hasDayContent(day1);
  const rest = calendar.dayCount - 1;
  const startOver = <button type="button" className="btn soft" onClick={onStartOver} disabled={busy} data-testid="button-start-over">Start over</button>;
  if (calendar.generationStatus === 'previewing') {
    return <section className="preview-stage" role="status" aria-live="polite" data-testid="status-preview-writing">
      <p className="eyebrow">Your Day 1 preview</p>
      <p className="generation-progress-text"><WandSparkles size={14} aria-hidden="true" /> We’re getting Day 1 ready. This preview isn’t saved as a calendar until you approve it.</p>
    </section>;
  }
  if (!ready || !day1) {
    return <section className="preview-stage" data-testid="panel-preview-failed">
      <p className="eyebrow">Your Day 1 preview</p>
      <div className="form-error" role="alert">{calendar.generationError ?? 'Day 1 couldn’t be made this time.'}</div>
      <div className="preview-actions"><button type="button" className="btn" onClick={onRetry} disabled={busy} data-testid="button-retry-preview"><WandSparkles size={15} aria-hidden="true" /> Try a different Day 1</button>{startOver}</div>
    </section>;
  }
  const view = dayView(toDayInput(calendar, day1));
  return <section className="preview-stage" aria-labelledby="preview-heading" data-testid="panel-preview-ready">
    <p className="eyebrow">Your Day 1 preview</p>
    <h2 id="preview-heading" className="preview-stage-title">Do you like this Day 1?</h2>
    <p className="body-copy">Approve it and this becomes your calendar: Day 1 stays exactly as shown and the other {rest} days are written to match. After that it can’t be restarted. Or try a different Day 1.</p>
    <p className="small-muted" style={{ textAlign: 'left' }} data-testid="note-preview-allowance">{FREE_CALENDAR_RULE}</p>
    <div className="preview-paper">
      <div className="preview-paper-top"><span>YOUR DAY ONE</span><span>01 / {String(calendar.dayCount).padStart(2, '0')}</span></div>
      <div className="preview-copy">
        <h3>{view.showTitle ? day1.title : 'Day 1'}</h3>
        <DayBody view={view} body={day1.body} imageUrl={day1.imageKey ? ownerDayImageUrl(calendar.id, 1, day1.imageKey) : null} />
      </div>
    </div>
    {calendar.generationError && <p className="small-muted" style={{ textAlign: 'left' }} data-testid="note-preview">{calendar.generationError}</p>}
    <div className="preview-actions">
      <button type="button" className="btn" onClick={onApprove} disabled={busy} data-testid="button-approve-day1"><Sparkles size={15} aria-hidden="true" /> Approve Day 1 &amp; make my calendar</button>
      <button type="button" className="btn soft" onClick={onRetry} disabled={busy} data-testid="button-retry-preview"><WandSparkles size={15} aria-hidden="true" /> Try a different Day 1</button>
      {startOver}
    </div>
  </section>;
}

/** How often the calendar page checks on server-side generation. */
const GENERATION_POLL_MS = 3000;

function CalendarPage() {
  const params = useParams<{ calendarId: string }>();
  const account = useGetMe({ query: { retry: false } });
  const calendarQuery = useGetCalendar(params.calendarId, {
    query: {
      enabled: Boolean(account.data),
      retry: false,
      // The server writes the days; poll until it is done.
      refetchInterval: (query) => {
        const status = query.state.data?.generationStatus;
        return status === 'previewing' || status === 'generating' ? GENERATION_POLL_MS : false;
      },
    },
  });
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const [deleteError, setDeleteError] = useState('');
  const [retryError, setRetryError] = useState('');
  const deleteCalendar = useDeleteCalendar();
  const generateCalendar = useGenerateCalendar();
  const generationStatus = calendarQuery.data?.generationStatus;
  const wasGenerating = useRef(false);

  // Refresh the dashboard list once a run finishes.
  useEffect(() => {
    if (generationStatus === 'generating' || generationStatus === 'previewing') wasGenerating.current = true;
    else if (wasGenerating.current) {
      wasGenerating.current = false;
      void queryClient.invalidateQueries({ queryKey: getListCalendarsQueryKey() });
    }
  }, [generationStatus, queryClient]);

  /** Finish an approved calendar's unfinished days (never a restart). */
  const generateRemaining = (calendar: ApiCalendarDetail) => {
    setRetryError('');
    generateCalendar.mutate({ calendarId: calendar.id }, {
      onSuccess: (updated) => queryClient.setQueryData(getGetCalendarQueryKey(calendar.id), updated),
      onError: (error) => setRetryError(getErrorMessage(error, 'Generation could not be started. Try again.')),
    });
  };

  if (account.isLoading) return <div className="daybyday"><Header /><LoadingPage /></div>;
  if (account.isError && getErrorStatus(account.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}`} /></div>;
  if (!account.data) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}`} /></div>;
  if (calendarQuery.isLoading) return <Shell user={account.data}><LoadingPage message="Opening your calendar…" /></Shell>;
  if (calendarQuery.isError && getErrorStatus(calendarQuery.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}`} /></div>;
  if (!calendarQuery.data) return <Shell user={account.data}><main className="page"><div className="empty-state" role="alert">{getErrorMessage(calendarQuery.error, 'This calendar could not be found.')}</div></main></Shell>;

  const calendar = calendarQuery.data;
  const dayCount = calendar.dayCount;
  const contentDays = calendar.days.filter(hasDayContent).length;
  const progress = calendarProgress(calendar.type, dayCount, calendar.days.map((d) => ({ dayNumber: d.dayNumber, imageKey: d.imageKey, written: hasDayContent(d) })));
  const remaining = progress.daysLeft;
  const pictured = needsEveryPicture(calendar.type);
  const generating = calendar.status === 'draft' && calendar.generationStatus === 'generating';
  const tileDays: TutorialDay[] = Array.from({ length: dayCount }, (_, index) => {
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
        <p className="small-muted" style={{ textAlign: 'left' }}>Theme: {calendar.theme.name} · {contentDays} of {dayCount} days written</p>
      </div>
      <div className="calendar-header-actions">
        {calendar.status === 'draft' && !progress.ready && !generating
          && <button type="button" className="btn" onClick={() => generateRemaining(calendar)} disabled={generateCalendar.isPending} data-testid="button-generate-remaining">
              <WandSparkles size={15} aria-hidden="true" /> {remaining === dayCount
                ? `Write all ${dayCount} days`
                : remaining > 0
                  ? 'Finish the calendar'
                  : `Make the ${progress.picturesLeft} missing ${progress.picturesLeft === 1 ? 'picture' : 'pictures'}`}
            </button>}
        <button type="button" className="btn soft" onClick={deleteThisCalendar} disabled={deleteCalendar.isPending} data-testid="button-delete-calendar">
          {deleteCalendar.isPending ? 'Deleting…' : 'Delete calendar'}
        </button>
      </div>
    </div>
    {generating && <div className="generation-progress" data-testid="status-generation-progress">
      <p className="generation-progress-text" role="status" aria-live="polite"><WandSparkles size={14} aria-hidden="true" /> {pictured
        ? `Making your days… ${contentDays} of ${dayCount} written · ${progress.pictures} of ${dayCount} pictures`
        : `Writing your days… ${contentDays} of ${dayCount} done`}</p>
      <div className="generation-progress-track" role="progressbar" aria-label={pictured ? 'Days and pictures made' : 'Days written'} aria-valuemin={0} aria-valuemax={progress.workTotal} aria-valuenow={progress.workTotal - progress.workLeft}><span style={{ width: `${Math.round(((progress.workTotal - progress.workLeft) / progress.workTotal) * 100)}%` }} /></div>
      <p className="small-muted" style={{ textAlign: 'left' }}>{pictured ? 'Pictures follow the writing, a couple at a time. ' : ''}Finished days open as they arrive. You can leave this page and come back; we’ll keep going.</p>
    </div>}
    {deleteError && <div className="form-error" role="alert">{deleteError}</div>}
    {calendar.status === 'draft' && calendar.generationStatus === 'failed' && calendar.generationError && <div className="form-error" role="alert" data-testid="alert-generate-error">{calendar.generationError}</div>}
    {retryError && <div className="form-error" role="alert">{retryError}</div>}
    {calendar.status === 'published' && calendar.shareToken && <SharePanel title={calendar.title} shareToken={calendar.shareToken} />}
    {calendar.status === 'draft' && progress.ready && <PublishPanel calendar={calendar} />}
    {calendar.status === 'draft' && !generating && remaining === 0 && progress.picturesLeft > 0 && <p className="day-image-note" role="note" data-testid="note-pictures-needed">Every day needs its picture before you can publish. {progress.picturesLeft} {progress.picturesLeft === 1 ? 'is' : 'are'} still missing.</p>}
    {<section className="calendar-board" aria-label={`${dayCount}-day calendar`}>
        <div className="board-head"><div><span className="board-kicker">Your calendar</span><strong>One small step at a time</strong></div><span className="opened-pill"><Clock3 size={13} /> {calendar.status === 'published' ? `${calendar.unlockedDays} open` : 'Not shared yet'}</span></div>
        <div className={`days-grid count-${calendar.dayCount}`}>{tileDays.map((day) => <DayTile key={day.dayNumber} day={day} onOpen={() => {
          if (day.state !== 'locked') setLocation(`/calendar/${calendar.id}/day/${day.dayNumber}`);
        }} />)}</div>
        <div className="board-foot"><span>{calendar.status === 'published' ? `Day 1: ${calendar.startDate ?? 'not set'}` : 'Only you can see it until you share it.'}</span><strong>{calendar.timeZone}</strong></div>
      </section>}
    <PageAd />
  </main></Shell>;
}

function CalendarDayEntry() {
  const params = useParams<{ calendarId: string; dayNumber: string }>();
  const dayNumber = Number(params.dayNumber);
  const account = useGetMe({ query: { retry: false } });
  const calendarQuery = useGetCalendar(params.calendarId, {
    query: {
      enabled: Boolean(account.data),
      retry: false,
      // Pictures land in the background; keep the page current while they do.
      refetchInterval: (query) => {
        const status = query.state.data?.generationStatus;
        return status === 'previewing' || status === 'generating' ? GENERATION_POLL_MS : false;
      },
    },
  });

  if (account.isLoading) return <div className="daybyday"><Header /><LoadingPage /></div>;
  if (account.isError && getErrorStatus(account.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}/day/${params.dayNumber}`} /></div>;
  if (!account.data) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}/day/${params.dayNumber}`} /></div>;
  if (calendarQuery.isLoading) return <Shell user={account.data}><LoadingPage message="Opening this day…" /></Shell>;
  if (calendarQuery.isError && getErrorStatus(calendarQuery.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo={`/calendar/${params.calendarId}/day/${params.dayNumber}`} /></div>;
  if (!calendarQuery.data) return <Shell user={account.data}><main className="page"><div className="empty-state" role="alert">{getErrorMessage(calendarQuery.error, 'This calendar could not be found.')}</div></main></Shell>;

  const calendar = calendarQuery.data;
  const day = calendar.days.find((candidate) => candidate.dayNumber === dayNumber);
  if (!day || dayNumber < 1 || dayNumber > calendar.dayCount) return <NotFound />;
  const locked = calendar.status === 'published' && dayNumber > calendar.unlockedDays;
  if (locked) return <Shell user={account.data}><main className="page"><div className="empty-state"><strong>This day is not open yet.</strong><br />It will open according to the calendar’s shared schedule.</div></main></Shell>;

  const dayPopulated = hasDayContent(day);
  const view = dayView(toDayInput(calendar, day));
  return <div className="daybyday"><Header user={account.data} /><main className="day-screen">
    <article className="day-entry"><div className="day-entry-inner">
      <div className="day-entry-top"><span>{calendar.title}</span><span>DAY {String(dayNumber).padStart(2, '0')} / {String(calendar.dayCount).padStart(2, '0')}</span></div>
      <div className="day-entry-number" aria-hidden="true">{String(dayNumber).padStart(2, '0')}</div>
      <p className="eyebrow">A small step, just for today</p>
      <h1>{view.showTitle && day.title ? day.title : `Day ${dayNumber}`}</h1>
      {dayPopulated
        ? <DayBody view={view} body={day.body} imageUrl={day.imageKey ? ownerDayImageUrl(calendar.id, dayNumber, day.imageKey) : null} />
        : <p className="body-copy">This day hasn’t been written yet.</p>}
      {calendar.status === 'draft' && !dayPopulated && <p className="small-muted" style={{ textAlign: 'left' }}>Missing days are written when you select “Finish the calendar” on the calendar page.</p>}
      <div className="entry-actions">
        <Link href={`/calendar/${calendar.id}`} className="btn soft" data-testid="link-return-calendar"><ArrowLeft size={15} /> Return to calendar</Link>
        {dayNumber < calendar.dayCount && <Link href={`/calendar/${calendar.id}/day/${dayNumber + 1}`} className="btn" data-testid="link-next-day">Next day <ArrowRight size={15} /></Link>}
      </div>
    </div></article>
    <PageAd />
  </main></div>;
}

/**
 * Optional sponsor message under the shared calendar overview. Renders
 * nothing unless the server turned the slot on. Text only, so it makes no
 * extra request; the link opens only when clicked.
 */
function SponsorSlot({ sponsor }: { sponsor: SponsorData | null | undefined }) {
  const view = sponsorDisplay(sponsor);
  if (!view) return null;
  return <aside className={`sponsor-slot${view.preview ? ' preview' : ''}`} aria-label={view.label} data-testid="sponsor-slot">
    <span className="sponsor-label">{view.label}</span>
    <p className="sponsor-text">{view.href
      ? <a href={view.href} target="_blank" rel="sponsored noopener noreferrer">{view.text}</a>
      : view.text}</p>
  </aside>;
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
      <section className="calendar-board" aria-label={`${calendar.dayCount}-day shared calendar`}>
        <div className="board-head"><div><span className="board-kicker">{calendar.theme.name}</span><strong>One shared calendar, same for everyone</strong></div><span className="opened-pill"><Clock3 size={13} /> {calendar.unlockedDays} open</span></div>
        <div className={`days-grid count-${calendar.dayCount}`}>{tileDays.map((day) => <DayTile key={day.dayNumber} day={day} onOpen={() => {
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
    <SponsorSlot sponsor={calendar.sponsor} />
    <PageAd />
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
  if (!day || dayNumber < 1 || dayNumber > calendar.dayCount) return <NotFound />;
  if (day.state === 'locked') return <div className="daybyday"><Header /><main className="page"><div className="empty-state"><strong>This day isn’t open yet.</strong><br />It opens on the same date for everyone who has the link.</div></main></div>;
  const view = dayView(toDayInput(calendar, { ...day, content: day.content ?? {} }));
  return <div className="daybyday"><Header /><main className="day-screen">
    <article className="day-entry"><div className="day-entry-inner">
      <div className="day-entry-top"><span>{calendar.title}</span><span>DAY {String(dayNumber).padStart(2, '0')} / {String(calendar.dayCount).padStart(2, '0')}</span></div>
      <div className="day-entry-number" aria-hidden="true">{String(dayNumber).padStart(2, '0')}</div>
      <p className="eyebrow">A small step, just for today</p>
      <h1>{view.showTitle && day.title ? day.title : `Day ${dayNumber}`}</h1>
      <DayBody view={view} body={day.body} imageUrl={day.imageKey ? sharedDayImageUrl(params.shareToken, dayNumber, day.imageKey) : null} />
      <div className="entry-actions"><Link href={`/share/${params.shareToken}`} className="btn soft"><ArrowLeft size={15} /> Return to calendar</Link></div>
    </div></article>
    <PageAd />
  </main></div>;
}

const typeConfig: Record<ActivityKind, { detailLabel: string; detail: string; format: string; description: string }> = {
  Art: { detailLabel: 'What should the art show?', detail: 'A winter woodland scene', format: 'IMAGE-FIRST ENTRY', description: 'Choose a coloring page or a finished standalone image. A title is optional.' },
  Build: { detailLabel: 'What should the build images inspire?', detail: 'Small winter-inspired objects someone could make', format: 'IMAGE-ONLY BUILD REFERENCE', description: 'Each day shows an image reference. The app does not create a 3D model or STL file.' },
  Inspire: { detailLabel: 'What should each day’s thought or question be about?', detail: 'Notice one small thing that made today better', format: 'SHORT THOUGHT OR QUESTION', description: INSPIRE_DESCRIPTION },
  Recipe: { detailLabel: 'What kind of recipes should appear?', detail: 'Easy, cozy winter breakfasts', format: 'IMAGE + RECIPE', description: 'Pair an image with ingredients and steps; some days may be text-only.' },
  Quiz: { detailLabel: 'What should the quiz cover?', detail: 'Everyday nature and winter traditions', format: 'QUESTION + ANSWER REVEAL', description: 'A question appears first, followed by a fixed answer and explanation.' },
  Challenge: { detailLabel: 'What should each day ask someone to try?', detail: 'Small creative exercises that fit into a few minutes', format: 'TASK + COMPLETION CUE', description: 'A concrete action with a few clear steps or constraints.' },
  'Mini-lesson': { detailLabel: 'What should the mini-lessons teach?', detail: 'One useful idea about how plants grow', format: 'IDEA + EXAMPLE', description: 'A short explanation with an example and an optional source.' },
};
const themeChoices = ['Pine & paper', 'Cranberry quilt', 'Midwinter sky'];

function Generator() {
  const [, setLocation] = useLocation();
  const account = useGetMe({ query: { retry: false } });
  const queryClient = useQueryClient();
  const createPreview = useCreatePreview();
  const approvePreview = useApprovePreview();
  const retryPreview = useRetryPreview();
  const discardPreview = useDiscardPreview();
  const [submitError, setSubmitError] = useState('');
  // This tab's uncommitted Day 1 preview, if one is showing (lib/previewSession.ts).
  const [previewId, setPreviewId] = useState<string | null>(null);
  const userId = account.data?.id;
  useEffect(() => {
    // After a refresh, show the same preview again (this tab only).
    if (userId && !previewId) setPreviewId(loadPreviewSession(userId));
  }, [userId, previewId]);
  const preview = useGetPreview(previewId ?? '', {
    query: {
      enabled: Boolean(previewId),
      retry: false,
      refetchInterval: (query) => (query.state.data?.generationStatus === 'previewing' ? GENERATION_POLL_MS : false),
    },
  });
  const previewError = preview.isError ? preview.error : null;
  useEffect(() => {
    if (!previewError || !previewId) return;
    const code = (previewError as { data?: { error?: unknown } }).data?.error;
    clearPreviewSession();
    if (code === 'preview_approved') {
      // Approved in another tab or before a refresh: it's a calendar now.
      setLocation(`/calendar/${previewId}`);
    } else {
      setPreviewId(null);
      setSubmitError('That preview has expired. Start a new one; nothing was charged.');
    }
  }, [previewError, previewId, setLocation]);
  const leavePreview = () => {
    clearPreviewSession();
    setPreviewId(null);
  };
  const approve = () => {
    const current = preview.data;
    if (!current) return;
    setSubmitError('');
    approvePreview.mutate({ previewId: current.id, data: { previewVersion: current.updatedAt } }, {
      onSuccess: async (calendar) => {
        clearPreviewSession();
        queryClient.setQueryData(getGetCalendarQueryKey(calendar.id), calendar);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getListCalendarsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() }),
        ]);
        setLocation(`/calendar/${calendar.id}`);
      },
      onError: (error) => {
        void preview.refetch();
        setSubmitError(getErrorMessage(error, 'Day 1 could not be approved. Try again.'));
      },
    });
  };
  const retry = () => {
    if (!previewId) return;
    setSubmitError('');
    retryPreview.mutate({ previewId }, {
      onSuccess: (updated) => queryClient.setQueryData(getGetPreviewQueryKey(previewId), updated),
      onError: (error) => setSubmitError(getErrorMessage(error, 'A different Day 1 could not be started. Try again.')),
    });
  };
  const startOver = () => {
    if (!previewId) return;
    setSubmitError('');
    // Throwing a preview away never charges anything; ignore a failed discard.
    discardPreview.mutate({ previewId }, { onSettled: leavePreview });
  };
  const [draft, setDraft] = useState<CalendarDraft>({
    title: 'A little winter ritual', goal: 'Make winter days feel a little cozier', type: 'Recipe', typeDetail: typeConfig.Recipe.detail,
    artMode: 'coloring', progressiveDifficulty: false, theme: themeChoices[0], dayCount: 24,
  });
  const config = typeConfig[draft.type];
  const update = <K extends keyof CalendarDraft>(key: K, value: CalendarDraft[K]) => setDraft(previous => ({ ...previous, [key]: value }));
  const changeType = (type: ActivityKind) => { update('type', type); update('typeDetail', typeConfig[type].detail); };
  const formComplete = Boolean(draft.title.trim() && draft.goal.trim() && draft.typeDetail.trim());
  const submit = async () => {
    setSubmitError('');
    if (!formComplete) {
      setSubmitError('Add a title, what you’re counting down to, and what each day should cover, then preview Day 1.');
      return;
    }
    try {
      const started = await createPreview.mutateAsync({
        data: {
          title: draft.title.trim(),
          goal: draft.goal.trim(),
          type: apiCalendarTypes[draft.type],
          typeDetail: draft.typeDetail.trim() || undefined,
          ...(draft.type === 'Art' ? { artMode: draft.artMode } : {}),
          progressiveDifficulty: draft.progressiveDifficulty,
          dayCount: draft.dayCount,
          theme: { name: draft.theme },
        },
      });
      if (account.data) savePreviewSession({ userId: account.data.id, previewId: started.id });
      queryClient.setQueryData(getGetPreviewQueryKey(started.id), started);
      setPreviewId(started.id);
    } catch (error) {
      setSubmitError(getErrorMessage(error, 'Your Day 1 preview could not be started. Try again.'));
    }
  };

  if (account.isLoading) return <div className="daybyday"><Header /><LoadingPage /></div>;
  if (account.isError && getErrorStatus(account.error) === 401) return <div className="daybyday"><Header /><SignInRequired returnTo="/create" /></div>;
  if (!account.data) return <div className="daybyday"><Header /><SignInRequired returnTo="/create" /></div>;
  if (previewId) {
    const busy = approvePreview.isPending || retryPreview.isPending || discardPreview.isPending;
    return <Shell active="create" user={account.data}><main className="page">
      {preview.data
        ? <PreviewPanel calendar={preview.data} onApprove={approve} onRetry={retry} onStartOver={startOver} busy={busy} />
        : <LoadingPage message="Opening your Day 1 preview…" />}
      {approvePreview.isPending && <p className="small-muted" role="status" style={{ textAlign: 'left' }}>Approving Day 1…</p>}
      {submitError && <div className="form-error" role="alert" data-testid="alert-preview-error">{submitError}</div>}
      {preview.data && <PageAd />}
    </main></Shell>;
  }
  return <Shell active="create" user={account.data}><main className="page">
    <div className="generator-intro"><div><p className="eyebrow">A small ritual, made for you</p><h1 className="display">Make room for a little wonder.</h1><p className="body-copy">Describe your calendar and preview Day 1, picture included. Approve it and it becomes your calendar, with the rest of your days written to match; or try a different Day 1.</p>
      <p className="body-copy" data-testid="note-free-allowance"><strong>{FREE_CALENDAR_RULE}</strong> {FREE_CALENDAR_COUNTED}</p></div><span className="demo-note"><ShieldCheck size={13} /> NOTHING IS SAVED UNTIL YOU APPROVE DAY 1</span></div>
    <label className="form-title" htmlFor="calendar-title">Calendar title</label>
    <input id="calendar-title" className="text-field" maxLength={120} value={draft.title} onChange={event => update('title', event.target.value)} data-testid="input-calendar-title" />
    <div className="divider" />
    <div className="generator-layout single">
      <section className="form-panel">
        <div className="section-kicker"><span>First, the good part</span><span>01 / 03</span></div>
        <label className="form-title" htmlFor="goal">What are you counting down to?</label>
        <p className="help" id="goal-help">Pick a topic or a small ritual to look forward to.</p>
        <textarea id="goal" className="textarea-field" maxLength={2000} rows={3} value={draft.goal} onChange={event => update('goal', event.target.value)} aria-describedby="goal-help" data-testid="input-calendar-goal" />
        <div className="input-foot"><span>Specific is lovely, but not required.</span><span>{draft.goal.length} / 2000</span></div>
        <div className="divider" />
        <div className="section-kicker"><span>Shape the days</span><span>02 / 03</span></div>
        <fieldset className="length-choice" aria-describedby="length-help">
          <legend className="form-title">Calendar length</legend>
          <p className="help" id="length-help">Choose 12 or 24 days.</p>
          <div className="length-options">
            {calendarLengths.map(({ value, hint }) => <label key={value} className={`length-option ${draft.dayCount === value ? 'selected' : ''}`}>
              <input type="radio" name="calendar-length" value={value} checked={draft.dayCount === value} onChange={() => update('dayCount', value)} data-testid={`radio-length-${value}`} />
              <span><strong>{value} days</strong><small>{hint}</small></span>
            </label>)}
          </div>
        </fieldset>
        <label className="form-title" htmlFor="calendar-type">Type of calendar</label>
        <p className="help">The type shapes each day’s format and your Day 1 preview.</p>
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
        <label className="check-row"><input type="checkbox" checked={draft.progressiveDifficulty} onChange={event => update('progressiveDifficulty', event.target.checked)} data-testid="checkbox-progressive-difficulty" /><span><strong>Make each day more difficult</strong><small>Build up gradually across the {draft.dayCount} days, where it suits this type.</small></span></label>
        <div className="divider" />
        <div className="section-kicker"><span>Set the scene</span><span>03 / 03</span></div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><span className="form-title">Choose a whole-calendar theme</span><span className="output-label">FREE</span></div>
        <p className="help">A little wrapping paper for all {draft.dayCount} days.</p>
        <div className="themes" role="group" aria-label="Calendar themes">{themeChoices.map((theme, index) => <button key={theme} className={`theme-option ${draft.theme === theme ? 'selected' : ''}`} type="button" aria-pressed={draft.theme === theme} onClick={() => update('theme', theme)} data-testid={`button-theme-${index + 1}`}>
          <span className={`swatch ${index === 1 ? 'quilt' : index === 2 ? 'sky' : ''}`}><span className="swatch-card" aria-hidden="true">{draft.dayCount}</span></span><strong>{theme}</strong><small>Included</small>{draft.theme === theme && <span className="theme-check"><Check size={11} /></span>}
        </button>)}</div>
      </section>
    </div>
    <section className="rules"><div><p className="eyebrow">The promise of My Advent Calendar</p><h2>Small enough to keep.</h2></div><div className="rule"><span className="rule-num">01</span><span><strong>Gentle by design.</strong><br />One small thing at a time.</span></div><div className="rule"><span className="rule-num">02</span><span><strong>Safe and thoughtful.</strong><br />No dangerous content.</span></div><div className="rule"><span className="rule-num">03</span><span><strong>One shared version.</strong><br />Published content is the same for everyone.</span></div></section>
    <div className="generator-bottom">
      <p><LockKeyhole size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />{formComplete ? 'Previewing Day 1 is free and isn’t saved.' : 'Fill in every field to preview Day 1.'}</p>
      <button className="btn" type="button" onClick={submit} disabled={createPreview.isPending || !formComplete || !account.data.canCreateCalendar} data-testid="button-create-calendar-submit">
        {createPreview.isPending ? 'Starting your preview…' : 'Preview Day 1'} <ArrowRight size={15} aria-hidden="true" />
      </button>
    </div>
    {!account.data.canCreateCalendar && <div className="form-error" role="status" data-testid="note-allowance-blocked">
      {createBlockedText(account.data)} <Link href="/dashboard" className="text-link" data-testid="link-existing-calendars">Go to your calendars <ArrowRight size={14} /></Link>
    </div>}
    {submitError && <div className="form-error" role="alert">{submitError}</div>}
    <PageAd />
  </main></Shell>;
}

function Router() {
  return (
    // Keep a shared shell (sidebar, navbar) outside the boundary so it
    // survives a page crash.
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={HomeRedirect} />
        <Route path="/sign-in/*?" component={SignInPage} />
        <Route path="/sign-up/*?" component={SignUpPage} />
        <Route path="/dashboard">
          <ProtectedPage returnTo="/dashboard"><Dashboard /></ProtectedPage>
        </Route>
        <Route path="/create">
          <ProtectedPage returnTo="/create"><Generator /></ProtectedPage>
        </Route>
        <Route path="/guide/day/:dayNumber" component={TutorialDayEntry} />
        <Route path="/guide" component={TutorialCalendarPage} />
        <Route path="/share/:shareToken/day/:dayNumber" component={SharedDayEntry} />
        <Route path="/share/:shareToken" component={SharedCalendarPage} />
        <Route path="/calendar/:calendarId/day/:dayNumber">
          {(params) => <ProtectedPage returnTo={`/calendar/${params.calendarId}/day/${params.dayNumber}`}><CalendarDayEntry /></ProtectedPage>}
        </Route>
        <Route path="/calendar/:calendarId">
          {(params) => <ProtectedPage returnTo={`/calendar/${params.calendarId}`}><CalendarPage /></ProtectedPage>}
        </Route>
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();
  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      localization={{
        signIn: { start: { title: 'Welcome back', subtitle: 'Sign in to access your calendars' } },
        signUp: { start: { title: 'Create your account', subtitle: 'Start a daily ritual with My Advent Calendar' } },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <TooltipProvider>
          <Router />
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <ClerkProviderWithRoutes />
    </WouterRouter>
  );
}

export default App;
