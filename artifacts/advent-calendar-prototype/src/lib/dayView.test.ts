import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calendarProgress, dayView, needsEveryPicture, type DayInput, type DayType } from './dayView.ts';

const base = { title: 'A small step', body: 'Two sentences about today.', imageKey: null };

/** A complete day for each of the seven types, as the API returns it. */
const days: Record<DayType, DayInput> = {
  art: { ...base, type: 'art', artMode: 'coloring', content: { artPrompt: 'A fox in snow', styleNote: 'Soft pencil' } },
  build: { ...base, type: 'build', content: { referenceDescription: 'A wooden star ornament', dimensionsHint: '8 cm' } },
  prompt: { ...base, type: 'prompt', content: { reflectionCue: 'Notice one small kindness' } },
  recipe: { ...base, type: 'recipe', content: { prepTime: '15 min', ingredients: ['oats', 'milk'], steps: ['Heat', 'Stir'] } },
  quiz: { ...base, type: 'quiz', content: { question: 'Which bird stays?', options: ['Robin', 'Swallow'], answer: 'Robin', explanation: 'Robins stay all winter.' } },
  challenge: { ...base, type: 'challenge', content: { steps: ['Draw three lines'], completionCue: 'You made a shape' } },
  mini_lesson: { ...base, type: 'mini_lesson', content: { example: 'Turn a plant toward light', takeaway: 'Plants lean to light' } },
};

const labels = (input: DayInput) => dayView(input).sections.map((s) => s.label);

describe('dayView: each type shows its own content', () => {
  it('recipe: time, ingredients, then numbered steps', () => {
    const view = dayView(days.recipe);
    assert.equal(view.layout, 'standard');
    assert.deepEqual(view.sections, [
      { kind: 'pill', label: 'Time', text: '15 min' },
      { kind: 'list', label: 'Ingredients', items: ['oats', 'milk'], ordered: false },
      { kind: 'list', label: 'Steps', items: ['Heat', 'Stir'], ordered: true },
    ]);
    assert.equal(view.image, 'none', 'a text-only recipe is valid');
  });

  it('quiz: question and options, with the answer behind a reveal', () => {
    const view = dayView(days.quiz);
    assert.deepEqual(labels(days.quiz), ['Question', 'Options', 'Answer']);
    assert.deepEqual(view.sections[2], {
      kind: 'reveal', label: 'Answer', answer: 'Robin', explanation: 'Robins stay all winter.',
    });
  });

  it('challenge: numbered steps and a completion cue', () => {
    assert.deepEqual(dayView(days.challenge).sections, [
      { kind: 'list', label: 'Steps', items: ['Draw three lines'], ordered: true },
      { kind: 'text', label: 'Done when', text: 'You made a shape' },
    ]);
  });

  it('mini-lesson: an example and a takeaway', () => {
    assert.deepEqual(labels(days.mini_lesson), ['Example', 'Key takeaway']);
  });

  it('prompt: a few words in the prompt layout', () => {
    const view = dayView(days.prompt);
    assert.equal(view.layout, 'prompt');
    assert.equal(view.showBody, true);
    assert.deepEqual(labels(days.prompt), ['Something to sit with']);
  });

  it('art: image-first, with the picture and an optional title', () => {
    const view = dayView({ ...days.art, imageKey: 'img-1' });
    assert.equal(view.layout, 'image-first');
    assert.equal(view.image, 'shown');
    assert.equal(view.imageNote, null);
    assert.equal(view.imageAlt, 'A fox in snow');
    assert.equal(view.showBody, false, 'the picture leads');
    assert.deepEqual(labels(days.art), ['Coloring page', 'Style']);
    assert.equal(dayView({ ...days.art, title: null, imageKey: 'img-1' }).showTitle, false);
    assert.deepEqual(labels({ ...days.art, artMode: 'image' }), ['Art direction', 'Style']);
  });

  it('build: image-only, with the description as the picture’s alt text', () => {
    const view = dayView({ ...days.build, imageKey: 'img-1' });
    assert.equal(view.layout, 'image-only');
    assert.equal(view.image, 'shown');
    assert.equal(view.showBody, false);
    assert.deepEqual(view.sections.map((s) => s.label), ['Size']);
    assert.equal(view.imageAlt, 'A wooden star ornament');
  });
});

describe('dayView: Art/Build days whose picture is still missing', () => {
  for (const type of ['art', 'build'] as const) {
    it(`${type} says its picture is missing instead of passing as text-only`, () => {
      const view = dayView(days[type]);
      assert.equal(view.image, 'missing');
      assert.match(view.imageNote ?? '', /isn’t ready yet/);
      assert.equal(view.showBody, true, 'the text stands in, labeled as such');
      assert.ok(view.sections.length > 0);
    });
  }

  it('other types never report a missing picture', () => {
    for (const type of ['prompt', 'recipe', 'quiz', 'challenge', 'mini_lesson'] as const) {
      assert.equal(dayView(days[type]).image, 'none', type);
      assert.equal(dayView({ ...days[type], imageKey: 'k' }).image, 'shown', type);
    }
  });
});

describe('dayView: robustness', () => {
  it('skips blank fields and empty lists', () => {
    const view = dayView({ ...days.recipe, content: { prepTime: '  ', ingredients: [' ', ''], steps: ['Stir'] } });
    assert.deepEqual(view.sections, [{ kind: 'list', label: 'Steps', items: ['Stir'], ordered: true }]);
  });

  it('handles missing content', () => {
    assert.deepEqual(dayView({ ...days.challenge, content: null }).sections, []);
    assert.deepEqual(dayView({ ...days.quiz, content: undefined }).sections, []);
  });

  it('ignores fields from other types', () => {
    assert.deepEqual(labels({ ...days.challenge, content: { ingredients: ['x'], steps: ['Go'] } }), ['Steps']);
  });
});

describe('calendarProgress', () => {
  const days = (count: number, written: number, pictured: number) =>
    Array.from({ length: count }, (_, i) => ({
      dayNumber: i + 1,
      written: i < written,
      imageKey: i < pictured ? `img-${i + 1}` : null,
    }));

  it('counts pictures for Art and Build only', () => {
    for (const type of ['art', 'build'] as const) assert.equal(needsEveryPicture(type), true);
    for (const type of ['prompt', 'recipe', 'quiz', 'challenge', 'mini_lesson'] as const) {
      assert.equal(needsEveryPicture(type), false);
    }
  });

  it('is ready for a text-first type once every day is written, picture or not', () => {
    const p = calendarProgress('recipe', 12, days(12, 12, 1));
    assert.deepEqual(p, { written: 12, daysLeft: 0, pictures: 0, picturesLeft: 0, workLeft: 0, workTotal: 12, ready: true });
  });

  it('waits for every picture on a 12-day Art calendar, final day included', () => {
    const p = calendarProgress('art', 12, days(12, 12, 11));
    assert.equal(p.ready, false);
    assert.equal(p.picturesLeft, 1);
    assert.equal(p.workLeft, 1);
    assert.equal(calendarProgress('art', 12, days(12, 12, 12)).ready, true);
  });

  it('tracks text and pictures together on a 24-day Build calendar', () => {
    const p = calendarProgress('build', 24, days(24, 10, 4));
    assert.equal(p.written, 10);
    assert.equal(p.daysLeft, 14);
    assert.equal(p.pictures, 4);
    assert.equal(p.picturesLeft, 6, 'written days without a picture');
    assert.equal(p.workTotal, 48);
    assert.equal(p.workLeft, 14 + 20);
  });

  it('ignores rows past the calendar length', () => {
    const p = calendarProgress('art', 12, days(24, 24, 24));
    assert.equal(p.written, 12);
    assert.equal(p.ready, true);
  });
});
