import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  CircleHelp,
  Clock3,
  Gift,
  LockKeyhole,
  Sparkles,
} from "lucide-react";
import { AppLayout } from "./_shared/AppLayout";

type DayState = "complete" | "available" | "locked";

const days: { day: number; state: DayState; title: string }[] = Array.from(
  { length: 24 },
  (_, index) => ({
    day: index + 1,
    state: index < 2 ? "complete" : index === 2 ? "available" : "locked",
    title:
      index === 0
        ? "Pick your learning goal"
        : index === 1
          ? "Make it delightfully small"
          : "A note about your next day",
  }),
);

const lessons: Record<number, { title: string; body: string; prompt: string }> = {
  1: {
    title: "Choose one thing to learn",
    body: "A good calendar begins with a goal that feels clear and personal. Think of something you have been curious about, then name it in a few words.",
    prompt: "What would you love to know a little more about?",
  },
  2: {
    title: "Make it delightfully small",
    body: "Twenty-four days works best when each day feels easy to begin. A tiny lesson, a short practice, or one useful idea is plenty.",
    prompt: "Keep each day light enough to fit into real life.",
  },
  3: {
    title: "Start with one small promise",
    body: "Your calendar turns a learning goal into a gentle daily ritual. Each day offers one little step, so you can build momentum without making a big plan.",
    prompt: "Today: write down one thing you hope to learn this season.",
  },
};

function DayTile({
  day,
  state,
  active,
  title,
  onClick,
}: {
  day: number;
  state: DayState;
  active: boolean;
  title: string;
  onClick: () => void;
}) {
  const completed = state === "complete";
  const available = state === "available";
  const tileClass = completed
    ? "border-[#c9d7c9] bg-[#e6eee2] text-[#285c49] hover:border-[#8da78e]"
    : available
      ? "border-[#c18a42] bg-[#fff7e6] text-[#8b5a25] shadow-[0_5px_14px_rgba(111,73,29,0.09)] hover:-translate-y-0.5"
      : "border-[#e5ded1] bg-[#f4f0e7] text-[#a19b8d]";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={state === "locked"}
      aria-label={`Day ${day}${completed ? ", completed" : available ? ", available" : ", locked"}`}
      aria-pressed={active}
      title={state === "locked" ? "This day will open later" : title}
      className={`relative flex aspect-[1.05] min-h-[76px] flex-col justify-between overflow-hidden rounded-[13px] border p-2.5 text-left transition duration-200 sm:min-h-[92px] sm:p-3 ${tileClass} ${
        active ? "ring-2 ring-[#c18a42] ring-offset-2 ring-offset-[#fbf8f0]" : ""
      } ${state === "locked" ? "cursor-not-allowed" : "cursor-pointer"}`}
    >
      <span className="flex w-full items-start justify-between">
        <span className={`font-serif text-[22px] leading-none sm:text-[26px] ${completed ? "text-[#285c49]" : ""}`}>
          {String(day).padStart(2, "0")}
        </span>
        {completed ? (
          <span className="grid h-[19px] w-[19px] place-items-center rounded-full bg-[#285c49] text-[#fffdf8]">
            <Check size={12} strokeWidth={3} />
          </span>
        ) : available ? (
          <Sparkles size={15} strokeWidth={1.7} className="mt-0.5 text-[#bb7b31]" />
        ) : (
          <LockKeyhole size={13} strokeWidth={1.8} className="mt-0.5" />
        )}
      </span>
      <span className="flex items-end justify-between gap-1">
        <span className={`text-[9px] font-bold uppercase tracking-[0.11em] sm:text-[10px] ${completed ? "text-[#64816b]" : ""}`}>
          {completed ? "Opened" : available ? "Open today" : "Soon"}
        </span>
        {day === 12 && !completed && !available ? (
          <span className="h-2 w-2 rounded-full bg-[#c67368]" />
        ) : null}
      </span>
      {active && available ? (
        <span className="absolute -right-5 -top-5 h-12 w-12 rounded-full border border-[#d9b46f]/70" />
      ) : null}
    </button>
  );
}

export function CalendarGuide() {
  const [selectedDay, setSelectedDay] = useState(3);
  const lesson = lessons[selectedDay] ?? lessons[3];

  return (
    <AppLayout active="guide">
      <div className="mx-auto max-w-[1120px]">
        <a
          href="/__mockup/preview/advent-calendar-flow/Dashboard"
          className="mb-7 inline-flex items-center gap-2 text-[12px] font-bold text-[#6f7d71] transition hover:text-[#285c49]"
        >
          <ArrowLeft size={15} />
          Back to my calendars
        </a>

        <section className="grid items-start gap-9 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-12">
          <div>
            <div className="mb-3 flex items-center gap-2">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-[#f4e7d5] text-[#a76a32]">
                <Gift size={14} />
              </span>
              <p className="advent-flow__eyebrow">A little guide to getting started</p>
            </div>
            <h1 className="advent-flow__display max-w-[720px]">The Advent Calendar Creator</h1>
            <p className="advent-flow__body mt-4 max-w-[620px]">
              Twenty-four gentle steps to turn a learning goal into a ritual you’ll look forward to.
              Open a day to see how My Advent Calendar works.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] font-semibold text-[#758174]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#78977a]" />
                Opened
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full border border-[#c18a42] bg-[#fff7e6]" />
                Available today
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#e5ded1]" />
                Opens soon
              </span>
            </div>

            <div className="relative mt-5 overflow-hidden rounded-[22px] border border-[#e6dece] bg-[#fffdf8] p-4 shadow-[0_18px_50px_rgba(36,54,42,0.08)] sm:p-7">
              <div className="pointer-events-none absolute -right-12 -top-14 h-40 w-40 rounded-full border border-[#e9dfc9]" />
              <div className="pointer-events-none absolute -right-6 -top-8 h-28 w-28 rounded-full border border-[#eee5d4]" />
              <div className="relative mb-5 flex items-center justify-between gap-3 border-b border-[#eee8dc] pb-4">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#ad4750]">Your December ritual</p>
                  <p className="mt-1 font-serif text-[19px] tracking-tight text-[#173d31]">A little learning, every day</p>
                </div>
                <div className="hidden items-center gap-2 rounded-full border border-[#e8dfce] bg-[#faf7ef] px-3 py-2 text-[10px] font-bold text-[#6f7d71] sm:flex">
                  <Clock3 size={13} />
                  3 of 24 days
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-6 sm:gap-3">
                {days.map((day) => (
                  <DayTile
                    key={day.day}
                    day={day.day}
                    state={day.state}
                    title={day.title}
                    active={selectedDay === day.day}
                    onClick={() => setSelectedDay(day.day)}
                  />
                ))}
              </div>

              <div className="mt-5 flex items-center justify-between border-t border-[#eee8dc] pt-4">
                <span className="text-[11px] font-medium text-[#879083]">A small step counts.</span>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#285c49]">
                  <Check size={14} />
                  {selectedDay < 3 ? "Day complete" : "Ready when you are"}
                </span>
              </div>
            </div>

            <div className="mt-5 flex items-start gap-3 rounded-xl border border-[#eadfcd] bg-[#f5efe3] px-4 py-3.5">
              <CircleHelp size={16} className="mt-0.5 shrink-0 text-[#a76a32]" />
              <p className="text-[12px] leading-5 text-[#6f7165]">
                <span className="font-bold text-[#42594a]">A note on the little locks:</span>{" "}
                they keep each step a surprise. For this preview, days 1 and 2 are already open,
                day 3 is ready, and the rest are waiting their turn.
              </p>
            </div>
          </div>

          <aside className="lg:sticky lg:top-7">
            <div className="overflow-hidden rounded-[20px] border border-[#e6dece] bg-[#fffdf8] shadow-[0_18px_50px_rgba(36,54,42,0.08)]">
              <div className="relative overflow-hidden bg-[#285c49] px-6 pb-6 pt-5 text-[#fffdf8]">
                <div className="pointer-events-none absolute -right-7 -top-10 h-32 w-32 rounded-full border border-white/15" />
                <div className="pointer-events-none absolute right-5 top-4 h-20 w-20 rounded-full border border-white/10" />
                <div className="relative flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#dfc796]">
                    <BookOpen size={13} />
                    Day {String(selectedDay).padStart(2, "0")}
                  </span>
                  <span className="rounded-full border border-white/20 px-2.5 py-1 text-[9px] font-bold text-white/75">
                    {selectedDay < 3 ? "COMPLETED" : "2 MIN READ"}
                  </span>
                </div>
                <h2 className="relative mt-7 max-w-[270px] font-serif text-[29px] leading-[1.08] tracking-[-0.035em]">
                  {lesson.title}
                </h2>
                <p className="relative mt-3 text-[12px] leading-5 text-[#e4ebdf]">
                  {lesson.body}
                </p>
                <div className="absolute bottom-[-13px] right-7 h-7 w-7 rotate-45 bg-[#285c49]" />
              </div>

              <div className="px-6 pb-6 pt-5">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-[#ad4750]">
                  A tiny prompt
                </p>
                <p className="mt-2 font-serif text-[18px] leading-snug text-[#173d31]">
                  {lesson.prompt}
                </p>
                <div className="mt-5 flex items-center gap-2 border-t border-[#eee8dc] pt-4 text-[11px] text-[#788174]">
                  <span className="grid h-7 w-7 place-items-center rounded-full bg-[#f1eadc] text-[#9a6836]">
                    <Sparkles size={13} />
                  </span>
                  One small step is enough.
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDay(selectedDay === 3 ? 1 : 3)}
                  className="advent-flow__button mt-5 w-full"
                >
                  {selectedDay === 3 ? "See a finished day" : "Back to today"}
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>

            <div className="mt-5 rounded-[17px] border border-[#e6dece] bg-[#f5efe3] p-5">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#ad4750]">Your turn</p>
              <p className="mt-2 font-serif text-[20px] leading-tight text-[#173d31]">Make a calendar of your own.</p>
              <p className="advent-flow__body mt-2 text-[12px]">
                Choose a goal, set a pace, and fill the days with little discoveries.
              </p>
              <a
                href="/__mockup/preview/advent-calendar-flow/Generator"
                className="mt-4 inline-flex items-center gap-2 text-[12px] font-extrabold text-[#285c49] hover:text-[#173d31]"
              >
                Create a calendar
                <ArrowRight size={15} />
              </a>
            </div>
          </aside>
        </section>
      </div>
    </AppLayout>
  );
}
