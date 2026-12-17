import { managementRoute } from './management-routing';
import type { ManagementRoute } from './management-routing';
import { recipeDietFilter } from './recipe-metadata';
import type { RecipeDiet } from './recipe-metadata';

export const globalRecipeSearchPath: string = '/explore/recipes';
export const cookbookSearchMaxLength: number = 200;

export function cookbookSearchFilter(params: URLSearchParams): string {
  return (params.get('recipeFilter') ?? '').trim().slice(0, cookbookSearchMaxLength);
}

export interface CookbookSearchLocation {
  action: string;
  diet: RecipeDiet | '';
  filter: string;
}

export interface CookbookSearchContext {
  tenantSlug: string;
  cookbookName: string;
  initialLocation: CookbookSearchLocation;
}

export function cookbookSearchLocation(url: URL, tenantSlug: string): CookbookSearchLocation {
  const route: ManagementRoute = managementRoute(url.pathname);
  const segments: string[] = url.pathname.split('/').filter(Boolean);
  const recipeIndex: number = segments.indexOf('recipes', 1);
  const action: string =
    route.isCategoryEditor || route.editorPath !== null
      ? `/${encodeURIComponent(tenantSlug)}`
      : `/${segments.slice(0, recipeIndex === -1 ? segments.length : recipeIndex).join('/')}`;
  return {
    action,
    diet: recipeDietFilter(url.searchParams.get('diet')),
    filter: recipeIndex === -1 ? cookbookSearchFilter(url.searchParams) : '',
  };
}

export function globalRecipeSearchLocation(params: URLSearchParams): CookbookSearchLocation {
  return {
    action: globalRecipeSearchPath,
    diet: recipeDietFilter(params.get('diet')),
    filter: cookbookSearchFilter(params),
  };
}
