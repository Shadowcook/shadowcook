import { randomUUID } from 'node:crypto';
import type { PoolClient, QueryResult } from 'pg';
import { recordRecipeContributor } from '../cookbook/recipe-contributors.js';
import {
  parseRecipeFactsInput,
  saveRecipeFacts,
  type RecipeFactsInput,
} from '../cookbook/recipe-facts.js';
import { persistImportSteps } from './persist-steps.js';
import { ImportConflict, type ResolvedMappings } from './resolve-mappings.js';
import type { ImportInput, PortableRecipeDocument } from './types.js';
import { prepareTargetDraft, type TargetRecipe } from './target.js';

export async function persistImportedRecipe(
  client: PoolClient,
  tenantId: string,
  principalId: string,
  document: PortableRecipeDocument,
  input: ImportInput,
  mappings: ResolvedMappings,
  target: TargetRecipe | null,
  permissions: readonly string[],
): Promise<{ publicId: string; slug: string }> {
  const categoryPublicIds: string[] =
    input.target?.mode === 'ADD_VARIANT' ? [] : input.categoryPublicIds!;
  const categories: QueryResult<{ id: string }> = await client.query<{ id: string }>(
    'SELECT id FROM category WHERE tenant_id = $1 AND public_id = ANY($2::uuid[]) FOR SHARE',
    [tenantId, categoryPublicIds],
  );
  if (categories.rows.length !== categoryPublicIds.length)
    throw new ImportConflict('INVALID_RECIPE_CATEGORY');

  const recipe: TargetRecipe =
    target ??
    (
      await client.query<TargetRecipe>(
        'INSERT INTO ordinary_recipe (tenant_id, lineage_public_id, slug, is_featured) VALUES ($1, $2, $3, false) RETURNING id, public_id, slug',
        [tenantId, document.recipe.provenance?.lineagePublicId ?? randomUUID(), input.slug],
      )
    ).rows[0]!;
  const draft: { revisionId: string; variantKeys: Map<string, string> } =
    input.target === undefined
      ? await createImportDraft(client, recipe.id, principalId, document)
      : await prepareTargetDraft(
          client,
          tenantId,
          principalId,
          input.target,
          document,
          permissions,
        );
  const { revisionId, variantKeys }: typeof draft = draft;
  for (const category of categories.rows)
    await client.query(
      'INSERT INTO recipe_revision_category (recipe_revision_id, category_id) VALUES ($1, $2)',
      [revisionId, category.id],
    );
  const stepIds: Map<string, string> = await persistImportSteps(
    client,
    revisionId,
    document,
    mappings,
    input.target?.mode === 'ADD_VARIANT',
  );
  for (const variant of document.recipe.variants) {
    const inserted: QueryResult<{ id: string }> = await client.query(
      `INSERT INTO recipe_variant (recipe_revision_id, variant_key, name, slug, is_default, is_visible)
       VALUES ($1, COALESCE($6::uuid, gen_random_uuid()), $2, $3, $4, $5) RETURNING id`,
      [
        revisionId,
        variant.name,
        variant.slug,
        variant.isDefault,
        variant.isVisible,
        variantKeys.get(variant.slug) ?? null,
      ],
    );
    const facts: RecipeFactsInput = parseRecipeFactsInput({
      metadata: variant.metadata ?? document.recipe.metadata ?? {},
      diet: variant.diet === undefined ? (document.recipe.diet ?? null) : variant.diet,
    })!;
    await saveRecipeFacts(client, revisionId, facts, inserted.rows[0]!.id);
    for (const key of variant.includedStepKeys)
      await client.query(
        "INSERT INTO recipe_variant_step_override (variant_id, step_id, state) VALUES ($1, $2, 'INCLUDE')",
        [inserted.rows[0]!.id, stepIds.get(key)!],
      );
  }
  if (target === null && document.recipe.provenance !== undefined) {
    const provenance: NonNullable<PortableRecipeDocument['recipe']['provenance']> =
      document.recipe.provenance;
    await client.query(
      'INSERT INTO recipe_import_source (recipe_id, instance_url, tenant_public_id, remote_recipe_public_id, remote_revision_public_id) VALUES ($1, $2, $3, $4, $5)',
      [
        recipe.id,
        provenance.source.instanceUrl,
        provenance.source.tenantPublicId,
        provenance.source.publicId,
        provenance.revisionPublicId ?? null,
      ],
    );
  }
  for (const source of document.ingredients) {
    if (source.source === undefined || !mappings.ingredients.has(source.key)) continue;
    await client.query(
      'INSERT INTO recipe_import_ingredient_source (recipe_id, instance_url, remote_tenant_public_id, remote_ingredient_public_id, ingredient_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
      [
        recipe.id,
        source.source.instanceUrl,
        source.source.tenantPublicId,
        source.source.publicId,
        mappings.ingredients.get(source.key)!.id,
      ],
    );
  }
  for (const source of document.units) {
    if (source.source === undefined || !mappings.units.has(source.key)) continue;
    await client.query(
      'INSERT INTO recipe_import_unit_source (recipe_id, instance_url, remote_tenant_public_id, remote_unit_public_id, unit_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
      [
        recipe.id,
        source.source.instanceUrl,
        source.source.tenantPublicId,
        source.source.publicId,
        mappings.units.get(source.key)!.id,
      ],
    );
  }
  await client.query(
    'UPDATE ordinary_recipe AS recipe SET draft_revision_id = $1, updated_at = now() WHERE id = $2',
    [revisionId, recipe.id],
  );
  return { publicId: recipe.public_id, slug: recipe.slug };
}

async function createImportDraft(
  client: PoolClient,
  recipeId: string,
  principalId: string,
  document: PortableRecipeDocument,
): Promise<{ revisionId: string; variantKeys: Map<string, string> }> {
  const revision: QueryResult<{ id: string }> = await client.query<{ id: string }>(
    `INSERT INTO recipe_revision (recipe_id, revision_no, status, title, summary, created_by_principal_id)
     VALUES ($1, 1, 'DRAFT', $2, $3, $4) RETURNING id`,
    [recipeId, document.recipe.title, document.recipe.summary ?? null, principalId],
  );
  const revisionId: string = revision.rows[0]!.id;
  await recordRecipeContributor(client, revisionId, principalId);
  return { revisionId, variantKeys: new Map<string, string>() };
}
