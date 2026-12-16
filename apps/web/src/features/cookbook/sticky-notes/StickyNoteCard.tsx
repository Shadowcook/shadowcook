import { faNoteSticky, faPen, faTrashCan } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, JSX, ReactNode, RefObject, SubmitEvent } from 'react';
import MessageDialog from '../../../components/MessageDialog';
import type { Translation } from '../../../i18n';
import { ApiRequestError, request } from '../../../lib/api/client';
import {
  stickyNoteColors,
  stickyNoteHeaders,
  type StickyNote,
  type StickyNoteColor,
} from './model';
import RecipeMarkdown from '../components/RecipeMarkdown';
import './sticky-notes.css';

interface Properties {
  path: string;
  shareToken?: string;
  initialNote?: StickyNote;
  text: Translation;
  children: ReactNode;
}

const maxLength: number = 4000;

export default function StickyNoteCard({
  path,
  shareToken,
  initialNote,
  text,
  children,
}: Properties): JSX.Element {
  const labels: Translation['stickyNote'] = text.stickyNote;
  const formId: string = useId();
  const [note, setNote] = useState<StickyNote | undefined>(initialNote);
  const [editing, setEditing] = useState<boolean>(false);
  const [confirming, setConfirming] = useState<boolean>(false);
  const [body, setBody] = useState<string>('');
  const [color, setColor] = useState<StickyNoteColor>('yellow');
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const editorButtonRef: RefObject<HTMLButtonElement | null> = useRef<HTMLButtonElement>(null);
  const restoreFocus: RefObject<boolean> = useRef<boolean>(false);
  const hasNote: boolean = note !== undefined;

  useEffect((): void => {
    if (!editing && restoreFocus.current) {
      restoreFocus.current = false;
      editorButtonRef.current?.focus();
    }
  }, [editing, hasNote]);

  function startEditing(): void {
    setBody(note?.body ?? '');
    setColor(note?.color ?? 'yellow');
    setError('');
    restoreFocus.current = true;
    setEditing(true);
  }

  function failure(cause: unknown, fallback: string): string {
    if (cause instanceof ApiRequestError) {
      if (cause.status === 422) return labels.invalid;
      if (cause.status === 404) return labels.unavailable;
      if (cause.status === 401 || cause.status === 403) return labels.sessionRequired;
    }
    return fallback;
  }

  async function save(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    if (body.trim().length === 0 || body.length > maxLength) {
      setError(labels.invalid);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const headers: Headers = stickyNoteHeaders(shareToken);
      headers.set('Content-Type', 'application/json');
      const saved: StickyNote = await request<StickyNote>(path, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ body, color }),
      });
      setNote(saved);
      setEditing(false);
    } catch (cause: unknown) {
      setError(failure(cause, labels.saveFailed));
    } finally {
      setBusy(false);
    }
  }

  async function remove(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await request<void>(path, {
        method: 'DELETE',
        headers: stickyNoteHeaders(shareToken),
      });
      restoreFocus.current = true;
      setNote(undefined);
    } catch (cause: unknown) {
      setError(failure(cause, labels.removeFailed));
    } finally {
      setConfirming(false);
      setBusy(false);
    }
  }

  const editor: JSX.Element = (
    <form
      className="sticky-note"
      data-color={color}
      onSubmit={save}
      aria-label={labels.title}
      aria-busy={busy}
    >
      <label htmlFor={formId}>{labels.body}</label>
      <textarea
        id={formId}
        rows={4}
        autoFocus
        maxLength={maxLength}
        value={body}
        disabled={busy}
        onChange={(event: ChangeEvent<HTMLTextAreaElement>): void =>
          setBody(event.currentTarget.value)
        }
      />
      <fieldset className="sticky-note__colors" disabled={busy}>
        <legend>{labels.color}</legend>
        {stickyNoteColors.map((option: StickyNoteColor): JSX.Element => (
          <label key={option} data-color={option}>
            <input
              type="radio"
              name={formId + '-color'}
              value={option}
              checked={color === option}
              onChange={(): void => setColor(option)}
            />
            {labels.colors[option]}
          </label>
        ))}
      </fieldset>
      {error.length > 0 ? <p role="alert">{error}</p> : null}
      <div className="sticky-note__actions">
        <button type="submit" disabled={busy}>
          {labels.save}
        </button>
        <button
          type="button"
          className="button--secondary"
          disabled={busy}
          onClick={(): void => {
            setError('');
            setEditing(false);
          }}
        >
          {text.dialog.cancel}
        </button>
      </div>
    </form>
  );

  return (
    <>
      <section>
        {children}
        {editing ? (
          editor
        ) : note !== undefined ? (
          <aside
            className="sticky-note sticky-note--display"
            data-color={note.color}
            aria-label={labels.title}
          >
            <RecipeMarkdown source={note.body} />
            <div className="sticky-note__controls">
              <button
                type="button"
                ref={editorButtonRef}
                className="content-actions__toggle sticky-note-icon"
                aria-label={labels.edit}
                title={labels.edit}
                onClick={startEditing}
              >
                <FontAwesomeIcon icon={faPen} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="content-actions__toggle sticky-note-icon"
                aria-label={labels.remove}
                title={labels.remove}
                onClick={(): void => {
                  setError('');
                  setConfirming(true);
                }}
              >
                <FontAwesomeIcon icon={faTrashCan} aria-hidden="true" />
              </button>
            </div>
          </aside>
        ) : null}
        {error.length > 0 && !editing && !confirming ? <p role="alert">{error}</p> : null}
      </section>
      {!hasNote && !editing ? (
        <button
          type="button"
          ref={editorButtonRef}
          className="content-actions__toggle sticky-note-icon sticky-note-toggle"
          aria-label={labels.add}
          title={labels.add}
          onClick={startEditing}
        >
          <FontAwesomeIcon icon={faNoteSticky} aria-hidden="true" />
        </button>
      ) : null}
      {confirming ? (
        <MessageDialog
          kind="confirmation"
          text={text.dialog}
          title={labels.remove}
          message={labels.confirmRemove}
          confirmLabel={labels.remove}
          busy={busy}
          onClose={(): void => setConfirming(false)}
          onConfirm={(): void => {
            void remove();
          }}
        />
      ) : null}
    </>
  );
}
