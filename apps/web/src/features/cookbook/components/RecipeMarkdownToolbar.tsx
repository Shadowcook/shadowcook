import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import {
  faBold,
  faHeading,
  faItalic,
  faSubscript,
  faSuperscript,
  faUnderline,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { JSX, MouseEvent } from 'react';
import type { Translation } from '../../../i18n';
import type { MarkdownFormat } from '../model/recipe-markdown-format';
import './recipe-markdown-toolbar.css';

interface Properties {
  text: Translation['markdownFormat'];
  disabled?: boolean;
  onFormat: (format: MarkdownFormat) => void;
}

interface FormatButton {
  format: MarkdownFormat;
  icon: IconDefinition;
  level?: number;
}

const buttons: readonly FormatButton[] = [
  { format: 'bold', icon: faBold },
  { format: 'italic', icon: faItalic },
  { format: 'underline', icon: faUnderline },
  { format: 'subscript', icon: faSubscript },
  { format: 'superscript', icon: faSuperscript },
  { format: 'heading2', icon: faHeading, level: 2 },
  { format: 'heading3', icon: faHeading, level: 3 },
];

export default function RecipeMarkdownToolbar({
  text,
  disabled,
  onFormat,
}: Properties): JSX.Element {
  return (
    <div className="recipe-markdown-toolbar" role="group" aria-label={text.label}>
      {buttons.map(({ format, icon, level }: FormatButton): JSX.Element => (
        <button
          key={format}
          type="button"
          title={text[format]}
          aria-label={text[format]}
          disabled={disabled}
          onMouseDown={(event: MouseEvent<HTMLButtonElement>): void => event.preventDefault()}
          onClick={(): void => onFormat(format)}
        >
          <FontAwesomeIcon icon={icon} aria-hidden="true" />
          {level === undefined ? null : <span aria-hidden="true">{level}</span>}
        </button>
      ))}
    </div>
  );
}
