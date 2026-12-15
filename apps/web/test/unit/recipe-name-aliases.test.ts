import assert from 'node:assert/strict';
import test from 'node:test';
import {
  recipeNameAliasLimit,
  recipeNameAliasesForm,
  resolveRecipeNameAliases,
} from '../../src/features/cookbook/model/recipe-name-aliases.ts';
import type { RecipeNameAliasesForm } from '../../src/features/cookbook/model/recipe-name-aliases.ts';

test('saving includes a pending alternate name and trims its surrounding whitespace', (): void => {
  const form: RecipeNameAliasesForm = recipeNameAliasesForm(['Reibekuchen']);
  assert.deepEqual(resolveRecipeNameAliases({ ...form, input: '  Franzkuchen ' }), {
    names: ['Reibekuchen', 'Franzkuchen'],
    issue: null,
  });
  assert.deepEqual(resolveRecipeNameAliases(form), { names: ['Reibekuchen'], issue: null });
});

test('editing retains the name’s position and blocks empty or duplicate replacements', (): void => {
  const form: RecipeNameAliasesForm = {
    ...recipeNameAliasesForm(['Reibekuchen', 'Franzkuchen', 'Kartoffelpuffer']),
    editingName: 'Franzkuchen',
    input: 'Reiberdatschi',
  };

  assert.deepEqual(resolveRecipeNameAliases(form), {
    names: ['Reibekuchen', 'Reiberdatschi', 'Kartoffelpuffer'],
    issue: null,
  });
  assert.equal(
    resolveRecipeNameAliases({ ...form, input: ' Kartoffelpuffer ' }).issue,
    'nameAliasDuplicate',
  );
  assert.equal(resolveRecipeNameAliases({ ...form, input: '' }).issue, 'nameAliasRequired');
});

test('a full list still permits editing and counts length in Unicode characters', (): void => {
  const names: string[] = Array.from(
    { length: recipeNameAliasLimit },
    (_unused: unknown, index: number): string => `Name ${index}`,
  );
  const form: RecipeNameAliasesForm = { ...recipeNameAliasesForm(names), input: 'Another name' };
  assert.equal(resolveRecipeNameAliases(form).issue, 'nameAliasLimitReached');

  const edit: RecipeNameAliasesForm = { ...form, editingName: 'Name 0', input: '🥔'.repeat(240) };
  assert.equal(resolveRecipeNameAliases(edit).names?.length, recipeNameAliasLimit);
  assert.equal(
    resolveRecipeNameAliases({ ...edit, input: edit.input + 'a' }).issue,
    'nameAliasInvalid',
  );
});
