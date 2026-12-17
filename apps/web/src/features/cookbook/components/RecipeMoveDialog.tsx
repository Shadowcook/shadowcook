import { useId, useRef, useState } from 'react';
import type { ChangeEvent, JSX } from 'react';
import Dialog from '../../../components/Dialog';
import type { Translation } from '../../../i18n';
import type { RecipeDropTarget } from '../model/recipe-step-order';

export interface RecipeMoveOption {
  label: string;
  target: RecipeDropTarget;
}

interface Properties {
  text: Translation;
  title: string;
  options: RecipeMoveOption[];
  onClose: () => void;
  onMove: (target: RecipeDropTarget) => void;
}

export default function RecipeMoveDialog(properties: Properties): JSX.Element {
  const id: string = useId();
  const selectRef = useRef<HTMLSelectElement>(null);
  const [selection, setSelection] = useState<string>('');
  const selected: RecipeMoveOption | undefined = properties.options[Number(selection)];

  return (
    <Dialog
      kind="information"
      title={properties.title}
      message={properties.text.recipeEditor.moveDestinationPrompt}
      icon={null}
      initialFocusRef={selectRef}
      onClose={properties.onClose}
      actions={
        <>
          <button type="button" className="button--secondary" onClick={properties.onClose}>
            {properties.text.dialog.cancel}
          </button>
          <button
            type="button"
            disabled={selection === '' || !selected}
            onClick={(): void => {
              if (selection !== '' && selected) properties.onMove(selected.target);
            }}
          >
            {properties.text.recipeEditor.confirmMove}
          </button>
        </>
      }
    >
      <label htmlFor={id}>{properties.text.recipeEditor.moveDestination}</label>
      <select
        id={id}
        ref={selectRef}
        value={selection}
        onChange={(event: ChangeEvent<HTMLSelectElement>): void =>
          setSelection(event.currentTarget.value)
        }
      >
        <option value="" disabled>
          {properties.text.recipeEditor.moveDestinationPlaceholder}
        </option>
        {properties.options.map((option: RecipeMoveOption, index: number): JSX.Element => (
          <option value={index} key={index}>
            {option.label}
          </option>
        ))}
      </select>
    </Dialog>
  );
}
