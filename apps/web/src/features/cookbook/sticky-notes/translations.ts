import type { StickyNoteColor } from './model';

export interface StickyNoteTranslation {
  title: string;
  add: string;
  edit: string;
  remove: string;
  confirmRemove: string;
  body: string;
  color: string;
  save: string;
  retry: string;
  loadFailed: string;
  saveFailed: string;
  removeFailed: string;
  invalid: string;
  unavailable: string;
  sessionRequired: string;
  colors: Record<StickyNoteColor, string>;
}

export const stickyNoteEnglish: StickyNoteTranslation = {
  title: 'Private sticky note',
  add: 'Add private sticky note',
  edit: 'Edit sticky note',
  remove: 'Delete sticky note',
  confirmRemove: 'Delete your private sticky note?',
  body: 'Note (Markdown)',
  color: 'Note color',
  save: 'Save sticky note',
  retry: 'Retry loading sticky notes',
  loadFailed: 'Your sticky notes could not be loaded.',
  saveFailed: 'Your sticky note could not be saved.',
  removeFailed: 'Your sticky note could not be deleted.',
  invalid: 'Enter a note of 1 to 4,000 characters and choose a color.',
  unavailable: 'This step or recipe is no longer available. Reload the page to continue.',
  sessionRequired: 'Sign in with an active session to manage your sticky notes.',
  colors: {
    yellow: 'Yellow',
    orange: 'Orange',
    red: 'Red',
    pink: 'Pink',
    purple: 'Purple',
    blue: 'Blue',
    teal: 'Teal',
    green: 'Green',
  },
};

export const stickyNoteGerman: StickyNoteTranslation = {
  title: 'Private Sticky Note',
  add: 'Private Sticky Note hinzufügen',
  edit: 'Sticky Note bearbeiten',
  remove: 'Sticky Note löschen',
  confirmRemove: 'Deine private Sticky Note löschen?',
  body: 'Notiz (Markdown)',
  color: 'Notizfarbe',
  save: 'Sticky Note speichern',
  retry: 'Sticky Notes erneut laden',
  loadFailed: 'Deine Sticky Notes konnten nicht geladen werden.',
  saveFailed: 'Deine Sticky Note konnte nicht gespeichert werden.',
  removeFailed: 'Deine Sticky Note konnte nicht gelöscht werden.',
  invalid: 'Gib eine Notiz mit 1 bis 4.000 Zeichen ein und wähle eine Farbe.',
  unavailable:
    'Dieser Schritt oder dieses Rezept ist nicht mehr verfügbar. Lade die Seite neu, um fortzufahren.',
  sessionRequired: 'Melde dich an, um deine Sticky Notes zu verwalten.',
  colors: {
    yellow: 'Gelb',
    orange: 'Orange',
    red: 'Rot',
    pink: 'Rosa',
    purple: 'Violett',
    blue: 'Blau',
    teal: 'Türkis',
    green: 'Grün',
  },
};
