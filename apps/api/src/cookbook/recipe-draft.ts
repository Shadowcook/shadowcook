import type { PoolClient, QueryResult } from 'pg';
import { recordRecipeContributor } from './recipe-contributors.js';

export async function createDraftFromPublished(
  client: PoolClient,
  publishedId: string | null,
  principalId: string | null,
): Promise<string> {
  if (publishedId === null) throw new Error('A recipe without a draft cannot be edited.');
  const revision: QueryResult<{ id: string }> = await client.query<{ id: string }>(
    `INSERT INTO recipe_revision (recipe_id, revision_no, status, title, summary, version, created_by_principal_id)
     SELECT recipe_id, revision_no + 1, 'DRAFT', title, summary, version, $2 FROM recipe_revision WHERE id = $1 RETURNING id`,
    [publishedId, principalId],
  );
  const draftId: string = revision.rows[0]!.id;
  await client.query(
    `INSERT INTO recipe_revision_name_alias (recipe_revision_id, alias, sort_order)
     SELECT $1, alias, sort_order FROM recipe_revision_name_alias WHERE recipe_revision_id = $2`,
    [draftId, publishedId],
  );
  await client.query(
    `INSERT INTO recipe_revision_media (recipe_revision_id, media_asset_id, usage_kind, sort_order)
     SELECT $1, media_asset_id, usage_kind, sort_order FROM recipe_revision_media WHERE recipe_revision_id = $2`,
    [draftId, publishedId],
  );
  await recordRecipeContributor(client, draftId, principalId);
  await client.query(
    `INSERT INTO recipe_revision_category (recipe_revision_id, category_id)
     SELECT $1, category_id FROM recipe_revision_category WHERE recipe_revision_id = $2`,
    [draftId, publishedId],
  );
  await client.query(
    `INSERT INTO recipe_step (recipe_revision_id, step_key, sort_order, instruction)
     SELECT $1, step_key, sort_order, instruction
     FROM recipe_step WHERE recipe_revision_id = $2`,
    [draftId, publishedId],
  );
  await client.query(
    `INSERT INTO ingredient_usage (recipe_step_id, usage_key, ingredient_id, ingredient_alias_id, text_override, special_kind, unit_id, amount, amount_max, amount_text, is_optional, note, sort_order)
     SELECT new_step.id, usage.usage_key, usage.ingredient_id, usage.ingredient_alias_id, usage.text_override, usage.special_kind, usage.unit_id, usage.amount, usage.amount_max, usage.amount_text, usage.is_optional, usage.note, usage.sort_order
     FROM ingredient_usage AS usage
     INNER JOIN recipe_step AS old_step ON old_step.id = usage.recipe_step_id
     INNER JOIN recipe_step AS new_step ON new_step.recipe_revision_id = $1 AND new_step.sort_order = old_step.sort_order
     WHERE old_step.recipe_revision_id = $2`,
    [draftId, publishedId],
  );
  await client.query(
    `INSERT INTO recipe_variant (recipe_revision_id, variant_key, name, slug, is_default, is_visible, difficulty, total_minutes, active_minutes, kcal, servings, utensils, diet)
     SELECT $1, variant_key, name, slug, is_default, is_visible, difficulty, total_minutes, active_minutes, kcal, servings, utensils, diet
     FROM recipe_variant WHERE recipe_revision_id = $2`,
    [draftId, publishedId],
  );
  await client.query(
    `INSERT INTO recipe_variant_step_override (variant_id, step_id, state)
     SELECT new_variant.id, new_step.id, override.state
     FROM recipe_variant_step_override AS override
     INNER JOIN recipe_variant AS old_variant ON old_variant.id = override.variant_id
     INNER JOIN recipe_step AS old_step ON old_step.id = override.step_id
     INNER JOIN recipe_variant AS new_variant ON new_variant.recipe_revision_id = $1 AND new_variant.variant_key = old_variant.variant_key
     INNER JOIN recipe_step AS new_step ON new_step.recipe_revision_id = $1 AND new_step.step_key = old_step.step_key
     WHERE old_variant.recipe_revision_id = $2`,
    [draftId, publishedId],
  );
  return draftId;
}

interface DraftPointers {
  id: string;
  draft_revision_id: string | null;
  published_revision_id: string | null;
}

export async function ensureDraft(
  client: PoolClient,
  tenantId: string,
  publicId: string,
  principalId: string | null,
): Promise<string | null> {
  const recipe: QueryResult<DraftPointers> = await client.query<DraftPointers>(
    'SELECT id, draft_revision_id, published_revision_id FROM ordinary_recipe AS recipe WHERE deleted_at IS NULL AND tenant_id = $1 AND public_id = $2 FOR UPDATE',
    [tenantId, publicId],
  );
  const current: DraftPointers | undefined = recipe.rows[0];
  if (current === undefined) return null;
  if (current.draft_revision_id !== null) {
    await recordRecipeContributor(client, current.draft_revision_id, principalId);
    return current.draft_revision_id;
  }
  const draftId: string = await createDraftFromPublished(
    client,
    current.published_revision_id,
    principalId,
  );
  await client.query(
    'UPDATE ordinary_recipe AS recipe SET draft_revision_id = $1, updated_at = now() WHERE id = $2',
    [draftId, current.id],
  );
  return draftId;
}
