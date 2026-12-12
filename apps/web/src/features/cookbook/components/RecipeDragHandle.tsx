import type { JSX, MouseEvent, PointerEvent } from 'react';
import AdminIcon from '../../../components/AdminIcon';
import type { RecipeDragItem } from '../model/recipe-step-order';
import type { useRecipeDrag } from './useRecipeDrag';

interface Properties {
  item: RecipeDragItem;
  label: string;
  drag: ReturnType<typeof useRecipeDrag>;
  disabled: boolean;
  onChoose: (item: RecipeDragItem) => void;
}

export default function RecipeDragHandle(properties: Properties): JSX.Element {
  return (
    <button
      type="button"
      className="recipe-drag-handle button--secondary"
      data-recipe-drag-handle={properties.item.id}
      aria-label={properties.label}
      aria-haspopup="dialog"
      title={properties.label}
      disabled={properties.disabled}
      onPointerDown={(event: PointerEvent<HTMLButtonElement>): void =>
        properties.drag.start(event, properties.item)
      }
      onClick={(event: MouseEvent<HTMLButtonElement>): void => {
        if (properties.drag.acceptsClick(event)) properties.onChoose(properties.item);
      }}
    >
      <AdminIcon name="grip" />
    </button>
  );
}
