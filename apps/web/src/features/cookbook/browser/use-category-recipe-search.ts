import { useEffect, useState } from 'react';
import { request } from '../../../lib/api/client';
import type { RecipeDiet } from '../model/recipe-metadata';
import type { CookbookResponse, Recipe } from '../model/types';

export type CategoryRecipeSearch =
  { status: 'idle' | 'loading' | 'error' } | { status: 'ready'; recipes: Recipe[] };

interface CompletedSearch {
  key: string;
  result: CategoryRecipeSearch;
}

export function useCategoryRecipeSearch(
  tenantSlug: string,
  categoryId: string | null,
  query: string,
  diet: RecipeDiet | '',
): CategoryRecipeSearch {
  const filter: string = query.trim();
  const key: string = JSON.stringify([tenantSlug, categoryId, filter, diet]);
  const [completed, setCompleted] = useState<CompletedSearch | null>(null);

  useEffect((): (() => void) | undefined => {
    if (categoryId === null || filter === '') return undefined;

    const controller: AbortController = new AbortController();
    const timeout: number = window.setTimeout((): void => {
      const params: URLSearchParams = new URLSearchParams({ tenantSlug, recipeFilter: filter });
      if (diet !== '') params.set('diet', diet);

      void request<CookbookResponse>(`/cookbook?${params}`, { signal: controller.signal })
        .then((response: CookbookResponse): void => {
          if (controller.signal.aborted) return;
          const recipes: Recipe[] = response.recipes.filter((recipe: Recipe): boolean =>
            recipe.category_public_ids.includes(categoryId),
          );
          setCompleted({ key, result: { status: 'ready', recipes } });
        })
        .catch((): void => {
          if (!controller.signal.aborted) setCompleted({ key, result: { status: 'error' } });
        });
    }, 250);

    return (): void => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [categoryId, diet, filter, key, tenantSlug]);

  if (categoryId === null || filter === '') return { status: 'idle' };
  return completed?.key === key ? completed.result : { status: 'loading' };
}
