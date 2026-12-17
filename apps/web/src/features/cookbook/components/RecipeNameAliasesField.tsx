import { useId, useRef, useState } from 'react';
import type { ChangeEvent, JSX, KeyboardEvent, RefObject } from 'react';
import AdminIcon from '../../../components/AdminIcon';
import type { Translation } from '../../../i18n';
import {
  recipeNameAliasLimit,
  recipeNameAliasesForm,
  resolveRecipeNameAliases,
} from '../model/recipe-name-aliases';
import type { RecipeNameAliasesForm, RecipeNameAliasesResult } from '../model/recipe-name-aliases';
import './recipe-name-aliases.css';

interface Properties {
  text: Translation;
  value: RecipeNameAliasesForm;
  onChange: (value: RecipeNameAliasesForm) => void;
}

export default function RecipeNameAliasesField({ text, value, onChange }: Properties): JSX.Element {
  const hintId: string = useId();
  const issueId: string = useId();
  const input: RefObject<HTMLInputElement | null> = useRef<HTMLInputElement | null>(null);
  const [submitted, setSubmitted] = useState<boolean>(false);
  const labels: Translation['recipeEditor'] = text.recipeEditor;
  const isEditing: boolean = value.editingName !== null;
  const isAtLimit: boolean = value.names.length >= recipeNameAliasLimit && !isEditing;
  const result: RecipeNameAliasesResult = resolveRecipeNameAliases(value);
  const issue: string = submitted && result.issue !== null ? labels[result.issue] : '';

  function commitName(): void {
    if (isAtLimit) return;
    if (result.names === null) {
      setSubmitted(true);
    } else {
      onChange(recipeNameAliasesForm(result.names));
      setSubmitted(false);
    }
    input.current?.focus();
  }

  function cancelEdit(): void {
    onChange(recipeNameAliasesForm(value.names));
    setSubmitted(false);
    input.current?.focus();
  }

  function editName(name: string): void {
    input.current?.focus();
    if (name === value.editingName) return;
    if (result.names === null) {
      setSubmitted(true);
      return;
    }
    onChange({ names: result.names, input: name, editingName: name });
    setSubmitted(false);
  }

  function removeName(name: string): void {
    const names: string[] = value.names.filter((existing: string): boolean => existing !== name);
    onChange(name === value.editingName ? recipeNameAliasesForm(names) : { ...value, names });
    input.current?.focus();
  }

  function handleInputKey(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      commitName();
    } else if (event.key === 'Escape' && isEditing) {
      event.preventDefault();
      cancelEdit();
    }
  }

  const action: string = isEditing ? labels.nameAliasApply : labels.nameAliasAdd;
  return (
    <fieldset className="recipe-name-aliases">
      <legend>{labels.nameAliases}</legend>
      <div className="recipe-name-aliases__intro">
        <p id={hintId} className="hint">
          {isAtLimit ? labels.nameAliasLimitReached : labels.nameAliasesHint}
        </p>
        <span className="recipe-name-aliases__count">
          {labels.nameAliasCount
            .replace('{count}', String(value.names.length))
            .replace('{limit}', String(recipeNameAliasLimit))}
        </span>
      </div>
      {value.names.length > 0 ? (
        <ul className="recipe-name-aliases__list">
          {value.names.map((name: string): JSX.Element => {
            const editLabel: string = labels.nameAliasEdit.replace('{name}', () => name);
            const removeLabel: string = labels.nameAliasRemove.replace('{name}', () => name);
            return (
              <li key={name} data-editing={name === value.editingName}>
                <button
                  type="button"
                  className="recipe-name-aliases__edit"
                  aria-label={editLabel}
                  title={editLabel}
                  onClick={(): void => editName(name)}
                >
                  <span>{name}</span>
                  <AdminIcon name="edit" />
                </button>
                <button
                  type="button"
                  className="recipe-name-aliases__remove"
                  aria-label={removeLabel}
                  title={removeLabel}
                  onClick={(): void => removeName(name)}
                >
                  <AdminIcon name="close" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="recipe-name-aliases__entry">
        <input
          ref={input}
          type="text"
          value={value.input}
          autoComplete="off"
          readOnly={isAtLimit}
          aria-label={isEditing ? labels.nameAliasEditInput : labels.nameAliasNew}
          placeholder={isEditing ? undefined : labels.nameAliasNew}
          aria-describedby={issue ? `${hintId} ${issueId}` : hintId}
          aria-invalid={issue.length > 0}
          onChange={(event: ChangeEvent<HTMLInputElement>): void =>
            onChange({ ...value, input: event.currentTarget.value })
          }
          onKeyDown={handleInputKey}
        />
        <div className="recipe-name-aliases__actions">
          <button
            type="button"
            className="button--secondary"
            disabled={isAtLimit || (!isEditing && value.input.trim().length === 0)}
            onClick={commitName}
          >
            <AdminIcon name={isEditing ? 'save' : 'add'} />
            {action}
          </button>
          {isEditing ? (
            <button type="button" className="button--secondary" onClick={cancelEdit}>
              {text.dialog.cancel}
            </button>
          ) : null}
        </div>
      </div>
      {issue ? (
        <p id={issueId} role="alert" className="recipe-name-aliases__issue">
          {issue}
        </p>
      ) : null}
    </fieldset>
  );
}
