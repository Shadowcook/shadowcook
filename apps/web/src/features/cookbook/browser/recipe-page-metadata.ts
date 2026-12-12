import {
  recipeCanonicalId,
  recipeJsonLdId,
  serializeRecipeJsonLd,
} from '../model/recipe-structured-data';
import type { RecipeJsonLd } from '../model/recipe-structured-data';

export function updateRecipePageMetadata(data: RecipeJsonLd | null): void {
  const existingCanonical: HTMLElement | null = document.getElementById(recipeCanonicalId);
  const existingScript: HTMLElement | null = document.getElementById(recipeJsonLdId);

  if (data === null) {
    existingCanonical?.remove();
    existingScript?.remove();
    return;
  }

  const canonical: HTMLElement = existingCanonical ?? document.createElement('link');
  canonical.id = recipeCanonicalId;
  canonical.setAttribute('rel', 'canonical');
  canonical.setAttribute('href', data.url);
  if (existingCanonical === null) document.head.append(canonical);

  const script: HTMLElement = existingScript ?? document.createElement('script');
  script.id = recipeJsonLdId;
  script.setAttribute('type', 'application/ld+json');
  script.textContent = serializeRecipeJsonLd(data);
  if (existingScript === null) document.head.append(script);
}
