export type StickyNoteColor =
  'yellow' | 'orange' | 'red' | 'pink' | 'purple' | 'blue' | 'teal' | 'green';

export const stickyNoteColors: readonly StickyNoteColor[] = [
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'blue',
  'teal',
  'green',
];

export interface StickyNote {
  body: string;
  color: StickyNoteColor;
}

export interface StepStickyNote extends StickyNote {
  stepId: string;
}

export interface StickyNoteSource {
  recipeId: string;
  shareToken?: string;
}

export function stickyNotePath(recipeId: string, stepId?: string): string {
  const notesPath: string = `/cookbook/recipes/${encodeURIComponent(recipeId)}/sticky-notes`;
  return stepId === undefined ? notesPath : `${notesPath}/${encodeURIComponent(stepId)}`;
}

export function stickyNoteHeaders(shareToken?: string): Headers {
  const headers: Headers = new Headers();
  if (shareToken !== undefined) headers.set('X-Recipe-Share-Token', shareToken);
  return headers;
}
