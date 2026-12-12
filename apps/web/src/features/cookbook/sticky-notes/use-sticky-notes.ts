import { useEffect, useState } from 'react';
import { ApiRequestError, request } from '../../../lib/api/client';
import { subscribeToSessionChanges } from '../../../lib/browser/session-events';
import {
  stickyNoteHeaders,
  stickyNotePath,
  type StepStickyNote,
  type StickyNote,
  type StickyNoteSource,
} from './model';

interface StickyNotesResponse {
  notes: StepStickyNote[];
  descriptionNote?: StickyNote;
}

type LoadedNotes =
  | { status: 'hidden' | 'failed' }
  | { status: 'ready'; notes: ReadonlyMap<string, StickyNote>; descriptionNote?: StickyNote };

interface StickyNotesState {
  state: LoadedNotes | { status: 'pending' };
  reload: () => void;
}

interface NotesResult {
  scope: string;
  state: LoadedNotes;
}

export function useStickyNotes(
  { recipeId, shareToken }: StickyNoteSource,
  scope: string,
): StickyNotesState {
  const [result, setResult] = useState<NotesResult | null>(null);
  const [attempt, setAttempt] = useState<number>(0);

  function reload(): void {
    setResult(null);
    setAttempt((previous: number): number => previous + 1);
  }

  useEffect((): (() => void) => {
    setResult(null);
    const controller: AbortController = new AbortController();
    const unsubscribe: () => void = subscribeToSessionChanges((): void => {
      controller.abort();
      reload();
    });
    void request<StickyNotesResponse>(stickyNotePath(recipeId), {
      signal: controller.signal,
      headers: stickyNoteHeaders(shareToken),
    }).then(
      ({ notes, descriptionNote }: StickyNotesResponse): void => {
        if (controller.signal.aborted) return;
        setResult({
          scope,
          state: {
            status: 'ready',
            notes: new Map(
              notes.map((note: StepStickyNote): [string, StickyNote] => [note.stepId, note]),
            ),
            descriptionNote,
          },
        });
      },
      (error: unknown): void => {
        if (controller.signal.aborted) return;
        const hidden: boolean =
          error instanceof ApiRequestError && (error.status === 401 || error.status === 403);
        setResult({ scope, state: { status: hidden ? 'hidden' : 'failed' } });
      },
    );
    return (): void => {
      controller.abort();
      unsubscribe();
    };
  }, [recipeId, shareToken, scope, attempt]);

  return { state: result?.scope === scope ? result.state : { status: 'pending' }, reload };
}
