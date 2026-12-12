import assert from 'node:assert/strict';
import test from 'node:test';
import { reorderRecipeSteps } from '../../src/features/cookbook/model/recipe-step-order.ts';

interface Ingredient {
  id: string;
  amount: string;
  note: string;
  isOptional: boolean;
}

interface Step {
  id: string;
  instruction: string;
  ingredients: Ingredient[];
}

const salt: Ingredient = { id: 'salt', amount: '2', note: 'Fine', isOptional: true };
const pepper: Ingredient = { id: 'pepper', amount: '1', note: '', isOptional: false };
const butter: Ingredient = { id: 'butter', amount: '5', note: '', isOptional: false };
const steps: Step[] = [
  { id: 'mix', instruction: 'Mix', ingredients: [salt, pepper, butter] },
  { id: 'cook', instruction: 'Cook', ingredients: [] },
  { id: 'serve', instruction: 'Serve', ingredients: [] },
];

test('a step moves to an insertion position with its instruction and ingredient list', (): void => {
  const next: Step[] = reorderRecipeSteps(
    steps,
    { kind: 'step', id: 'mix' },
    { kind: 'step', stepId: 'serve', after: true },
  );
  assert.deepEqual(next, [steps[1], steps[2], steps[0]]);
  assert.equal(next[2], steps[0]);
});

test('moving an ingredient into an empty step preserves its fields and removes it from the source', (): void => {
  const next: Step[] = reorderRecipeSteps(
    steps,
    { kind: 'ingredient', id: salt.id, stepId: 'mix' },
    { kind: 'ingredient', stepId: 'cook', after: true },
  );
  assert.deepEqual(next[0]?.ingredients, [pepper, butter]);
  assert.deepEqual(next[1]?.ingredients, [salt]);
  assert.equal(next[1]?.ingredients[0], salt);
  assert.equal(next[2], steps[2]);
  assert.deepEqual(steps[0]?.ingredients, [salt, pepper, butter]);

  const restored: Step[] = reorderRecipeSteps(
    next,
    { kind: 'ingredient', id: salt.id, stepId: 'cook' },
    { kind: 'ingredient', stepId: 'mix', ingredientId: butter.id, after: false },
  );
  assert.deepEqual(restored[0]?.ingredients, [pepper, salt, butter]);
});

test('ingredient reorder accounts for the removed source and leaves no-op drops unchanged', (): void => {
  const next: Step[] = reorderRecipeSteps(
    steps,
    { kind: 'ingredient', id: salt.id, stepId: 'mix' },
    { kind: 'ingredient', stepId: 'mix', ingredientId: butter.id, after: true },
  );
  assert.deepEqual(next[0]?.ingredients, [pepper, butter, salt]);

  assert.equal(
    reorderRecipeSteps(
      steps,
      { kind: 'ingredient', id: salt.id, stepId: 'mix' },
      { kind: 'ingredient', stepId: 'mix', ingredientId: pepper.id, after: false },
    ),
    steps,
  );
  assert.equal(
    reorderRecipeSteps(
      steps,
      { kind: 'ingredient', id: salt.id, stepId: 'mix' },
      { kind: 'ingredient', stepId: 'cook', ingredientId: 'missing', after: false },
    ),
    steps,
  );
});
