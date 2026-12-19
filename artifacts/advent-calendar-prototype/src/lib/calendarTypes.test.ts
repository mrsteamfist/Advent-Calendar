import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calendarTypeLabel, INSPIRE_DESCRIPTION } from './calendarTypes.ts';

describe('calendarTypeLabel', () => {
  it('shows an existing Prompt-type calendar as Inspire', () => {
    // A calendar saved before the rename, exactly as the API returns it.
    const existing = { id: 'c1', title: 'Small kindnesses', type: 'prompt' as const };
    assert.equal(calendarTypeLabel(existing.type), 'Inspire');
    assert.equal(existing.type, 'prompt', 'the stored type is untouched');
  });

  it('names every type for people', () => {
    assert.deepEqual(
      (['art', 'build', 'prompt', 'recipe', 'quiz', 'challenge', 'mini_lesson'] as const).map(calendarTypeLabel),
      ['Art', 'Build', 'Inspire', 'Recipe', 'Quiz', 'Challenge', 'Mini-lesson'],
    );
  });

  it('describes Inspire', () => {
    assert.equal(INSPIRE_DESCRIPTION, 'A short thought or question to reflect on each day.');
  });
});
