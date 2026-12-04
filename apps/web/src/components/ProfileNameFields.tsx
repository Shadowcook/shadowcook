import { useId } from 'react';
import type { ChangeEvent, JSX } from 'react';
import type { Translation } from '../i18n';
import { RegistrationFieldError } from './FeedbackSlot';

export interface ProfileNames {
  firstName: string;
  lastName: string;
  displayName: string;
}

interface ProfileNameFieldsProperties {
  text: Translation;
  value: ProfileNames;
  onChange: (value: ProfileNames) => void;
  errors?: Partial<Record<keyof ProfileNames, string>>;
}

const fields: { name: keyof ProfileNames; autoComplete: string }[] = [
  { name: 'firstName', autoComplete: 'given-name' },
  { name: 'lastName', autoComplete: 'family-name' },
  { name: 'displayName', autoComplete: 'nickname' },
];

export function isValidProfileName(value: string): boolean {
  const length: number = value.trim().length;
  return length >= 1 && length <= 120;
}

export function hasValidProfileNames(value: ProfileNames): boolean {
  return fields.every(({ name }): boolean => isValidProfileName(value[name]));
}

export default function ProfileNameFields({
  text,
  value,
  onChange,
  errors,
}: ProfileNameFieldsProperties): JSX.Element {
  const groupId: string = useId();
  return (
    <>
      {fields.map(({ name, autoComplete }): JSX.Element => {
        const error: string | undefined = errors?.[name];
        const inputId: string = `${groupId}-${name}`;
        const errorId: string = `${inputId}-error`;
        return (
          <div className="profile-name-field" key={name}>
            <label htmlFor={inputId}>
              {text.accountProfile[name]}
              <input
                id={inputId}
                type="text"
                autoComplete={autoComplete}
                required
                maxLength={120}
                value={value[name]}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                onChange={(event: ChangeEvent<HTMLInputElement>): void =>
                  onChange({ ...value, [name]: event.currentTarget.value })
                }
              />
            </label>
            {errors === undefined ? null : (
              <RegistrationFieldError
                id={errorId}
                message={error}
                variants={[text.registration.nameRequired]}
              />
            )}
          </div>
        );
      })}
      {errors === undefined ? (
        <p className="field-hint">{text.accountProfile.nameRequirements}</p>
      ) : null}
    </>
  );
}
