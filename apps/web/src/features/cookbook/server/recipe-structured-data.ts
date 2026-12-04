import type { Translation } from '../../../i18n';
import { ingredientAmountText } from '../model/recipe-presentation.ts';
import type { Category, IngredientUsage, RecipeDetail, RecipeStep } from '../model/types';

interface JsonLdPersonOrOrganization {
  '@type': 'Organization';
  name: string;
}

interface JsonLdHowToStep {
  '@type': 'HowToStep';
  position: number;
  text: string;
}

export interface RecipeJsonLd {
  '@context': 'https://schema.org';
  '@type': 'Recipe';
  '@id': string;
  name: string;
  url: string;
  author: JsonLdPersonOrOrganization;
  description?: string;
  recipeCategory?: string[];
  recipeIngredient: string[];
  recipeInstructions: JsonLdHowToStep[];
}

export function recipeJsonLd(
  recipe: RecipeDetail,
  categories: readonly Category[],
  categoryIds: readonly string[],
  cookbookName: string,
  url: string,
  text: Translation,
): RecipeJsonLd {
  const categoryNames: string[] = categoryIds
    .map(
      (categoryId: string): string | undefined =>
        categories.find((category: Category): boolean => category.public_id === categoryId)?.name,
    )
    .filter((name: string | undefined): name is string => name !== undefined);
  const result: RecipeJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    '@id': url,
    name: recipe.title,
    url,
    author: { '@type': 'Organization', name: cookbookName },
    recipeIngredient: recipe.steps.flatMap((step: { ingredients: IngredientUsage[] }) =>
      step.ingredients
        .filter((ingredient: IngredientUsage): boolean => ingredient.special_kind === null)
        .map((ingredient: IngredientUsage): string => recipeIngredientText(ingredient, text)),
    ),
    recipeInstructions: recipe.steps.map((step: RecipeStep, index: number): JsonLdHowToStep => ({
      '@type': 'HowToStep',
      position: index + 1,
      text: recipeStepText(step),
    })),
  };
  if (recipe.summary !== null && recipe.summary.length > 0) result.description = recipe.summary;
  if (categoryNames.length > 0) result.recipeCategory = categoryNames;
  return result;
}

export function recipeIngredientText(ingredient: IngredientUsage, text: Translation): string {
  return [ingredientAmountText(ingredient, text), ingredient.ingredient_name, ingredient.note]
    .filter((value: string | null): value is string => value !== null && value.length > 0)
    .join(' ');
}

// Every special kind can carry authored execution guidance. Keep that guidance on
// its own step; do not infer an exact duration from free text or a time range.
export function recipeStepText(step: RecipeStep): string {
  const notes: string[] = [];
  step.ingredients.forEach((entry: IngredientUsage): void => {
    if (entry.special_kind === null) return;
    const note: string = entry.note?.trim() ?? '';
    if (note.length === 0 || step.instruction.includes(note) || notes.includes(note)) return;
    notes.push(note);
  });
  return notes.length === 0 ? step.instruction : `${step.instruction} (${notes.join('; ')})`;
}
