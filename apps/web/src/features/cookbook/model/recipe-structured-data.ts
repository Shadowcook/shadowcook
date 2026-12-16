import { recipeMarkdownText } from './recipe-markdown.ts';
import type { Translation } from '../../../i18n';
import { ingredientAmountText } from './recipe-presentation.ts';
import { cookbookPath } from './routing.ts';
import type {
  Category,
  CookbookResponse,
  IngredientUsage,
  Recipe,
  RecipeDetail,
  RecipeStep,
  RecipeVariant,
} from './types';

export const recipeJsonLdId: string = 'recipe-json-ld';
export const recipeCanonicalId: string = 'recipe-canonical';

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
  image?: string;
  description?: string;
  recipeCategory?: string[];
  recipeIngredient: string[];
  recipeInstructions: JsonLdHowToStep[];
}

export function recipePageJsonLd(
  recipe: RecipeDetail,
  cookbook: CookbookResponse,
  tenantSlug: string,
  origin: string,
  text: Translation,
): RecipeJsonLd {
  const summary: Recipe | undefined = cookbook.recipes.find(
    (candidate: Recipe): boolean => candidate.public_id === recipe.public_id,
  );
  const path: string = cookbookPath(tenantSlug, [], null, recipe, alternateVariant(recipe)?.slug);
  return recipeJsonLd(
    recipe,
    cookbook.categories,
    summary?.category_public_ids ?? [],
    cookbook.tenant?.display_name ?? text.dashboard.cookbook,
    new URL(path, origin).href,
    text,
  );
}

export function serializeRecipeJsonLd(data: RecipeJsonLd): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

function alternateVariant(recipe: RecipeDetail): RecipeVariant | undefined {
  return recipe.variants.find(
    (variant: RecipeVariant): boolean =>
      variant.slug === recipe.selectedVariant && !variant.is_default,
  );
}

export function recipeJsonLd(
  recipe: RecipeDetail,
  categories: readonly Category[],
  categoryIds: readonly string[],
  cookbookName: string,
  url: string,
  text: Translation,
): RecipeJsonLd {
  const variant: RecipeVariant | undefined = alternateVariant(recipe);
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
    name: variant === undefined ? recipe.title : `${recipe.title} (${variant.name})`,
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
  if (recipe.image_url) result.image = new URL(recipe.image_url, url).href;
  if (recipe.summary !== null && recipe.summary.length > 0)
    result.description = recipeMarkdownText(recipe.summary);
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
  const instruction: string = recipeMarkdownText(step.instruction);
  return notes.length === 0 ? instruction : `${instruction} (${notes.join('; ')})`;
}
