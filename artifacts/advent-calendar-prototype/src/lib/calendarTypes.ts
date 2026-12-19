/**
 * User-facing names for the calendar types. The stored type and API enum
 * never change (e.g. `prompt`); only what people see does.
 */

export type CalendarTypeId = 'art' | 'build' | 'prompt' | 'recipe' | 'quiz' | 'challenge' | 'mini_lesson';

const LABELS: Record<CalendarTypeId, string> = {
  art: 'Art',
  build: 'Build',
  // Shown as "Inspire"; stored and sent to the API as `prompt`.
  prompt: 'Inspire',
  recipe: 'Recipe',
  quiz: 'Quiz',
  challenge: 'Challenge',
  mini_lesson: 'Mini-lesson',
};

export const INSPIRE_DESCRIPTION = 'A short thought or question to reflect on each day.';

export function calendarTypeLabel(type: CalendarTypeId): string {
  return LABELS[type] ?? type;
}
