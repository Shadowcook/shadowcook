interface Entry {
  id: string;
}

interface OrderedStep extends Entry {
  ingredients: Entry[];
}

export type RecipeDragItem =
  { kind: 'step'; id: string } | { kind: 'ingredient'; id: string; stepId: string };

export type RecipeDropTarget =
  | { kind: 'step'; stepId: string; after: boolean }
  | { kind: 'ingredient'; stepId: string; ingredientId?: string; after: boolean };

export function reorderRecipeSteps<T extends OrderedStep>(
  steps: T[],
  item: RecipeDragItem,
  target: RecipeDropTarget,
): T[] {
  if (item.kind === 'step' && target.kind === 'step') {
    return moveEntry(steps, item.id, target.stepId, target.after);
  }
  if (item.kind !== 'ingredient' || target.kind !== 'ingredient') return steps;

  const sourceStep: T | undefined = steps.find((step: T): boolean => step.id === item.stepId);
  const targetStep: T | undefined = steps.find((step: T): boolean => step.id === target.stepId);
  if (!sourceStep || !targetStep) return steps;

  const ingredient: Entry | undefined = sourceStep.ingredients.find(
    (entry: Entry): boolean => entry.id === item.id,
  );
  if (!ingredient) return steps;

  if (sourceStep === targetStep) {
    const ingredients: Entry[] = moveEntry(
      sourceStep.ingredients,
      item.id,
      target.ingredientId,
      target.after,
    );
    if (ingredients === sourceStep.ingredients) return steps;
    return steps.map((step: T): T => (step === sourceStep ? { ...step, ingredients } : step));
  }

  const position: number = insertionIndex(
    targetStep.ingredients,
    target.ingredientId,
    target.after,
  );
  if (position < 0) return steps;
  return steps.map((step: T): T => {
    if (step === sourceStep) {
      return {
        ...step,
        ingredients: step.ingredients.filter((entry: Entry): boolean => entry !== ingredient),
      };
    }
    if (step === targetStep) {
      const ingredients: Entry[] = [...step.ingredients];
      ingredients.splice(position, 0, ingredient);
      return { ...step, ingredients };
    }
    return step;
  });
}

function insertionIndex(entries: Entry[], anchorId: string | undefined, after: boolean): number {
  if (anchorId === undefined) return entries.length;
  const index: number = entries.findIndex((entry: Entry): boolean => entry.id === anchorId);
  return index < 0 ? -1 : index + Number(after);
}

function moveEntry<T extends Entry>(
  entries: T[],
  id: string,
  anchorId: string | undefined,
  after: boolean,
): T[] {
  const from: number = entries.findIndex((entry: T): boolean => entry.id === id);
  const insertion: number = insertionIndex(entries, anchorId, after);
  const to: number = insertion - Number(from < insertion);
  if (from < 0 || insertion < 0 || from === to) return entries;
  const reordered: T[] = [...entries];
  const [entry] = reordered.splice(from, 1);
  reordered.splice(to, 0, entry!);
  return reordered;
}
