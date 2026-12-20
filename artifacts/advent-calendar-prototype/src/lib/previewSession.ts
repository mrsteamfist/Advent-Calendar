/**
 * The create page's one in-progress Day 1 preview, remembered only in this
 * browser tab (sessionStorage) so a refresh finds it again. It is not a
 * saved draft: it isn't listed anywhere, closing the tab forgets it, and the
 * server lets it expire a day after its last change. Storage can be missing
 * or blocked, so every access is guarded and failure just means "none".
 */

const KEY = 'advent.preview';

export type PreviewSession = { userId: string; previewId: string };

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function storage(): StorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** The preview this tab started for `userId`, if any. */
export function loadPreviewSession(userId: string, store: StorageLike | null = storage()): string | null {
  try {
    const raw = store?.getItem(KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<PreviewSession>;
    return value.userId === userId && typeof value.previewId === 'string' ? value.previewId : null;
  } catch {
    return null;
  }
}

export function savePreviewSession(session: PreviewSession, store: StorageLike | null = storage()): void {
  try {
    store?.setItem(KEY, JSON.stringify(session));
  } catch {
    // Without storage a refresh just starts over; nothing is charged.
  }
}

export function clearPreviewSession(store: StorageLike | null = storage()): void {
  try {
    store?.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}
