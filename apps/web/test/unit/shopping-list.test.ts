import assert from 'node:assert/strict';
import test from 'node:test';
import { en } from '../../src/i18n/en.ts';
import { de } from '../../src/i18n/de.ts';
import {
  aggregateShoppingList,
  formatShoppingListAmount,
  type AggregatedAmount,
  type ShoppingListItem,
} from '../../src/features/cookbook/model/shopping-list.ts';
import type { IngredientUsage, RecipeDetail } from '../../src/features/cookbook/model/types.ts';
import { pdfRecipeFixture } from '../fixtures/pdf-recipe.ts';

test('shopping quantities add both bounds exactly and retain authored text', (): void => {
  const recipe: RecipeDetail = pdfRecipeFixture();
  const flour: IngredientUsage = recipe.steps[0]!.ingredients[0]!;
  recipe.steps[0]!.ingredients = [
    { ...flour, amount: '1.500000000000', amount_max: '2.123456789012' },
    { ...flour, amount: '0.500000000001' },
  ];
  recipe.steps[1]!.ingredients = [
    { ...flour, amount: '0.250000000000', amount_max: '0.500000000000' },
    { ...flour, amount: null, amount_text: 'nach Bedarf', unit_public_id: null, unit_symbol: null },
    { ...flour, amount: '1', is_optional: true },
  ];
  const items: ShoppingListItem[] = aggregateShoppingList(recipe);
  const required: ShoppingListItem = items.find(
    (item: ShoppingListItem): boolean => !item.ingredient.is_optional,
  )!;
  const optional: ShoppingListItem = items.find(
    (item: ShoppingListItem): boolean => item.ingredient.is_optional,
  )!;
  const total: AggregatedAmount = required.amountsByUnit.get('grams')!;
  assert.equal(formatShoppingListAmount(total, de), '2,250000000001–3,123456789013 g');
  assert.equal(formatShoppingListAmount(total, en), '2.250000000001–3.123456789013 g');
  assert.equal(
    formatShoppingListAmount(required.amountsByUnit.get('without-unit')!, en),
    'nach Bedarf',
  );
  assert.equal(formatShoppingListAmount(optional.amountsByUnit.get('grams')!, de), '1 g');
});
