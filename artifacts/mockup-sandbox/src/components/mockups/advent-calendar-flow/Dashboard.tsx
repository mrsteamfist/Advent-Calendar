import { ArrowRight, BookOpen, CalendarDays, Check, ChevronRight, Clock3, Plus, Sparkles, Users } from "lucide-react";
import { AppLayout } from "./_shared/AppLayout";

const guideRoute = "/__mockup/preview/advent-calendar-flow/CalendarGuide";
const generatorRoute = "/__mockup/preview/advent-calendar-flow/Generator";

const sharedCalendars = [
  {
    title: "Tiny Italian, Every Morning",
    subject: "Italian · 24 small lessons",
    sharedBy: "Mara Bellini",
    initials: "MB",
    color: "rose",
    progress: 9,
    note: "A little language before the kettle boils.",
  },
  {
    title: "Draw a Winter Bird",
    subject: "Sketching · 24 prompts",
    sharedBy: "Theo Park",
    initials: "TP",
    color: "blue",
    progress: 14,
    note: "One loose, lovely sketch each day.",
  },
  {
    title: "The Art of Better Bread",
    subject: "Baking · 24 tiny practices",
    sharedBy: "June Holloway",
    initials: "JH",
    color: "gold",
    progress: 5,
    note: "From first fold to a proper crust.",
  },
];

function CalendarCard({
  title,
  subject,
  sharedBy,
  initials,
  color,
  progress,
  note,
}: (typeof sharedCalendars)[number]) {
  return (
    <a href={guideRoute} className={`db-shared-card db-shared-card--${color}`}>
      <div className="db-card-topline">
        <span className="db-mini-calendar" aria-hidden="true">
          <span>DAY</span>
          <strong>24</strong>
        </span>
        <span className="db-progress-label">{progress} of 24 opened</span>
      </div>
      <h3>{title}</h3>
      <p className="db-card-subject">{subject}</p>
      <p className="db-card-note">{note}</p>
      <div className="db-progress-track" aria-label={`${progress} of 24 days opened`}>
        <span style={{ width: `${(progress / 24) * 100}%` }} />
      </div>
      <div className="db-card-footer">
        <span className="db-sharer">
          <span className={`db-initials db-initials--${color}`}>{initials}</span>
          Shared by {sharedBy}
        </span>
        <ChevronRight size={17} strokeWidth={1.8} />
      </div>
    </a>
  );
}

export function Dashboard() {
  return (
    <AppLayout active="dashboard">
      <section className="db-welcome">
        <div className="db-welcome-copy">
          <p className="advent-flow__eyebrow">YOUR LITTLE CORNER OF THE SEASON</p>
          <h1 className="advent-flow__display">Make room for a little wonder.</h1>
          <p className="advent-flow__body">
            A good habit grows one small day at a time. Pick up where you left off, or borrow a
            little inspiration from someone you know.
          </p>
          <a href={generatorRoute} className="advent-flow__button db-create-button">
            <Plus size={17} /> Make a calendar <ArrowRight size={15} />
          </a>
        </div>
        <div className="db-welcome-art" aria-hidden="true">
          <div className="db-art-sun" />
          <div className="db-art-branch db-art-branch--one" />
          <div className="db-art-branch db-art-branch--two" />
          <div className="db-art-ticket">
            <span className="db-ticket-top">A SMALL THING, DAILY</span>
            <span className="db-ticket-number">24</span>
            <span className="db-ticket-bottom">DAYS TO GROW</span>
          </div>
          <span className="db-art-star db-art-star--one">✳</span>
          <span className="db-art-star db-art-star--two">✦</span>
          <span className="db-art-caption">the season<br />of showing up</span>
        </div>
      </section>

      <section className="db-owned-section" aria-labelledby="owned-heading">
        <div className="db-section-heading">
          <div>
            <p className="advent-flow__eyebrow">MADE BY YOU</p>
            <h2 id="owned-heading">Your calendars</h2>
          </div>
          <span className="db-count-pill">1 calendar</span>
        </div>

        <a href={guideRoute} className="db-owned-card">
          <div className="db-owned-visual">
            <div className="db-owned-paper">
              <span className="db-paper-kicker">MY ADVENT CALENDAR GUIDE</span>
              <span className="db-paper-title">The Advent<br />Calendar Creator</span>
              <span className="db-paper-line" />
              <span className="db-paper-days"><CalendarDays size={14} /> 24 days to make it yours</span>
              <span className="db-paper-dots" aria-hidden="true">01　02　03　04</span>
            </div>
            <span className="db-owned-stamp"><Check size={13} /> YOURS</span>
          </div>
          <div className="db-owned-info">
            <div className="db-owned-title-row">
              <div>
                <span className="db-tutorial-tag"><Sparkles size={12} /> YOUR STARTING POINT</span>
                <h3>Advent Calendar Creator</h3>
              </div>
              <span className="db-round-arrow"><ArrowRight size={18} /></span>
            </div>
            <p>Learn the little steps behind a meaningful 24-day learning ritual.</p>
            <div className="db-owned-meta">
              <span><BookOpen size={14} /> Tutorial calendar</span>
              <span><Clock3 size={14} /> About 5 min a day</span>
              <span className="db-status"><span /> Ready when you are</span>
            </div>
          </div>
        </a>
      </section>

      <section className="db-shared-section" aria-labelledby="shared-heading">
        <div className="db-section-heading db-shared-heading">
          <div>
            <p className="advent-flow__eyebrow">A LITTLE KINDNESS, PASSED ALONG</p>
            <h2 id="shared-heading">Shared with you</h2>
            <p className="db-section-intro">Three tiny journeys someone thought you might like.</p>
          </div>
          <span className="db-shared-count"><Users size={14} /> 3 shared</span>
        </div>
        <div className="db-shared-grid">
          {sharedCalendars.map((calendar) => (
            <CalendarCard key={calendar.title} {...calendar} />
          ))}
        </div>
        <a className="db-more-link" href={guideRoute}>
          See what’s inside a calendar <ArrowRight size={15} />
        </a>
      </section>

      <aside className="db-bottom-note">
        <span className="db-note-mark">24</span>
        <p><strong>No catching up required.</strong> These calendars are made for your own pace.</p>
        <span className="db-note-flourish" aria-hidden="true">✳</span>
      </aside>

      <style>{`
        .db-welcome {
          display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 40px;
          align-items: center; padding: 20px 0 52px; border-bottom: 1px solid var(--af-line);
        }
        .db-welcome-copy { max-width: 650px; }
        .db-welcome-copy .advent-flow__display { max-width: 620px; }
        .db-welcome-copy .advent-flow__body { max-width: 570px; margin: 18px 0 24px; }
        .db-create-button { text-decoration: none; }
        .db-create-button svg:last-child { margin-left: 7px; }
        .db-welcome-art {
          height: 246px; position: relative; overflow: hidden; border-radius: 46% 46% 14px 14px;
          background: #e9e1cd; border: 1px solid #ded2ba;
          background-image: radial-gradient(circle at 20% 30%, rgba(255,255,255,.64) 0 1px, transparent 1.7px),
            radial-gradient(circle at 78% 65%, rgba(99,78,45,.12) 0 1px, transparent 1.8px);
          background-size: 17px 19px, 23px 21px;
        }
        .db-art-sun { position:absolute; width:130px;height:130px;border-radius:50%;background:#d3a96d;right:39px;top:32px;opacity:.85; }
        .db-art-branch { position:absolute; z-index:1;width:190px;height:2px;background:#48684c;left:13px;bottom:56px;transform:rotate(-34deg);transform-origin:left; }
        .db-art-branch--two { left:70px;bottom:2px;width:150px;transform:rotate(-57deg);opacity:.82; }
        .db-art-branch::before,.db-art-branch::after { content:"";position:absolute;width:48px;height:20px;border:1.5px solid #48684c;border-radius:100% 0 100% 0;transform:rotate(-35deg);top:-16px;left:36px; }
        .db-art-branch::after { left:94px;top:-10px;transform:rotate(20deg) scaleX(-1); }
        .db-ticket { position:absolute;z-index:2;left:50%;top:50%;transform:translate(-50%,-45%) rotate(-4deg);width:112px;height:145px;background:#fffaf0;border:1px solid #d9c9ac;box-shadow:5px 7px 0 rgba(58,72,50,.12);display:flex;flex-direction:column;align-items:center;justify-content:center; }
        .db-ticket-top,.db-ticket-bottom {font-size:7px;font-weight:800;letter-spacing:.12em;color:#64735b}
        .db-ticket-number {font-family:Georgia,serif;font-size:68px;line-height:1;color:#ad4750;margin:6px 0}
        .db-art-star { position:absolute;color:#ad4750;font-size:20px; }
        .db-art-star--one { left:42px;top:44px; }.db-art-star--two { right:27px;bottom:34px;color:#285c49;font-size:15px; }
        .db-art-caption { position:absolute;right:18px;bottom:18px;font-family:Georgia,serif;font-size:12px;font-style:italic;line-height:1.05;color:#526346;text-align:right; }
        .db-section-heading { display:flex;align-items:flex-end;justify-content:space-between;gap:16px;margin-bottom:20px; }
        .db-section-heading h2 { margin:7px 0 0;font-family:Georgia,"Times New Roman",serif;font-size:29px;letter-spacing:-.04em;font-weight:500;color:var(--af-evergreen-deep); }
        .db-owned-section { padding:37px 0 40px; }
        .db-count-pill,.db-shared-count { display:inline-flex;align-items:center;gap:7px;padding:7px 11px;border:1px solid var(--af-line);border-radius:99px;background:#fffdf8;color:#68776a;font-size:11px;font-weight:700; }
        .db-owned-card { display:grid;grid-template-columns:290px 1fr;min-height:218px;overflow:hidden;border:1px solid #e3dac8;border-radius:13px;background:var(--af-card);box-shadow:0 5px 18px rgba(55,63,42,.035);transition:transform 180ms ease,box-shadow 180ms ease; }
        .db-owned-card:hover,.db-shared-card:hover { transform:translateY(-3px);box-shadow:0 14px 28px rgba(55,63,42,.1); }
        .db-owned-visual { position:relative;display:grid;place-items:center;min-height:218px;overflow:hidden;background:#dce5d9; }
        .db-owned-visual::before,.db-owned-visual::after { content:"";position:absolute;width:125px;height:125px;border:1px solid rgba(46,88,66,.16);border-radius:50%; }
        .db-owned-visual::after {width:185px;height:185px}
        .db-owned-paper { position:relative;z-index:1;width:165px;min-height:171px;padding:17px 15px 12px;display:flex;flex-direction:column;background:#fffaf0;border:1px solid #d8cdb8;box-shadow:3px 6px 0 rgba(45,71,53,.14);transform:rotate(-2deg); }
        .db-paper-kicker {font-size:7px;font-weight:800;letter-spacing:.12em;color:#ad4750}
        .db-paper-title {margin-top:12px;font-family:Georgia,serif;font-size:19px;line-height:1.02;letter-spacing:-.04em;color:#244536}
        .db-paper-line {width:34px;height:1px;margin:10px 0;background:#c18a42}
        .db-paper-days {display:flex;align-items:center;gap:5px;font-size:8px;color:#68776a}
        .db-paper-dots {margin-top:auto;padding-top:10px;font-size:7px;letter-spacing:.05em;color:#a87a45}
        .db-owned-stamp {position:absolute;z-index:2;right:15px;top:15px;display:flex;align-items:center;gap:4px;padding:5px 7px;border-radius:4px;background:#285c49;color:white;font-size:8px;font-weight:800;letter-spacing:.1em}
        .db-owned-info {display:flex;flex-direction:column;justify-content:center;padding:25px 31px; }
        .db-owned-title-row {display:flex;justify-content:space-between;align-items:center;gap:15px}
        .db-tutorial-tag {display:inline-flex;align-items:center;gap:5px;color:#ad4750;font-size:9px;font-weight:800;letter-spacing:.12em}
        .db-owned-info h3 {margin:7px 0 0;font-family:Georgia,serif;font-size:25px;font-weight:500;letter-spacing:-.04em;color:#214435}
        .db-owned-info>p {margin:8px 0 18px;color:#768174;font-size:13px}
        .db-round-arrow {width:38px;height:38px;flex:none;display:grid;place-items:center;border:1px solid var(--af-line);border-radius:50%;color:#285c49;transition:background 160ms ease,color 160ms ease}
        .db-owned-card:hover .db-round-arrow {background:#285c49;color:#fffaf0}
        .db-owned-meta {display:flex;flex-wrap:wrap;gap:17px;border-top:1px solid #eee8dc;padding-top:14px;color:#748073;font-size:11px}
        .db-owned-meta span {display:inline-flex;align-items:center;gap:6px}
        .db-owned-meta .db-status {color:#587351}
        .db-status>span {width:6px;height:6px;border-radius:50%;background:#86a16d}
        .db-shared-section {padding:8px 0 38px}
        .db-shared-heading {align-items:flex-end}
        .db-section-intro {margin:6px 0 0;color:#788276;font-size:13px}
        .db-shared-grid {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:15px}
        .db-shared-card {min-height:237px;display:flex;flex-direction:column;padding:17px 18px 14px;border:1px solid #e5ddcf;border-radius:12px;background:#fffdf8;transition:transform 180ms ease,box-shadow 180ms ease}
        .db-card-topline {display:flex;align-items:center;justify-content:space-between;gap:6px}
        .db-mini-calendar {width:34px;height:38px;display:flex;flex-direction:column;align-items:center;justify-content:center;border:1px solid #e6d9c7;border-radius:5px;background:#fbf4e8;color:#a24a50}
        .db-mini-calendar span {font-size:6px;font-weight:800;letter-spacing:.12em}
        .db-mini-calendar strong {font-family:Georgia,serif;font-size:19px;line-height:1.05}
        .db-progress-label {color:#7d8778;font-size:9px;font-weight:700}
        .db-shared-card h3 {margin:14px 0 4px;font-family:Georgia,serif;font-size:18px;font-weight:500;line-height:1.17;letter-spacing:-.025em;color:#214435}
        .db-card-subject {margin:0;color:#ad4750;font-size:10px;font-weight:750}
        .db-card-note {margin:8px 0 12px;color:#778173;font-size:11px;line-height:1.4}
        .db-progress-track {height:4px;border-radius:8px;background:#eee9df;overflow:hidden;margin-top:auto}
        .db-progress-track span {display:block;height:100%;border-radius:inherit;background:#77966b}
        .db-shared-card--rose .db-progress-track span {background:#bb6870}
        .db-shared-card--gold .db-progress-track span {background:#c18a42}
        .db-card-footer {display:flex;align-items:center;justify-content:space-between;margin-top:11px;color:#8b9388}
        .db-sharer {display:flex;align-items:center;gap:7px;color:#748073;font-size:9px;font-weight:650}
        .db-initials {width:23px;height:23px;display:grid;place-items:center;border-radius:50%;font-size:8px;font-weight:800;background:#dfe7da;color:#3b624e}
        .db-initials--rose {background:#f0dfdf;color:#9a555b}.db-initials--gold {background:#efe4ce;color:#936b32}.db-initials--blue {background:#dde7e9;color:#496976}
        .db-more-link {display:inline-flex;align-items:center;gap:7px;margin-top:19px;color:#516d54;font-size:12px;font-weight:750}
        .db-more-link:hover {color:#ad4750}
        .db-bottom-note {position:relative;display:flex;align-items:center;gap:13px;padding:15px 18px;border-radius:9px;background:#f0ebdf;color:#768073;overflow:hidden}
        .db-note-mark {width:31px;height:31px;display:grid;place-items:center;border:1px solid #d5c9b4;border-radius:50%;font-family:Georgia,serif;font-size:12px;color:#9b7442}
        .db-bottom-note p {margin:0;font-size:12px}
        .db-bottom-note strong {color:#45614a}
        .db-note-flourish {margin-left:auto;color:#ad4750;font-size:18px}
        @media (max-width: 760px) {
          .db-welcome {grid-template-columns:1fr;gap:24px;padding-top:10px}
          .db-welcome-art {width:min(100%,380px);height:205px;justify-self:center}
          .db-owned-card {grid-template-columns:220px 1fr}
          .db-owned-visual {min-height:220px}
          .db-owned-info {padding:20px}
          .db-owned-meta {gap:9px 14px}
          .db-shared-grid {grid-template-columns:1fr}
          .db-shared-card {min-height:205px}
        }
        @media (max-width: 520px) {
          .db-section-heading h2 {font-size:25px}
          .db-owned-card {grid-template-columns:1fr}
          .db-owned-visual {min-height:205px}
          .db-owned-info {padding:20px 18px}
          .db-owned-info h3 {font-size:22px}
          .db-owned-meta {font-size:10px}
          .db-welcome-copy .advent-flow__display {font-size:39px}
          .db-shared-heading {align-items:flex-start}
          .db-count-pill,.db-shared-count {white-space:nowrap}
        }
      `}</style>
    </AppLayout>
  );
}
