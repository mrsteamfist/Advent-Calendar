import { useState } from "react";
import { ArrowRight, Check, ChevronDown, Clock3, Crown, Leaf, LockKeyhole, Sparkles, WandSparkles } from "lucide-react";
import { AppLayout } from "./_shared/AppLayout";

const guideRoute = "/__mockup/preview/advent-calendar-flow/CalendarGuide";

const activityTypes = {
  language: {
    label: "Language practice",
    detailLabel: "Which language should the calendar practice?",
    detailValue: "Italian",
    outputLabel: "TEXT-BASED ACTIVITY",
    outputDescription: "A short language exercise and example phrase for each day.",
    previewEyebrow: "TODAY’S LANGUAGE PRACTICE",
    imageOnly: false,
    samples: {
      gentle: { label: "Gentle start", title: "Say your first Italian phrase", text: "Practice a short greeting, then say it once aloud and once in a message.", time: "5 minutes" },
      curious: { label: "A little stretch", title: "Order a coffee", text: "Build a small café conversation from a greeting, an order, and a thank-you.", time: "10 minutes" },
      focused: { label: "More focused", title: "Keep a conversation going", text: "Use a question and a follow-up to turn a one-line exchange into a short conversation.", time: "15 minutes" },
    },
  },
  programming: {
    label: "Programming exercises",
    detailLabel: "Which programming language should the activities use?",
    detailValue: "Python",
    outputLabel: "TEXT-BASED ACTIVITY",
    outputDescription: "A coding task with clear instructions for each day.",
    previewEyebrow: "TODAY’S CODING EXERCISE",
    imageOnly: false,
    samples: {
      gentle: { label: "Gentle start", title: "Make your first output", text: "Write a one-line program that prints a greeting. Run it, then change the greeting and run it again.", time: "5 minutes" },
      curious: { label: "A little stretch", title: "Turn a pattern into a loop", text: "Repeat a short sequence of instructions with a loop. Change the number of repeats and notice what changes.", time: "10 minutes" },
      focused: { label: "More focused", title: "Add a small decision", text: "Ask for a name, then use a condition to show a different greeting for two different answers.", time: "15 minutes" },
    },
  },
  reading: {
    label: "Guided reading",
    detailLabel: "What topic or source should guide the reading?",
    detailValue: "A short article about the northern lights",
    outputLabel: "TEXT + SOURCE",
    outputDescription: "A short reading invitation with a source or article to explore.",
    previewEyebrow: "TODAY’S READING",
    imageOnly: false,
    samples: {
      gentle: { label: "Gentle start", title: "Find one surprising detail", text: "Read the opening of a short article about the northern lights. Save one detail you did not know.", time: "5 minutes" },
      curious: { label: "A little stretch", title: "Follow one open question", text: "Choose a question from the article and follow its source or reference for one more step.", time: "10 minutes" },
      focused: { label: "More focused", title: "Connect two ideas", text: "Compare two details from your reading and write one sentence about how they fit together.", time: "15 minutes" },
    },
  },
  coloring: {
    label: "Coloring pages",
    detailLabel: "What would you like each page to show?",
    detailValue: "Winter woodland animals",
    outputLabel: "IMAGE-ONLY ENTRY",
    outputDescription: "Each day is an illustration; a short title is optional.",
    previewEyebrow: "OPTIONAL PAGE TITLE",
    imageOnly: true,
    samples: {
      gentle: { label: "Gentle start", title: "A tiny winter fox", text: "Image-only coloring page. A title is optional.", time: "" },
      curious: { label: "A little stretch", title: "Woodland friends", text: "Image-only coloring page. A title is optional.", time: "" },
      focused: { label: "More focused", title: "A snowy forest scene", text: "Image-only coloring page. A title is optional.", time: "" },
    },
  },
} as const;

type ActivityKind = keyof typeof activityTypes;
type SampleKind = keyof typeof activityTypes.programming.samples;

const themeOptions = [
  { name: "Pine & paper", note: "Included", kind: "pine" },
  { name: "Cranberry quilt", note: "Included", kind: "quilt" },
  { name: "Midwinter sky", note: "Included", kind: "sky" },
];

function ThemeSwatch({ kind }: { kind: string }) {
  return (
    <div className={`generator-theme generator-theme--${kind}`} aria-hidden="true">
      <div className="generator-theme__frame">
        <span className="generator-theme__star" />
        <span className="generator-theme__title">A little<br />each day</span>
        <span className="generator-theme__window">01</span>
        <span className="generator-theme__sprig" />
      </div>
    </div>
  );
}

export function Generator() {
  const [activityType, setActivityType] = useState<ActivityKind>("programming");
  const [activityDetail, setActivityDetail] = useState<string>(activityTypes.programming.detailValue);
  const [sample, setSample] = useState<SampleKind>("gentle");
  const activeActivity = activityTypes[activityType];
  const selectedSamples = activeActivity.samples;
  const activeSample = selectedSamples[sample];

  return (
    <AppLayout active="generator">
      <div className="generator-page">
        <div className="generator-intro">
          <div>
            <p className="advent-flow__eyebrow">A small ritual, made for you</p>
            <h1 className="advent-flow__display">Make room for a little learning.</h1>
            <p className="advent-flow__body generator-intro__copy">
              Start with one thing you’ve been meaning to learn. We’ll shape it into 24 gentle invitations, one day at a time.
            </p>
          </div>
          <div className="generator-step" aria-label="Step 1 of 2">
            <span className="generator-step__number">01</span>
            <span><strong>Set your intention</strong><small>Then preview your calendar</small></span>
            <span className="generator-step__line" />
            <span className="generator-step__next">02</span>
          </div>
        </div>

        <div className="generator-layout">
          <section className="generator-form-panel" aria-labelledby="goal-heading">
            <div className="generator-section-heading">
              <span className="generator-kicker">First, the good part</span>
              <span className="generator-section-count">01 / 03</span>
            </div>
            <label className="generator-label" id="goal-heading" htmlFor="learning-goal">What would you like to learn?</label>
            <p className="generator-help">A skill, a subject, or simply something you’re curious about.</p>
            <textarea
              id="learning-goal"
              className="generator-textarea"
              defaultValue="Build confidence writing small Python programs"
              rows={3}
              aria-describedby="goal-note"
            />
            <div className="generator-input-foot" id="goal-note">
              <span>Specific is lovely, but not required.</span><span>0 / 240</span>
            </div>

            <div className="generator-divider" />

            <div className="generator-section-heading">
              <span className="generator-kicker">Choose an activity type</span>
              <span className="generator-section-count">02 / 03</span>
            </div>
            <label className="generator-label" htmlFor="activity-type">What kind of thing are you making?</label>
            <div className="generator-select-wrap">
              <select
                className="generator-select"
                id="activity-type"
                value={activityType}
                onChange={(event) => {
                  const nextType = event.target.value as ActivityKind;
                  setActivityType(nextType);
                  setActivityDetail(activityTypes[nextType].detailValue);
                  setSample("gentle");
                }}
              >
                <option value="language">Language practice</option>
                <option value="programming">Programming exercises</option>
                <option value="reading">Guided reading</option>
                <option value="coloring">Coloring pages</option>
              </select>
              <ChevronDown size={17} aria-hidden="true" />
            </div>
            <p className="generator-help generator-help--tight">
              This choice changes the follow-up details, the activity format, and the Day 1 preview.
            </p>

            <label className="generator-detail-label" htmlFor="activity-detail">{activeActivity.detailLabel}</label>
            <input
              id="activity-detail"
              className="generator-detail-input"
              value={activityDetail}
              onChange={(event) => setActivityDetail(event.target.value)}
            />
            <div className="generator-output-note">
              <span className="generator-output-note__label">{activeActivity.outputLabel}</span>
              <span>{activeActivity.outputDescription}</span>
            </div>

            <label className="generator-check">
              <input type="checkbox" />
              <span className="generator-check__box"><Check size={13} /></span>
              <span className="generator-check__copy"><strong>Make each day more difficult</strong><small>Begin with simpler activities and increase the challenge over time.</small></span>
            </label>

            <div className="generator-divider" />

            <div className="generator-section-heading">
              <span className="generator-kicker">Set the scene</span>
              <span className="generator-section-count">03 / 03</span>
            </div>
            <div className="generator-theme-title-row">
              <div>
                <label className="generator-label">Choose a whole-calendar theme</label>
                <p className="generator-help generator-help--tight">A little wrapping paper for all 24 days.</p>
              </div>
              <span className="generator-free-badge">FREE</span>
            </div>
            <div className="generator-theme-grid" role="group" aria-label="Free calendar themes">
              {themeOptions.map((theme, index) => (
                <button className={`generator-theme-option ${index === 0 ? "is-selected" : ""}`} type="button" key={theme.name} aria-pressed={index === 0}>
                  <ThemeSwatch kind={theme.kind} />
                  <span className="generator-theme-option__name">{theme.name}</span>
                  <span className="generator-theme-option__note">{theme.note}</span>
                  {index === 0 && <span className="generator-theme-option__check"><Check size={12} /></span>}
                </button>
              ))}
            </div>
            <div className="generator-paid-note">
              <span className="generator-paid-note__icon"><Crown size={15} /></span>
              <p><strong>Make it entirely your own</strong><br />Paid themes let you choose colors, paper, and door details piece by piece.</p>
              <span className="generator-paid-note__tag">PLUS</span>
            </div>
          </section>

          <aside className="generator-preview-column">
            <div className="generator-day-card">
              <div className="generator-day-card__top">
                <span className="generator-kicker">A peek behind door one</span>
                <span className="generator-day-pill">DAY 01 <span>of 24</span></span>
              </div>
              <div className="generator-paper-preview">
                <div className="generator-paper-preview__topline"><span>YOUR DAY ONE</span><span>01 / 24</span></div>
                <div className={`generator-paper-preview__art ${activeActivity.imageOnly ? "generator-paper-preview__art--coloring" : ""}`} aria-hidden="true">
                  {activeActivity.imageOnly ? (
                    <svg className="generator-coloring-illustration" viewBox="0 0 360 150" fill="none">
                      <path d="M180 132V67M180 95C157 88 146 72 144 54C166 57 180 69 180 95ZM180 106C202 97 216 80 217 60C196 64 182 79 180 106Z" />
                      <path d="M179 67C165 54 164 38 172 25C185 35 190 49 179 67ZM181 83C197 70 202 53 196 38C182 48 176 63 181 83Z" />
                      <path d="M90 132C97 116 111 107 128 107C127 123 116 133 90 132ZM270 132C263 116 249 107 232 107C233 123 244 133 270 132Z" />
                      <circle cx="180" cy="35" r="14" />
                      <path d="M160 132H200M76 132H284" />
                    </svg>
                  ) : (
                    <>
                      <span className="generator-art__sun" />
                      <span className="generator-art__hill generator-art__hill--back" />
                      <span className="generator-art__hill generator-art__hill--front" />
                      <span className="generator-art__tree generator-art__tree--one" />
                      <span className="generator-art__tree generator-art__tree--two" />
                      <span className="generator-art__star" />
                    </>
                  )}
                </div>
                <div className="generator-paper-preview__content">
                  <span className="generator-paper-preview__eyebrow">{activeActivity.previewEyebrow}</span>
                  <h2>{activeSample.title}</h2>
                  {!activeActivity.imageOnly && <p>{activeSample.text}</p>}
                  {activeActivity.imageOnly ? (
                    <span className="generator-image-note">Image-only page · title optional</span>
                  ) : (
                    <span className="generator-time"><Clock3 size={13} /> About {activeSample.time}</span>
                  )}
                </div>
                <div className="generator-paper-preview__footer"><span>ONE THING AT A TIME</span><span>01 — 24</span></div>
              </div>
              <div className="generator-preview-caption"><span className="generator-caption-dot" /> Preview of your first day <span>·</span> Sample only</div>
            </div>

            <div className="generator-example-card">
              <div className="generator-example-head">
                <div>
                  <span className="generator-kicker">Same goal, different feel</span>
                  <h3>See how your choices shape a day.</h3>
                </div>
                <WandSparkles size={19} strokeWidth={1.6} />
              </div>
              <div className="generator-sample-tabs" role="tablist" aria-label="Example activity progression">
                {(Object.keys(selectedSamples) as Array<SampleKind>).map((key) => (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sample === key}
                    className={sample === key ? "is-active" : ""}
                    onClick={() => setSample(key)}
                    key={key}
                  >
                    {selectedSamples[key].label}
                  </button>
                ))}
              </div>
              <div className="generator-sample-explanation">
                <Leaf size={15} />
                <p><strong>{sample === "gentle" ? "A softer first step." : sample === "curious" ? "A playful prompt to explore." : "A longer practice to settle into."}</strong> Your activity mix and difficulty setting guide the format, pace, and time commitment—never a rigid lesson plan.</p>
              </div>
            </div>
          </aside>
        </div>

        <section className="generator-rules">
          <div className="generator-rules__intro">
            <span className="generator-rules__seal"><Sparkles size={17} /></span>
            <div><span className="generator-kicker">The promise of Day by Day</span><h2>Small enough to keep.</h2></div>
          </div>
            <div className="generator-rule"><span className="generator-rule__num">01</span><p><strong>Free: one calendar every 25 days.</strong><br />Paid accounts can create more without waiting.</p></div>
            <div className="generator-rule"><span className="generator-rule__num">02</span><p><strong>No NSFW or dangerous content.</strong><br />Keep activities safe and appropriate.</p></div>
            <div className="generator-rule"><span className="generator-rule__num">03</span><p><strong>One shared version.</strong><br />Everyone sees the same published calendar.</p></div>
        </section>

        <div className="generator-bottom">
          <div className="generator-bottom__note"><LockKeyhole size={14} /> Your answers stay yours in this preview.</div>
          <a className="advent-flow__button generator-cta" href={guideRoute}>Make my 24-day calendar <ArrowRight size={16} /></a>
        </div>
        <p className="generator-disclaimer">This is a visual preview. Your calendar won’t be generated or saved.</p>
      </div>

      <style>{`
        .generator-page { --g-ink: #193b32; --g-muted: #718075; --g-line: #e7dece; }
        .generator-intro { display:flex; align-items:flex-end; justify-content:space-between; gap:30px; margin-bottom:35px; }
        .generator-intro__copy { max-width:610px; margin:14px 0 0; }
        .generator-step { display:flex; align-items:center; gap:11px; min-width:290px; padding:12px 15px; border:1px solid var(--g-line); border-radius:10px; background:rgba(255,253,248,.58); }
        .generator-step__number,.generator-step__next { display:grid; place-items:center; width:31px; height:31px; border-radius:50%; font-family:Georgia,serif; font-size:12px; }
        .generator-step__number { color:#fffdf8; background:var(--af-evergreen); }
        .generator-step__next { color:#929b8b; border:1px solid #ded8c9; }
        .generator-step strong,.generator-step small { display:block; }
        .generator-step strong { font-size:11px; color:var(--af-ink); }
        .generator-step small { margin-top:3px; color:var(--g-muted); font-size:10px; }
        .generator-step__line { flex:1; height:1px; background:#d9d1c2; }
        .generator-layout { display:grid; grid-template-columns:minmax(0,1.03fr) minmax(350px,.87fr); align-items:start; gap:26px; }
        .generator-form-panel,.generator-day-card,.generator-example-card { border:1px solid var(--g-line); border-radius:13px; background:var(--af-card); box-shadow:0 12px 34px rgba(36,54,42,.045); }
        .generator-form-panel { padding:25px 27px 22px; }
        .generator-section-heading { display:flex; justify-content:space-between; align-items:center; margin-bottom:11px; }
        .generator-kicker { color:#a24b4d; font-size:9px; font-weight:800; letter-spacing:.14em; text-transform:uppercase; }
        .generator-section-count { color:#a6a394; font-family:Georgia,serif; font-size:11px; }
        .generator-label { display:block; color:var(--af-evergreen-deep); font-family:Georgia,serif; font-size:20px; letter-spacing:-.03em; }
        .generator-help { margin:5px 0 12px; color:var(--g-muted); font-size:11px; line-height:1.5; }
        .generator-help--tight { margin:7px 0 0; }
        .generator-textarea,.generator-select { width:100%; border:1px solid #e2d9c8; border-radius:8px; outline:none; background:#fcfaf4; color:var(--af-ink); }
        .generator-textarea { resize:vertical; min-height:89px; padding:13px 14px; font-family:Georgia,serif!important; font-size:16px!important; line-height:1.5; }
        .generator-textarea:focus,.generator-select:focus { border-color:#94a78e; box-shadow:0 0 0 3px rgba(40,92,73,.08); }
        .generator-input-foot { display:flex; justify-content:space-between; padding:7px 2px 0; color:#9a9d8f; font-size:9px; }
        .generator-divider { height:1px; margin:19px 0; background:#eee8dc; }
        .generator-select-wrap { position:relative; margin-top:10px; }
        .generator-select { appearance:none; height:43px; padding:0 40px 0 13px; font-size:11px!important; }
        .generator-select-wrap > svg { position:absolute; top:13px; right:13px; color:#7a897c; pointer-events:none; }
         .generator-detail-label { display:block; margin-top:14px; color:#526b57; font-size:10px; font-weight:750; }
         .generator-detail-input { width:100%; height:40px; margin-top:7px; padding:0 13px; border:1px solid #e2d9c8; border-radius:8px; outline:none; background:#fcfaf4; color:var(--af-ink); font-size:11px; }
         .generator-detail-input:focus { border-color:#94a78e; box-shadow:0 0 0 3px rgba(40,92,73,.08); }
         .generator-output-note { display:flex; align-items:center; gap:9px; margin-top:9px; color:#7c8274; font-size:9px; line-height:1.45; }
         .generator-output-note__label { flex:none; padding:4px 6px; border:1px solid #e4dece; border-radius:4px; background:#f5f1e7; color:#6f775f; font-size:7px; font-weight:800; letter-spacing:.08em; }
        .generator-check { display:flex; align-items:flex-start; gap:11px; margin-top:17px; cursor:pointer; }
        .generator-check input { position:absolute; opacity:0; pointer-events:none; }
        .generator-check__box { display:grid; place-items:center; flex:none; width:19px; height:19px; border:1px solid #c8d1be; border-radius:5px; background:#fffdf8; color:transparent; transition:background .16s,color .16s; }
        .generator-check input:checked + .generator-check__box { background:#edf1e8; color:var(--af-evergreen); }
        .generator-check input:focus-visible + .generator-check__box { outline:3px solid rgba(40,92,73,.2); outline-offset:2px; }
        .generator-check__copy strong,.generator-check__copy small { display:block; }
        .generator-check__copy strong { color:var(--af-ink); font-size:11px; }
        .generator-check__copy small { margin-top:4px; color:var(--g-muted); font-size:10px; }
        .generator-theme-title-row { display:flex; align-items:center; justify-content:space-between; }
        .generator-free-badge { padding:5px 8px; border:1px solid #d1ddc8; border-radius:4px; background:#eef3e9; color:#496b4b; font-size:8px; font-weight:800; letter-spacing:.11em; }
        .generator-theme-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:9px; margin-top:13px; }
        .generator-theme-option { position:relative; min-width:0; padding:6px 6px 9px; border:1px solid #e6dfd2; border-radius:8px; background:#fffefa; text-align:left; cursor:pointer; transition:border-color .16s,transform .16s; }
        .generator-theme-option:hover { transform:translateY(-2px); border-color:#9cac8f; }
        .generator-theme-option.is-selected { border-color:#6d8c69; box-shadow:0 0 0 1px #6d8c69; }
        .generator-theme-option__name { display:block; overflow:hidden; margin:8px 1px 0; color:var(--af-ink); font-size:9px; font-weight:750; text-overflow:ellipsis; white-space:nowrap; }
        .generator-theme-option__note { display:block; margin:3px 1px 0; color:#989989; font-size:8px; }
        .generator-theme-option__check { position:absolute; top:10px; right:10px; display:grid; place-items:center; width:18px; height:18px; border-radius:50%; background:#fffdf7; color:var(--af-evergreen); }
        .generator-theme { height:82px; overflow:hidden; display:grid; place-items:center; border-radius:5px; }
        .generator-theme--pine { background:#285747; }
        .generator-theme--quilt { background:#b65351; }
        .generator-theme--sky { background:#617a85; }
        .generator-theme__frame { position:relative; width:76%; height:67px; display:flex; align-items:center; justify-content:center; overflow:hidden; border:1px solid rgba(255,248,224,.56); color:#f8edcf; text-align:center; }
        .generator-theme__title { position:relative; z-index:1; font-family:Georgia,serif; font-size:11px; line-height:1.05; }
        .generator-theme__star { position:absolute; top:8px; left:10px; width:7px; height:7px; border:1px solid rgba(255,248,224,.78); border-radius:50%; opacity:.8; }
        .generator-theme__window { position:absolute; right:5px; bottom:5px; padding:3px 5px; background:#e7b767; color:#4b4b35; font-family:Georgia,serif; font-size:8px; }
        .generator-theme__sprig { position:absolute; bottom:-8px; left:11px; width:22px; height:28px; border-left:1px solid rgba(255,248,224,.5); transform:rotate(31deg); }
        .generator-theme__sprig:before,.generator-theme__sprig:after { position:absolute; width:8px; height:4px; border:1px solid rgba(255,248,224,.6); border-radius:100% 0; content:""; }
        .generator-theme__sprig:before { top:6px; left:-8px; transform:rotate(-35deg); }
        .generator-theme__sprig:after { top:13px; left:1px; transform:rotate(25deg); }
        .generator-theme--quilt .generator-theme__frame { border-style:dashed; }
        .generator-theme--sky .generator-theme__frame { border-radius:30px 30px 3px 3px; }
        .generator-paid-note { display:flex; align-items:center; gap:10px; margin-top:13px; padding:10px 11px; border:1px solid #ecdfc5; border-radius:8px; background:#fbf6eb; }
        .generator-paid-note__icon { display:grid; place-items:center; flex:none; width:26px; height:26px; border-radius:50%; background:#f0e3c8; color:#a57736; }
        .generator-paid-note p { flex:1; margin:0; color:#827d68; font-size:9px; line-height:1.55; }
        .generator-paid-note p strong { color:#625b43; font-size:10px; }
        .generator-paid-note__tag { color:#9d7636; font-size:8px; font-weight:800; letter-spacing:.1em; }
        .generator-preview-column { display:grid; gap:15px; }
        .generator-day-card { padding:18px; }
        .generator-day-card__top { display:flex; justify-content:space-between; align-items:center; margin-bottom:13px; }
        .generator-day-pill { padding:5px 8px; border-radius:4px; background:#edf1e7; color:#456246; font-size:8px; font-weight:800; letter-spacing:.06em; }
        .generator-day-pill span { color:#879580; font-weight:600; }
        .generator-paper-preview { overflow:hidden; border:1px solid #e8ddc8; border-radius:7px; background:#fbf7eb; box-shadow:0 5px 12px rgba(65,54,38,.06); }
        .generator-paper-preview__topline,.generator-paper-preview__footer { display:flex; justify-content:space-between; padding:10px 14px; color:#8b886f; font-size:7px; font-weight:750; letter-spacing:.14em; }
        .generator-paper-preview__topline { border-bottom:1px solid rgba(165,148,111,.18); }
        .generator-paper-preview__art { position:relative; height:118px; overflow:hidden; background:#e7e9d6; }
        .generator-art__sun { position:absolute; top:19px; right:27%; width:35px; height:35px; border-radius:50%; background:#d1a45d; }
        .generator-art__hill { position:absolute; right:-7%; bottom:-39px; width:112%; height:93px; border-radius:50% 50% 0 0; }
        .generator-art__hill--back { bottom:-48px; left:-16%; background:#91a28a; transform:rotate(-8deg); }
        .generator-art__hill--front { bottom:-63px; left:23%; background:#486d56; transform:rotate(8deg); }
        .generator-art__tree { position:absolute; z-index:1; bottom:26px; width:0; height:0; border-right:11px solid transparent; border-bottom:31px solid #345844; border-left:11px solid transparent; }
        .generator-art__tree:after { position:absolute; top:24px; left:-2px; width:4px; height:12px; background:#75593e; content:""; }
        .generator-art__tree--one { left:21%; transform:scale(.8); }
        .generator-art__tree--two { right:19%; bottom:17px; transform:scale(1.1); }
        .generator-art__star { position:absolute; z-index:2; top:20px; left:29%; width:5px; height:5px; border-radius:50%; background:#fff4d6; box-shadow:0 0 0 3px rgba(255,244,214,.22); }
         .generator-paper-preview__art--coloring { display:grid; place-items:center; background:#f3efdf; }
         .generator-coloring-illustration { width:100%; height:100%; max-width:280px; stroke:#4d6651; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }
        .generator-paper-preview__content { padding:15px 18px 12px; }
        .generator-paper-preview__eyebrow { color:#a34e4b; font-size:7px; font-weight:800; letter-spacing:.16em; }
        .generator-paper-preview__content h2 { margin:6px 0 5px; color:#254337; font-family:Georgia,serif; font-size:22px; font-weight:500; letter-spacing:-.03em; }
        .generator-paper-preview__content p { min-height:38px; margin:0; color:#69756a; font-family:Georgia,serif; font-size:10px; line-height:1.55; }
         .generator-image-note { display:inline-flex; margin-top:8px; color:#77806e; font-size:9px; }
        .generator-time { display:inline-flex; align-items:center; gap:5px; margin-top:10px; color:#7a806f; font-size:8px; }
        .generator-paper-preview__footer { border-top:1px solid rgba(165,148,111,.2); }
        .generator-preview-caption { display:flex; align-items:center; justify-content:center; gap:7px; margin-top:11px; color:#929484; font-size:9px; }
        .generator-caption-dot { width:6px; height:6px; border-radius:50%; background:#b4c09f; }
        .generator-example-card { padding:17px 18px 15px; }
        .generator-example-head { display:flex; justify-content:space-between; align-items:flex-start; color:#9a854e; }
        .generator-example-head h3 { margin:5px 0 0; color:#254337; font-family:Georgia,serif; font-size:17px; font-weight:500; letter-spacing:-.025em; }
        .generator-sample-tabs { display:flex; gap:5px; margin-top:13px; padding:4px; border-radius:7px; background:#f4f0e7; }
        .generator-sample-tabs button { flex:1; min-height:29px; padding:4px 5px; border:0; border-radius:5px; background:transparent; color:#858879; font-size:8px; cursor:pointer; }
        .generator-sample-tabs button.is-active { background:#fffdf8; color:#305443; box-shadow:0 1px 4px rgba(47,60,42,.09); font-weight:750; }
        .generator-sample-explanation { display:flex; align-items:flex-start; gap:8px; margin-top:12px; color:#8b9a7a; }
        .generator-sample-explanation svg { flex:none; margin-top:1px; }
        .generator-sample-explanation p { margin:0; color:#7c8274; font-size:9px; line-height:1.55; }
        .generator-sample-explanation p strong { color:#536a50; }
        .generator-rules { display:grid; grid-template-columns:1.15fr repeat(3,1fr); gap:16px; align-items:center; margin-top:22px; padding:17px 20px; border:1px solid #e4ddce; border-radius:11px; background:rgba(242,237,225,.64); }
        .generator-rules__intro { display:flex; align-items:center; gap:10px; }
        .generator-rules__seal { display:grid; place-items:center; flex:none; width:33px; height:33px; border:1px solid #d9c9a8; border-radius:50%; color:#a27b3d; }
        .generator-rules__intro h2 { margin:3px 0 0; color:#274536; font-family:Georgia,serif; font-size:17px; font-weight:500; }
        .generator-rule { display:flex; gap:9px; align-items:flex-start; padding-left:15px; border-left:1px solid #ded7c8; }
        .generator-rule__num { color:#b15c54; font-family:Georgia,serif; font-size:13px; }
        .generator-rule p { margin:0; color:#848778; font-size:9px; line-height:1.5; }
        .generator-rule p strong { color:#425747; font-size:10px; }
        .generator-bottom { display:flex; justify-content:space-between; align-items:center; gap:20px; margin-top:22px; }
        .generator-bottom__note { display:flex; align-items:center; gap:7px; color:#8c9183; font-size:10px; }
        .generator-bottom__note svg { color:#819176; }
        .generator-cta { text-decoration:none!important; }
        .generator-disclaimer { margin:9px 0 0; color:#a0a092; font-size:9px; text-align:right; }
        @media (max-width:900px) {
          .generator-intro { align-items:flex-start; flex-direction:column; }
          .generator-step { width:min(100%,420px); }
          .generator-layout { grid-template-columns:1fr; }
          .generator-preview-column { grid-template-columns:1fr 1fr; align-items:start; }
          .generator-rules { grid-template-columns:1fr 1fr; }
          .generator-rules__intro { grid-column:1/-1; }
        }
        @media (max-width:580px) {
          .generator-intro { gap:19px; margin-bottom:24px; }
          .generator-intro .advent-flow__display { font-size:38px; }
          .generator-step { min-width:0; }
          .generator-form-panel { padding:19px 16px; }
          .generator-preview-column { grid-template-columns:1fr; }
          .generator-theme { height:76px; }
          .generator-rules { grid-template-columns:1fr; padding:17px; }
          .generator-rules__intro { grid-column:auto; }
          .generator-rule { padding:9px 0 0; border-top:1px solid #ded7c8; border-left:0; }
          .generator-bottom { align-items:stretch; flex-direction:column; }
          .generator-cta { width:100%; }
          .generator-disclaimer { text-align:left; }
        }
      `}</style>
    </AppLayout>
  );
}
