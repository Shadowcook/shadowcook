import { useEffect, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent } from 'react';
import type { RecipeDragItem, RecipeDropTarget } from '../model/recipe-step-order';

interface PointerDrag {
  item: RecipeDragItem;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
}

interface RecipeDrag {
  sourceId: string | undefined;
  target: RecipeDropTarget | null;
  start: (event: PointerEvent<HTMLButtonElement>, item: RecipeDragItem) => void;
  move: (event: PointerEvent<HTMLElement>) => void;
  end: (event: PointerEvent<HTMLElement>) => void;
  cancel: (event: PointerEvent<HTMLElement>) => void;
  acceptsClick: (event: MouseEvent<HTMLButtonElement>) => boolean;
}

export function useRecipeDrag(
  enabled: boolean,
  onDrop: (item: RecipeDragItem, target: RecipeDropTarget) => void,
): RecipeDrag {
  const [sourceId, setSourceId] = useState<string>();
  const [target, setTarget] = useState<RecipeDropTarget | null>(null);
  const pointer = useRef<PointerDrag | null>(null);
  const frame = useRef<number>(0);
  const suppressClick = useRef<boolean>(false);

  function reset(): void {
    window.cancelAnimationFrame(frame.current);
    pointer.current = null;
    setSourceId(undefined);
    setTarget(null);
  }

  useEffect((): (() => void) => {
    function cancelOnEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape' && pointer.current !== null) reset();
    }
    window.addEventListener('keydown', cancelOnEscape);
    window.addEventListener('blur', reset);
    return (): void => {
      window.removeEventListener('keydown', cancelOnEscape);
      window.removeEventListener('blur', reset);
      window.cancelAnimationFrame(frame.current);
    };
  }, []);

  useEffect((): void => {
    if (!enabled) reset();
  }, [enabled]);

  function updateTarget(drag: PointerDrag): void {
    const next: RecipeDropTarget | null = targetAt(drag);
    setTarget((current: RecipeDropTarget | null): RecipeDropTarget | null =>
      current?.kind === next?.kind &&
      current?.stepId === next?.stepId &&
      current?.after === next?.after &&
      (current?.kind !== 'ingredient' ||
        (next?.kind === 'ingredient' && current.ingredientId === next.ingredientId))
        ? current
        : next,
    );
  }

  function scrollAtEdge(): void {
    const drag: PointerDrag | null = pointer.current;
    if (!drag?.active) return;

    const edge: number = 64;
    const bar: Element | null = document.querySelector('.recipe-editor-action-bar--pinned');
    const top: number = bar?.getBoundingClientRect().bottom ?? 0;
    const bottom: number = window.innerHeight;
    if (drag.y >= 0 && drag.y < bottom && drag.x >= 0 && drag.x < window.innerWidth) {
      const upward: number = Math.max(0, Math.min(1, (top + edge - drag.y) / edge));
      const downward: number = Math.max(0, (drag.y - (bottom - edge)) / edge);
      if (upward || downward) {
        window.scrollBy({ top: (downward - upward) * 18, behavior: 'instant' });
        updateTarget(drag);
      }
    }
    frame.current = window.requestAnimationFrame(scrollAtEdge);
  }

  return {
    sourceId,
    target,
    start(event: PointerEvent<HTMLButtonElement>, item: RecipeDragItem): void {
      if (!enabled || !event.isPrimary || event.button !== 0 || pointer.current !== null) return;
      suppressClick.current = false;
      event.currentTarget.setPointerCapture(event.pointerId);
      pointer.current = {
        item,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        active: false,
      };
    },
    move(event: PointerEvent<HTMLElement>): void {
      const drag: PointerDrag | null = pointer.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      drag.x = event.clientX;
      drag.y = event.clientY;
      if (!drag.active) {
        if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 6) return;
        drag.active = true;
        suppressClick.current = true;
        setSourceId(drag.item.id);
        frame.current = window.requestAnimationFrame(scrollAtEdge);
      }
      updateTarget(drag);
    },
    end(event: PointerEvent<HTMLElement>): void {
      const drag: PointerDrag | null = pointer.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      drag.x = event.clientX;
      drag.y = event.clientY;
      const destination: RecipeDropTarget | null = enabled && drag.active ? targetAt(drag) : null;
      reset();
      if (destination) onDrop(drag.item, destination);
    },
    cancel(event: PointerEvent<HTMLElement>): void {
      if (pointer.current?.pointerId === event.pointerId) reset();
    },
    acceptsClick(event: MouseEvent<HTMLButtonElement>): boolean {
      return event.detail === 0 || !suppressClick.current;
    },
  };
}

function targetAt(drag: PointerDrag): RecipeDropTarget | null {
  const hit: Element | null = document.elementFromPoint(drag.x, drag.y);
  const step: HTMLElement | null | undefined = hit?.closest<HTMLElement>('[data-recipe-step]');
  const stepId: string | undefined = step?.dataset.recipeStep;
  if (!step || !stepId) return null;

  if (drag.item.kind === 'step') {
    if (stepId === drag.item.id) return null;
    return { kind: 'step', stepId, after: isBelowMiddle(step, drag.y) };
  }

  const row: HTMLElement | null | undefined = hit?.closest<HTMLElement>('[data-recipe-ingredient]');
  const ingredientId: string | undefined = row?.dataset.recipeIngredient;
  if (ingredientId === drag.item.id) return null;
  if (!row || !ingredientId) return { kind: 'ingredient', stepId, after: true };
  return { kind: 'ingredient', stepId, ingredientId, after: isBelowMiddle(row, drag.y) };
}

function isBelowMiddle(element: HTMLElement, y: number): boolean {
  const bounds: DOMRect = element.getBoundingClientRect();
  return y >= bounds.top + bounds.height / 2;
}
