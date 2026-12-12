import { formatIngredientAmount } from './ingredient-amount.ts';
import type { Translation } from '../../../i18n';
import { localizedUnitSymbol } from '../../../i18n/unit-localization.ts';
import type { UnitTranslations } from '../../../i18n/unit-localization';
import type { IngredientUsage, RecipeDetail } from './types';

export interface ShoppingListItem {
  key: string;
  ingredient: IngredientUsage;
  amountsByUnit: Map<string, AggregatedAmount>;
}

export interface AggregatedAmount {
  amount: string | null;
  amountMax: string | null;
  amountTexts: Set<string>;
  unitSymbol: string | null;
  unitTranslations: UnitTranslations;
}

export function aggregateShoppingList(recipe: RecipeDetail): ShoppingListItem[] {
  const itemsByKey: Map<string, ShoppingListItem> = new Map();

  for (const step of recipe.steps) {
    for (const ingredient of step.ingredients) {
      if (ingredient.special_kind !== null) continue;
      if (ingredient.ingredient_public_id === null) continue;

      const ingredientKey: string = shoppingListIngredientKey(
        ingredient.ingredient_public_id,
        ingredient.is_optional,
      );
      let item: ShoppingListItem | undefined = itemsByKey.get(ingredientKey);
      if (item === undefined) {
        item = { key: ingredientKey, ingredient, amountsByUnit: new Map() };
        itemsByKey.set(ingredientKey, item);
      }

      const unitKey: string = ingredient.unit_public_id ?? 'without-unit';
      const current: AggregatedAmount | undefined = item.amountsByUnit.get(unitKey);
      const minimum: string | null = combineAmounts(current?.amount ?? null, ingredient.amount);
      const maximum: string | null = combineAmounts(
        current?.amountMax ?? current?.amount ?? null,
        ingredient.amount_max ?? ingredient.amount,
      );
      const amountTexts: Set<string> = current?.amountTexts ?? new Set<string>();
      if (ingredient.amount_text) amountTexts.add(ingredient.amount_text);
      item.amountsByUnit.set(unitKey, {
        amount: minimum,
        amountMax: maximum === minimum ? null : maximum,
        amountTexts,
        unitSymbol: ingredient.unit_symbol,
        unitTranslations: ingredient.unit_translations,
      });
    }
  }

  return Array.from(itemsByKey.values()).sort(
    (left: ShoppingListItem, right: ShoppingListItem): number =>
      left.ingredient.ingredient_name.localeCompare(right.ingredient.ingredient_name),
  );
}

export function formatShoppingListAmount(amount: AggregatedAmount, text: Translation): string {
  const displayAmount: string = formatIngredientAmount(
    amount.amount,
    amount.amountMax,
    null,
    text.locale,
  );
  const unit: string | null =
    amount.unitSymbol === null
      ? null
      : localizedUnitSymbol(text, amount.unitTranslations, amount.unitSymbol);
  const quantities: string[] = [...amount.amountTexts];
  if (displayAmount !== '') quantities.unshift(displayAmount);
  return quantities
    .map((value: string): string => (unit === null ? value : `${value} ${unit}`))
    .join(', ');
}

function shoppingListIngredientKey(ingredientPublicId: string, isOptional: boolean): string {
  const optionality: string = isOptional ? 'optional' : 'required';
  return `${optionality}:catalogue:${ingredientPublicId}`;
}

function combineAmounts(current: string | null, next: string | null): string | null {
  if (current === null) return next;
  if (next === null) return current;

  const [currentWhole, currentFraction = ''] = current.split('.');
  const [nextWhole, nextFraction = ''] = next.split('.');
  const fractionLength: number = Math.max(currentFraction.length, nextFraction.length);
  const currentValue: bigint = BigInt(
    `${currentWhole}${currentFraction.padEnd(fractionLength, '0')}`,
  );
  const nextValue: bigint = BigInt(`${nextWhole}${nextFraction.padEnd(fractionLength, '0')}`);
  const sum: string = (currentValue + nextValue).toString().padStart(fractionLength + 1, '0');

  if (fractionLength === 0) return sum;
  const whole: string = sum.slice(0, -fractionLength);
  const fraction: string = sum.slice(-fractionLength).replace(/0+$/, '');
  return fraction.length === 0 ? whole : `${whole}.${fraction}`;
}
