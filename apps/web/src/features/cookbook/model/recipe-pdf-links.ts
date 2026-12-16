import { recipeMarkdownText } from './recipe-markdown.ts';
import type { ContentText } from 'pdfmake/interfaces';
import type { RecipeDetail, RecipeLink, RecipeVariant } from './types.ts';
import { recipeReferencePattern } from './recipe-references.ts';

export interface RecipePdfLinkContext {
  tenantSlug: string;
  origin: string;
}

export function recipePdfLinkUrl(
  recipeSlug: string,
  context: RecipePdfLinkContext,
  variantSlug?: string,
): string {
  const variantPath: string =
    variantSlug === undefined ? '' : `/${encodeURIComponent(variantSlug)}`;
  return new URL(
    `/${encodeURIComponent(context.tenantSlug)}/recipes/${encodeURIComponent(recipeSlug)}${variantPath}`,
    context.origin,
  ).href;
}

export function recipePdfSourceUrl(recipe: RecipeDetail, context: RecipePdfLinkContext): string {
  const variant: RecipeVariant | undefined = recipe.variants.find(
    (candidate: RecipeVariant): boolean => candidate.slug === recipe.selectedVariant,
  );
  return recipePdfLinkUrl(
    recipe.slug,
    context,
    variant !== undefined && !variant.is_default ? variant.slug : undefined,
  );
}

export function recipePdfReferenceText(
  instruction: string,
  recipeLinks: RecipeLink[],
  linkContext?: RecipePdfLinkContext,
): ContentText[] {
  const linksById: Map<string, RecipeLink> = new Map(
    recipeLinks.map((link: RecipeLink): [string, RecipeLink] => [
      link.public_id.toLowerCase(),
      link,
    ]),
  );
  const source: string = recipeMarkdownText(instruction);
  const parts: ContentText[] = [];
  let cursor: number = 0;
  for (const match of source.matchAll(recipeReferencePattern)) {
    if (match.index > cursor) parts.push({ text: source.slice(cursor, match.index) });
    const reference: RecipeLink | undefined = linksById.get(match[1]!.toLowerCase());
    if (reference === undefined) {
      parts.push({ text: match[0] });
    } else {
      const linkedText: ContentText = { text: reference.title };
      if (linkContext !== undefined) {
        linkedText.link = recipePdfLinkUrl(reference.slug, linkContext);
        linkedText.color = '#5b6242';
        linkedText.decoration = 'underline';
      }
      parts.push(linkedText);
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < source.length) parts.push({ text: source.slice(cursor) });
  return parts.length === 0 ? [{ text: '' }] : parts;
}
