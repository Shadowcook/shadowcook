import { faEye, faEyeSlash } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useId, useState } from 'react';
import type { ChangeEvent, JSX } from 'react';
import type { Translation } from '../i18n';
import { RegistrationFieldError } from './FeedbackSlot';

interface PasswordFieldProperties {
  text: Translation;
  label: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  autoComplete: string;
  required?: boolean;
  autoFocus?: boolean;
  hint?: string;
  feedback?: { message?: string; variants: readonly string[] };
  describedBy?: string;
}

export default function PasswordField({
  text,
  label,
  value,
  onChange,
  autoComplete,
  required = false,
  autoFocus = false,
  hint,
  feedback,
  describedBy,
}: PasswordFieldProperties): JSX.Element {
  const error: string | undefined = feedback?.message;
  const inputId: string = useId();
  const errorId: string = `${inputId}-error`;
  const [isVisible, setIsVisible] = useState<boolean>(false);
  const visibilityLabel: string = isVisible
    ? text.passwordField.hidePassword
    : text.passwordField.showPassword;
  return (
    <div className="password-field">
      <label htmlFor={inputId}>{label}</label>
      <div className="password-field__control">
        <input
          id={inputId}
          value={value}
          onChange={onChange}
          type={isVisible ? 'text' : 'password'}
          autoComplete={autoComplete}
          required={required}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [error ? errorId : undefined, describedBy].filter(Boolean).join(' ') || undefined
          }
        />
        <button
          className="password-field__toggle"
          type="button"
          aria-label={visibilityLabel}
          aria-pressed={isVisible}
          title={visibilityLabel}
          onClick={(): void => setIsVisible((visible: boolean): boolean => !visible)}
        >
          <FontAwesomeIcon aria-hidden="true" icon={isVisible ? faEyeSlash : faEye} />
        </button>
      </div>
      {hint === undefined ? null : <span className="field-hint">{hint}</span>}
      {feedback ? (
        <RegistrationFieldError id={errorId} message={error} variants={feedback.variants} />
      ) : null}
    </div>
  );
}
