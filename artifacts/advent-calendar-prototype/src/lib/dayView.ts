/**
 * How a day is laid out for each calendar type, from the "Current prototype
 * calendar types" section of docs/advent-calendar-product-design.md.
 *
 * Pure (no React) so `npm test` can check every type with Node's built-in
 * test runner. Keep to erasable TypeScript: Node strips the types itself.
 */

export type DayType = 'art' | 'build' | 'prompt' | 'recipe' | 'quiz' | 'challenge' | 'mini_lesson';

/**
 * image-first: picture, then optional title and art direction (Art).
 * image-only: the reference picture is the entry; text is a caption (Build).
 * prompt: a few words, shown large over a subtle background (the Inspire
 *   type, stored as `prompt`).
 * standard: title, text and type-specific details (everything else).
 */
export type DayLayout = 'image-first' | 'image-only' | 'prompt' | 'standard';

export type DaySection =
  | { kind: 'pill'; label: string; text: string }
  | { kind: 'text'; label: string; text: string }
  | { kind: 'list'; label: string; items: string[]; ordered: boolean }
  | { kind: 'reveal'; label: string; answer: string | null; explanation: string | null };

/**
 * shown: there is a picture. none: this type doesn't need one.
 * missing: an image-first type without its picture yet (a known gap after
 * Day 1); the page says so instead of passing text off as the entry.
 */
export type DayImage = 'shown' | 'none' | 'missing';

export type DayView = {
  layout: DayLayout;
  image: DayImage;
  /** Explains a missing picture, or null. */
  imageNote: string | null;
  /** Describes the picture for screen readers. */
  imageAlt: string;
  showTitle: boolean;
  showBody: boolean;
  sections: DaySection[];
};

export type DayInput = {
  type: DayType;
  artMode?: 'coloring' | 'image' | null;
  title: string | null;
  body: string | null;
  imageKey: string | null;
  content: Record<string, unknown> | null | undefined;
};

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function list(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).map((item) => item.trim())
    : [];
}

/** Sections in reading order, skipping anything blank. */
function sectionsFor(type: DayType, content: Record<string, unknown>, artMode: DayInput['artMode']): DaySection[] {
  const out: DaySection[] = [];
  const addText = (label: string, value: unknown) => {
    const t = text(value);
    if (t) out.push({ kind: 'text', label, text: t });
  };
  const addList = (label: string, value: unknown, ordered: boolean) => {
    const items = list(value);
    if (items.length) out.push({ kind: 'list', label, items, ordered });
  };
  switch (type) {
    case 'recipe': {
      const time = text(content.prepTime);
      if (time) out.push({ kind: 'pill', label: 'Time', text: time });
      addList('Ingredients', content.ingredients, false);
      addList('Steps', content.steps, true);
      break;
    }
    case 'quiz': {
      addText('Question', content.question);
      addList('Options', content.options, false);
      const answer = text(content.answer);
      const explanation = text(content.explanation);
      if (answer || explanation) out.push({ kind: 'reveal', label: 'Answer', answer, explanation });
      break;
    }
    case 'challenge':
      addList('Steps', content.steps, true);
      addText('Done when', content.completionCue);
      break;
    case 'mini_lesson':
      addText('Example', content.example);
      addText('Key takeaway', content.takeaway);
      break;
    case 'prompt':
      addText('Something to sit with', content.reflectionCue);
      break;
    case 'art':
      addText(artMode === 'coloring' ? 'Coloring page' : 'Art direction', content.artPrompt);
      addText('Style', content.styleNote);
      break;
    case 'build':
      addText('What to build', content.referenceDescription);
      addText('Size', content.dimensionsHint);
      break;
  }
  return out;
}

export function dayView(day: DayInput): DayView {
  const content = day.content ?? {};
  const hasImage = Boolean(day.imageKey);
  const sections = sectionsFor(day.type, content, day.artMode);
  const title = text(day.title);

  if (day.type === 'art') {
    return {
      layout: 'image-first',
      image: hasImage ? 'shown' : 'missing',
      imageNote: hasImage ? null : 'This day’s picture isn’t ready yet. For now, here’s the art direction.',
      imageAlt: text(content.artPrompt) ?? title ?? 'Art for this day',
      // Titles are optional for art; show one when there is one.
      showTitle: Boolean(text(day.title)),
      showBody: !hasImage,
      sections,
    };
  }
  if (day.type === 'build') {
    return {
      layout: 'image-only',
      image: hasImage ? 'shown' : 'missing',
      imageNote: hasImage ? null : 'This day’s reference picture isn’t ready yet. For now, here’s what to build.',
      // The description is hidden when the picture shows, so it lives here.
      imageAlt: text(content.referenceDescription) ?? title ?? 'Build reference for this day',
      showTitle: Boolean(text(day.title)),
      // The picture is the entry; text appears only while it is missing.
      showBody: !hasImage,
      sections: hasImage ? sections.filter((s) => s.label === 'Size') : sections,
    };
  }
  return {
    layout: day.type === 'prompt' ? 'prompt' : 'standard',
    image: hasImage ? 'shown' : 'none',
    imageNote: null,
    imageAlt: title ? `Illustration for ${title}` : 'Illustration for this day',
    showTitle: true,
    showBody: Boolean(text(day.body)),
    sections,
  };
}

/** Art and Build need a picture for every day; other types don't. */
export function needsEveryPicture(type: DayType): boolean {
  return type === 'art' || type === 'build';
}

export type CalendarProgress = {
  /** Days with text. */
  written: number;
  /** Days that still need text. */
  daysLeft: number;
  /** Pictures made, counted only for types that need one per day. */
  pictures: number;
  /** Written days still missing their picture (Art and Build only). */
  picturesLeft: number;
  /** Text plus pictures still to do. */
  workLeft: number;
  /** Total units of work (days, plus pictures for Art and Build). */
  workTotal: number;
  /** Every day written and, for Art/Build, pictured: ready to publish. */
  ready: boolean;
};

/** How far a calendar has come, for progress bars, actions and publishing. */
export function calendarProgress(
  type: DayType,
  dayCount: number,
  days: { dayNumber: number; imageKey: string | null; written: boolean }[],
): CalendarProgress {
  const inRange = days.filter((d) => d.dayNumber >= 1 && d.dayNumber <= dayCount);
  const written = inRange.filter((d) => d.written).length;
  const pictured = needsEveryPicture(type);
  const pictures = pictured ? inRange.filter((d) => d.imageKey).length : 0;
  const picturesLeft = pictured ? inRange.filter((d) => d.written && !d.imageKey).length : 0;
  const daysLeft = dayCount - written;
  const workTotal = pictured ? dayCount * 2 : dayCount;
  const workLeft = daysLeft + (pictured ? dayCount - pictures : 0);
  return { written, daysLeft, pictures, picturesLeft, workLeft, workTotal, ready: workLeft === 0 };
}
