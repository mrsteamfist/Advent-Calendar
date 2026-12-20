import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { clearPreviewSession, loadPreviewSession, savePreviewSession } from './previewSession.ts';

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

describe('preview session (this tab only)', () => {
  it('finds the same preview after a refresh, for the same account only', () => {
    const store = memory();
    savePreviewSession({ userId: 'u1', previewId: 'p1' }, store);
    assert.equal(loadPreviewSession('u1', store), 'p1');
    assert.equal(loadPreviewSession('u2', store), null, 'another account never sees it');
    clearPreviewSession(store);
    assert.equal(loadPreviewSession('u1', store), null);
  });

  it('treats missing, blocked or corrupt storage as no preview', () => {
    assert.equal(loadPreviewSession('u1', null), null);
    const throwing = {
      getItem() { throw new Error('blocked'); },
      setItem() { throw new Error('blocked'); },
      removeItem() { throw new Error('blocked'); },
    };
    assert.equal(loadPreviewSession('u1', throwing), null);
    assert.doesNotThrow(() => savePreviewSession({ userId: 'u1', previewId: 'p1' }, throwing));
    assert.doesNotThrow(() => clearPreviewSession(throwing));
    const corrupt = memory();
    corrupt.setItem('advent.preview', '{not json');
    assert.equal(loadPreviewSession('u1', corrupt), null);
  });
});
