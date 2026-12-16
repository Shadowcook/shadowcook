import { ApiRequestError, responseError } from '../api/client.ts';
import type { ManagementRoute } from '../../features/cookbook/model/management-routing';
import { managementRoute } from '../../features/cookbook/model/management-routing';
import { isSystemPath } from '../system-routing';
import { resolveCookbookLocation } from '../../features/cookbook/model/routing';
import type { CookbookLocation } from '../../features/cookbook/model/routing';
import type { CookbookResponse, RecipeDetail } from '../../features/cookbook/model/types';
import { cookbookSearchFilter } from '../../features/cookbook/model/cookbook-search';
import { recipeDietFilter, type RecipeDiet } from '../../features/cookbook/model/recipe-metadata';

const defaultApiOrigin: string = 'http://localhost:3000';

export interface ServerRecipePage {
  cookbook: CookbookResponse;
  location: CookbookLocation;
  recipe: RecipeDetail;
}

export interface ServerCookbookPage {
  cookbook: CookbookResponse;
  location: CookbookLocation;
}

export async function loadServerTenantCookbook(
  pathname: string,
  cookie: string | null,
): Promise<CookbookResponse | null> {
  const tenantSlug: string | null = tenantSlugFromPath(pathname);
  if (tenantSlug === null) return null;
  return getJson<CookbookResponse>(
    `/cookbook?tenantSlug=${encodeURIComponent(tenantSlug)}`,
    cookie,
  );
}

export async function loadServerRecipePage(
  pathname: string,
  cookie: string | null,
): Promise<ServerRecipePage | null> {
  const cookbookPage: ServerCookbookPage | null = await loadServerCookbookPage(pathname, cookie);
  if (cookbookPage === null || cookbookPage.location.recipe === null) return null;

  const variantQuery: string =
    cookbookPage.location.variantSlug === null
      ? ''
      : `?variant=${encodeURIComponent(cookbookPage.location.variantSlug)}`;
  const recipe: RecipeDetail | null = await getJson<RecipeDetail>(
    `/cookbook/recipes/${encodeURIComponent(cookbookPage.location.recipe.public_id)}${variantQuery}`,
    cookie,
  );
  if (recipe === null) throw new ApiRequestError('RECIPE_NOT_FOUND', 404);

  return { cookbook: cookbookPage.cookbook, location: cookbookPage.location, recipe };
}

export async function loadServerCookbookPage(
  pathname: string,
  cookie: string | null,
  refreshFrontpageShuffle: boolean = false,
  search: string = '',
  onNotFound?: () => void,
): Promise<ServerCookbookPage | null> {
  const tenantSlug: string | null = tenantSlugFromPath(pathname);
  if (tenantSlug === null) return null;

  const params: URLSearchParams = new URLSearchParams(search);
  const diet: RecipeDiet | '' = recipeDietFilter(params.get('diet'));
  const filter: string = cookbookSearchFilter(params);
  const query: URLSearchParams = new URLSearchParams({ tenantSlug });
  if (refreshFrontpageShuffle) query.set('refreshFrontpageShuffle', 'true');
  if (diet !== '') query.set('diet', diet);
  if (filter !== '') query.set('recipeFilter', filter);
  const cookbook: CookbookResponse | null = await getJson<CookbookResponse>(
    `/cookbook?${query}`,
    cookie,
    onNotFound,
  );
  if (cookbook === null) return null;

  const location: CookbookLocation = resolveCookbookLocation(cookbook, pathname);
  if (!isCookbookPath(pathname, location)) {
    const route: ManagementRoute = managementRoute(pathname);
    if (route.editorPath === null && !route.isCategoryEditor) onNotFound?.();
    return null;
  }
  return { cookbook, location };
}

export async function getJson<ResponseBody>(
  path: string,
  cookie: string | null,
  onNotFound?: () => void,
): Promise<ResponseBody | null> {
  const apiOrigin: string = process.env.SHADOWCOOK_API_ORIGIN ?? defaultApiOrigin;
  try {
    const response: Response = await fetch(new URL(path, apiOrigin), {
      headers: cookie === null || cookie.length === 0 ? {} : { cookie },
    });
    if (response.status === 404) {
      onNotFound?.();
      return null;
    }
    if (!response.ok) throw await responseError(response);
    return (await response.json()) as ResponseBody;
  } catch (error: unknown) {
    if (error instanceof ApiRequestError) throw error;
    throw new ApiRequestError('UPSTREAM_UNAVAILABLE', 503);
  }
}

function tenantSlugFromPath(pathname: string): string | null {
  if (isSystemPath(pathname)) return null;
  const segments: string[] = pathname
    .split('/')
    .filter((segment: string): boolean => segment.length > 0);
  if (segments.length === 0) return null;
  return decodeURIComponent(segments[0]);
}

function isCookbookPath(pathname: string, location: CookbookLocation): boolean {
  const segments: string[] = pathname
    .split('/')
    .filter((segment: string): boolean => segment.length > 0);
  if (segments.includes('recipes')) return location.recipe !== null;
  return segments.length === 1 || location.categoryId !== null;
}
