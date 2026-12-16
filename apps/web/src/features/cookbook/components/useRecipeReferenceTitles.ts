import { useEffect, useState } from 'react';
import { request } from '../../../lib/api/client';
import {
  recipeLookupBatchSize,
  recipeReferencePattern,
  type EditorRecipeReference,
} from '../model/recipe-references';

interface RecipeTitleLookup {
  tenantSlug: string;
  titles: Map<string, string | null>;
}

export function useRecipeReferenceTitles(
  tenantSlug: string,
  values: string[],
): ReadonlyMap<string, string | null> {
  const [lookup, setLookup] = useState<RecipeTitleLookup | null>(null);
  const titles: ReadonlyMap<string, string | null> =
    lookup?.tenantSlug === tenantSlug ? lookup.titles : new Map<string, string | null>();
  const missingIds: Set<string> = new Set<string>();
  for (const value of values) {
    for (const match of value.matchAll(recipeReferencePattern)) {
      const id: string = match[1]!.toLowerCase();
      if (!titles.has(id)) missingIds.add(id);
    }
  }
  const lookupKey: string = [...missingIds].sort().join(',');

  useEffect((): (() => void) | undefined => {
    if (lookupKey === '') return;
    let active: boolean = true;
    const ids: string[] = lookupKey.split(',');
    const requests: Promise<{ recipes: EditorRecipeReference[] }>[] = [];
    for (let cursor: number = 0; cursor < ids.length; cursor += recipeLookupBatchSize) {
      const batch: string[] = ids.slice(cursor, cursor + recipeLookupBatchSize);
      requests.push(
        request<{ recipes: EditorRecipeReference[] }>(
          `/cookbook/tenants/${encodeURIComponent(tenantSlug)}/editor-catalogue/recipes?publicIds=${batch.join(',')}`,
        ),
      );
    }
    void Promise.all(requests)
      .then((responses): void => {
        if (!active) return;
        const resolved: Map<string, string | null> = new Map(
          ids.map((id: string): [string, null] => [id, null]),
        );
        for (const response of responses) {
          for (const recipe of response.recipes)
            resolved.set(recipe.publicId.toLowerCase(), recipe.title);
        }
        setLookup((current: RecipeTitleLookup | null): RecipeTitleLookup => ({
          tenantSlug,
          titles: new Map([
            ...(current?.tenantSlug === tenantSlug ? current.titles : []),
            ...resolved,
          ]),
        }));
      })
      .catch((): void => {
        // Keep references intact when the title lookup fails.
      });
    return (): void => {
      active = false;
    };
  }, [tenantSlug, lookupKey]);

  return titles;
}
