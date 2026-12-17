import type { PoolClient, QueryResult } from 'pg';
import { ensureDraft } from '../cookbook/recipe-draft.js';
import { ImportConflict } from './resolve-mappings.js';
import type { ImportTarget, PortableRecipeDocument, PortableVariant } from './types.js';

export interface TargetRecipe {
  id: string;
  public_id: string;
  slug: string;
}

interface ExistingVariant {
  slug: string;
  variant_key: string;
}

export function selectImportVariant(
  document: PortableRecipeDocument,
  key: string,
): PortableRecipeDocument | null {
  const variant: PortableVariant | undefined = document.recipe.variants.find(
    (candidate: PortableVariant): boolean => candidate.key === key,
  );
  if (variant === undefined) return null;
  const keys: Set<string> = new Set(variant.includedStepKeys);
  return {
    ...document,
    recipe: {
      ...document.recipe,
      steps: document.recipe.steps.filter((step): boolean => keys.has(step.key)),
      variants: [{ ...variant, isDefault: false }],
    },
  };
}

export async function lockImportTarget(
  client: PoolClient,
  tenantId: string,
  recipePublicId: string,
): Promise<TargetRecipe> {
  const result: QueryResult<TargetRecipe> = await client.query<TargetRecipe>(
    'SELECT id, public_id, slug FROM ordinary_recipe WHERE tenant_id = $1 AND public_id = $2 AND deleted_at IS NULL FOR UPDATE',
    [tenantId, recipePublicId],
  );
  const recipe: TargetRecipe | undefined = result.rows[0];
  if (recipe === undefined) throw new ImportConflict('RECIPE_NOT_FOUND');
  return recipe;
}

export async function prepareTargetDraft(
  client: PoolClient,
  tenantId: string,
  principalId: string,
  target: ImportTarget,
  document: PortableRecipeDocument,
  permissions: readonly string[],
): Promise<{ revisionId: string; stepOffset: number; variantKeys: Map<string, string> }> {
  const revisionId: string = (await ensureDraft(
    client,
    tenantId,
    target.recipePublicId,
    principalId,
  ))!;
  const existing: QueryResult<ExistingVariant> = await client.query<ExistingVariant>(
    'SELECT slug, variant_key FROM recipe_variant WHERE recipe_revision_id = $1',
    [revisionId],
  );
  const variantKeys: Map<string, string> = new Map(
    existing.rows.map((variant: ExistingVariant): [string, string] => [
      variant.slug,
      variant.variant_key,
    ]),
  );
  if (target.mode === 'ADD_VARIANT') {
    if (variantKeys.has(document.recipe.variants[0]!.slug))
      throw new ImportConflict('IMPORT_VARIANT_SLUG_CONFLICT');
    const order: QueryResult<{ next_order: number }> = await client.query<{ next_order: number }>(
      'SELECT COALESCE(max(sort_order) + 1, 0) AS next_order FROM recipe_step WHERE recipe_revision_id = $1',
      [revisionId],
    );
    return { revisionId, stepOffset: order.rows[0]!.next_order, variantKeys };
  }

  const importedSlugs: Set<string> = new Set(
    document.recipe.variants.map((variant: PortableVariant): string => variant.slug),
  );
  if (
    (existing.rows.some((variant: ExistingVariant): boolean => importedSlugs.has(variant.slug)) &&
      !permissions.includes('variant:update')) ||
    (existing.rows.some((variant: ExistingVariant): boolean => !importedSlugs.has(variant.slug)) &&
      !permissions.includes('variant:delete')) ||
    (document.recipe.variants.some(
      (variant: PortableVariant): boolean => !variantKeys.has(variant.slug),
    ) &&
      !permissions.includes('variant:create'))
  ) {
    throw new ImportConflict('IMPORT_VARIANT_PERMISSION_REQUIRED');
  }
  await client.query('DELETE FROM recipe_step WHERE recipe_revision_id = $1', [revisionId]);
  await client.query('DELETE FROM recipe_variant WHERE recipe_revision_id = $1', [revisionId]);
  await client.query('DELETE FROM recipe_revision_category WHERE recipe_revision_id = $1', [
    revisionId,
  ]);
  await client.query('UPDATE recipe_revision SET title = $2, summary = $3 WHERE id = $1', [
    revisionId,
    document.recipe.title,
    document.recipe.summary ?? null,
  ]);
  return { revisionId, stepOffset: 0, variantKeys };
}
