import {
  parseRecipeNameAliases,
  recipeNameAliasesSql,
  replaceRecipeNameAliases,
} from './recipe-name-aliases.js';
import { activeRecipeShareLinkSql } from './recipe-read-access.js';
import { parseIngredientAmount, type IngredientAmount } from './ingredient-amount.js';
import { registerRecipeTrashRoutes } from './recipe-trash-routes.js';
import { pruneRecipeImageHistory } from './recipe-image-retention.js';
import { recipeMediaDirectory, removeRecipeImageFiles } from './recipe-image-storage.js';
import { registerRecipeImageRoutes, recipeImageSql } from './recipe-image-routes.js';
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Pool, PoolClient, QueryResult } from 'pg';
import { currentAuthenticatedPrincipal } from '../auth/principal.js';
import { requireTenantAnyPermission, requireTenantPermission } from '../admin/authorization.js';
import {
  resolveStepMemberships,
  saveStepMemberships,
  type StepMembership,
} from './step-memberships.js';
import { recipeCreatorDisplayNameSql } from './recipe-creator.js';
import { editorCategories } from './editor-categories.js';
import {
  recordRecipeContributor,
  recipeContributorsSql,
  type RecipeContributor,
} from './recipe-contributors.js';
import { registerRecipeDraftDiscardRoutes } from './recipe-draft-discard-routes.js';
import { registerRecipeSlugRoutes } from './recipe-slug-routes.js';
import { unitTranslationsSql, type UnitTranslations } from '../unit-translations.js';
import {
  parseRecipeFactsInput,
  recipeFactsSql,
  variantFactsSql,
  defaultVariantDietSql,
  saveRecipeFacts,
  type RecipeFactsInput,
  type RecipeFactsRow,
} from './recipe-facts.js';

interface RecipeDraftInput extends RecipeFactsInput {
  title: string;
  summary: string | null;
  categoryPublicIds: string[];
  nameAliases?: string[];
}

interface RecipeMetadataInput {
  slug: string;
  visibilityOverride: RecipeVisibility | null;
  discoverabilityOverride: RecipeDiscoverability | null;
  isFeatured: boolean;
}

interface RecipeCreateInput extends RecipeDraftInput, RecipeMetadataInput {}

type RecipeVisibility = 'PRIVATE' | 'MEMBERS_ONLY' | 'PUBLIC';
type RecipeDiscoverability = 'DISCOVERABLE' | 'UNLISTED';

interface RecipeIdentifierRow {
  id: string;
  public_id: string;
}

interface VariantInput extends RecipeFactsInput {
  name: string;
  slug: string;
  isDefault: boolean;
  isVisible: boolean;
}

interface VariantRow extends Pick<RecipeFactsRow, 'metadata' | 'diet'> {
  id: string;
  variant_key: string;
  name: string;
  slug: string;
  is_default: boolean;
  is_visible: boolean;
}

interface DraftRow extends RecipeFactsRow {
  image_url: string | null;
  public_id: string;
  slug: string;
  title: string;
  summary: string | null;
  category_public_ids: string[];
  name_aliases: string[];
  visibility_override: RecipeVisibility | null;
  discoverability_override: RecipeDiscoverability | null;
  is_featured: boolean;
  default_recipe_visibility: RecipeVisibility;
  default_recipe_discoverability: RecipeDiscoverability;
  can_change_visibility: boolean;
  published_version: number | null;
  has_published_revision: boolean;
  has_draft_revision: boolean;
}
interface ManagedRecipeRow {
  image_url: string | null;
  public_id: string;
  slug: string;
  title: string;
  summary: string | null;
  diet: RecipeFactsRow['diet'];
  category_public_ids: string[];
}
interface ManagedRecipeCountRow {
  total_recipes: number;
}
interface EditorRecipeRow {
  public_id: string;
  title: string;
}
interface RevisionListRow {
  public_id: string;
  version: number;
  status: 'PUBLISHED' | 'ARCHIVED';
  published_at: Date;
  title: string;
}
interface RevisionSnapshotRow extends RecipeFactsRow {
  image_url: string | null;
  public_id: string;
  version: number;
  status: 'PUBLISHED' | 'ARCHIVED';
  published_at: Date;
  title: string;
  summary: string | null;
  name_aliases: string[];
}
interface RevisionStepRow {
  step_key: string;
  sort_order: number;
  instruction: string;
  ingredients: object[];
}
interface RevisionVariantRow extends Pick<RecipeFactsRow, 'metadata' | 'diet'> {
  variant_key: string;
  name: string;
  slug: string;
  is_default: boolean;
  is_visible: boolean;
  included_step_keys: string[];
}
interface SharedRecipeRow extends RecipeFactsRow {
  image_url: string | null;
  public_id: string;
  tenant_slug: string;
  cookbook_name: string;
  version: number;
  slug: string;
  title: string;
  summary: string | null;
  creator_display_name: string | null;
  contributors: RecipeContributor[];
  revision_id: string;
}
interface SharedRecipeStepRow {
  public_id: string;
  sort_order: number;
  instruction: string;
}
interface SharedIngredientUsageRow {
  step_public_id: string;
  sort_order: number;
  amount: string | null;
  amount_max: string | null;
  amount_text: string | null;
  unit_public_id: string | null;
  unit_symbol: string | null;
  unit_localization_key: string | null;
  unit_translations: UnitTranslations;
  ingredient_public_id: string | null;
  ingredient_name: string;
  is_catalog_ingredient: boolean;
  special_kind: string | null;
  note: string | null;
  is_optional: boolean;
}

const slugPattern: RegExp = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const uuidPattern: RegExp =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const managedRecipePageSize: number = 100;

function parseManagedRecipePage(value: unknown): number {
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value)) return 1;
  const page: number = Number(value);
  return Number.isSafeInteger(page) ? page : 1;
}

function parseManagedRecipeFilter(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, 200);
}

export function registerRecipeEditorRoutes(api: FastifyInstance, pool: Pool): void {
  registerRecipeTrashRoutes(api, pool);
  registerRecipeDraftDiscardRoutes(api, pool);
  registerRecipeSlugRoutes(api, pool);
  registerRecipeImageRoutes(api, pool, ensureDraft);

  api.get('/cookbook/tenants/:tenantSlug/editor-catalogue', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantAnyPermission(
      pool,
      request,
      reply,
      tenantSlug,
      ['recipe:create', 'recipe:update'],
    );
    if (tenantId === null) return;
    const units = await pool.query<{
      public_id: string;
      symbol: string;
      translations: UnitTranslations;
    }>(
      `SELECT public_id, symbol, ${unitTranslationsSql()} AS translations FROM unit WHERE owner_tenant_id IS NULL OR owner_tenant_id = $1 ORDER BY symbol`,
      [tenantId],
    );
    return reply.send({
      categories: await editorCategories(pool, tenantId),
      units: units.rows.map((row) => ({
        publicId: row.public_id,
        symbol: row.symbol,
        translations: row.translations,
      })),
    });
  });
  api.get('/cookbook/tenants/:tenantSlug/editor-catalogue/ingredients', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'recipe:update',
    );
    if (tenantId === null) return;
    const query = request.query as { search?: unknown };
    const search: string = typeof query.search === 'string' ? query.search.trim() : '';
    if (search.length === 0) return reply.send({ ingredients: [] });
    const ingredients = await pool.query<{
      public_id: string;
      alias_public_id: string | null;
      name: string;
      exact_match: boolean;
    }>(
      `SELECT public_id, alias_public_id, name, exact_match
       FROM (
         SELECT ingredient.public_id, NULL::uuid AS alias_public_id, ingredient.canonical_name AS name,
           lower(ingredient.canonical_name) = lower($2) AS exact_match
         FROM ingredient
         WHERE ingredient.owner_tenant_id = $1
           AND ingredient.canonical_name ILIKE '%' || $2 || '%'
         UNION ALL
         SELECT ingredient.public_id, ingredient_alias.public_id AS alias_public_id, ingredient_alias.alias AS name,
           lower(ingredient_alias.alias) = lower($2) AS exact_match
         FROM ingredient_alias
         INNER JOIN ingredient ON ingredient.id = ingredient_alias.ingredient_id
         WHERE ingredient.owner_tenant_id = $1
           AND ingredient_alias.alias ILIKE '%' || $2 || '%'
       ) AS matching_ingredients
       ORDER BY exact_match DESC, lower(name), public_id, alias_public_id
       LIMIT 20`,
      [tenantId, search],
    );
    return reply.send({
      ingredients: ingredients.rows.map((row) => ({
        publicId: row.public_id,
        aliasPublicId: row.alias_public_id,
        name: row.name,
        exactMatch: row.exact_match,
      })),
    });
  });
  api.get('/cookbook/tenants/:tenantSlug/editor-catalogue/recipes', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantAnyPermission(
      pool,
      request,
      reply,
      tenantSlug,
      ['recipe:create', 'recipe:update'],
    );
    if (tenantId === null) return;
    const query = request.query as { search?: unknown; publicIds?: unknown };
    const publicIds: string[] | null =
      typeof query.publicIds === 'string' ? query.publicIds.split(',') : null;
    if (
      query.publicIds !== undefined &&
      (publicIds === null ||
        publicIds.length > 100 ||
        publicIds.some((id: string): boolean => !uuidPattern.test(id)))
    ) {
      return reply
        .code(400)
        .send({ code: 'INVALID_RECIPE_REFERENCES', error: 'Invalid recipe references.' });
    }
    const search: string =
      publicIds === null && typeof query.search === 'string'
        ? query.search.trim().slice(0, 200)
        : '';
    const principal = await currentAuthenticatedPrincipal(pool, request);
    const recipes: QueryResult<EditorRecipeRow> = await pool.query<EditorRecipeRow>(
      `WITH permissions AS (
         SELECT COALESCE(bool_or(permission.permission_code = 'recipe:update'), false) AS can_update,
                COALESCE(bool_or(permission.permission_code = 'recipe:visibility-update'), false) AS can_read_private
         FROM tenant_membership_role AS role
         INNER JOIN tenant_role_permission AS permission ON permission.tenant_role_id = role.tenant_role_id
         WHERE role.tenant_id = $1 AND role.principal_id = $4
       )
       SELECT recipe.public_id, recipe_revision.title
       FROM ordinary_recipe AS recipe
       INNER JOIN tenant ON tenant.id = recipe.tenant_id
       CROSS JOIN permissions
       INNER JOIN recipe_revision ON recipe_revision.id = CASE WHEN permissions.can_update
         THEN COALESCE(recipe.draft_revision_id, recipe.published_revision_id)
         ELSE recipe.published_revision_id
       END
       WHERE recipe.deleted_at IS NULL AND recipe.tenant_id = $1
         AND (permissions.can_update OR permissions.can_read_private
           OR COALESCE(recipe.visibility_override, tenant.default_recipe_visibility) <> 'PRIVATE')
         AND CASE WHEN $3::uuid[] IS NULL
           THEN recipe_revision_search_match_rank(recipe_revision.id, recipe_revision.title, NULL, $2) < 3
           ELSE recipe.public_id = ANY($3)
         END
       ORDER BY recipe_revision_search_match_rank(recipe_revision.id, recipe_revision.title, NULL, $2),
                recipe_revision.title, recipe.public_id
       LIMIT 100`,
      [tenantId, search, publicIds, principal?.principal_id ?? null],
    );
    return reply.header('Cache-Control', 'no-store').send({
      recipes: recipes.rows.map((recipe: EditorRecipeRow) => ({
        publicId: recipe.public_id,
        title: recipe.title,
      })),
    });
  });
  api.get('/cookbook/tenants/:tenantSlug/recipes/:publicId/draft/steps', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'recipe:update',
    );
    if (tenantId === null) return;
    const publicId: string = (request.params as { publicId: string }).publicId;
    const result = await pool.query(
      `SELECT recipe_step.id, recipe_step.step_key, recipe_step.instruction, recipe_step.sort_order,
        COALESCE(json_agg(json_build_object(
          'id', ingredient_usage.id,
          'ingredientPublicId', ingredient.public_id,
          'ingredientAliasPublicId', ingredient_alias.public_id,
          'ingredientName', COALESCE(ingredient_alias.alias, ingredient.canonical_name),
          'textOverride', ingredient_usage.text_override,
          'specialKind', ingredient_usage.special_kind,
          'amount', ingredient_usage.amount::text,
          'amountMax', ingredient_usage.amount_max::text, 'amountText', ingredient_usage.amount_text,
          'unitPublicId', unit.public_id,
          'note', ingredient_usage.note,
          'isOptional', ingredient_usage.is_optional,
          'sortOrder', ingredient_usage.sort_order
        ) ORDER BY ingredient_usage.sort_order) FILTER (WHERE ingredient_usage.id IS NOT NULL), '[]') AS ingredients
       FROM ordinary_recipe AS recipe
       INNER JOIN recipe_revision ON recipe_revision.id = COALESCE(recipe.draft_revision_id, recipe.published_revision_id)
       INNER JOIN recipe_step ON recipe_step.recipe_revision_id = recipe_revision.id
       LEFT JOIN ingredient_usage ON ingredient_usage.recipe_step_id = recipe_step.id
       LEFT JOIN ingredient ON ingredient.id = ingredient_usage.ingredient_id
       LEFT JOIN ingredient_alias ON ingredient_alias.id = ingredient_usage.ingredient_alias_id
       LEFT JOIN unit ON unit.id = ingredient_usage.unit_id
       WHERE recipe.deleted_at IS NULL AND recipe.tenant_id = $1 AND recipe.public_id = $2
       GROUP BY recipe_step.id
       ORDER BY recipe_step.sort_order`,
      [tenantId, publicId],
    );
    return reply.send({
      steps: result.rows.map((row) => ({
        id: row.id,
        stepKey: row.step_key,
        instruction: row.instruction,
        sortOrder: row.sort_order,
        ingredients: row.ingredients,
      })),
    });
  });
  api.put('/cookbook/tenants/:tenantSlug/recipes/:publicId/draft/steps', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'recipe:update',
    );
    if (tenantId === null) return;
    const steps = (request.body as { steps?: unknown })?.steps;
    if (!Array.isArray(steps) || !steps.every(isValidStep))
      return reply
        .code(400)
        .send({ code: 'INVALID_RECIPE_STEPS', error: 'The recipe steps are invalid.' });
    if (steps.some((step: StepInput): boolean => step.includedVariantKeys !== undefined)) {
      const variantTenantId: string | null = await requireTenantPermission(
        pool,
        request,
        reply,
        tenantSlug,
        'variant:update',
      );
      if (variantTenantId === null) return;
    }
    const publicId: string = (request.params as { publicId: string }).publicId;
    const user = await currentAuthenticatedPrincipal(pool, request);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const recipe = await client.query<{
        id: string;
        draft_revision_id: string | null;
        published_revision_id: string | null;
      }>(
        'SELECT id, draft_revision_id, published_revision_id FROM ordinary_recipe AS recipe WHERE deleted_at IS NULL AND tenant_id = $1 AND public_id = $2 FOR UPDATE',
        [tenantId, publicId],
      );
      const current = recipe.rows[0];
      if (current === undefined) {
        await client.query('ROLLBACK');
        return recipeNotFound(reply);
      }
      const revisionId =
        current.draft_revision_id ??
        (await createDraftFromPublished(
          client,
          current.published_revision_id,
          user?.principal_id ?? null,
        ));
      await validateStepInput(client, tenantId, steps as StepInput[]);
      const memberships: StepMembership[] | null = await resolveStepMemberships(
        client,
        current.id,
        revisionId,
        steps as StepInput[],
      );
      if (memberships === null) throw new InvalidStepInputError();
      await client.query('DELETE FROM recipe_step WHERE recipe_revision_id = $1', [revisionId]);
      for (let index = 0; index < steps.length; index += 1) {
        const step: StepInput = steps[index] as StepInput;
        const membership: StepMembership = memberships[index]!;
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO recipe_step (recipe_revision_id, step_key, sort_order, instruction) VALUES ($1, COALESCE($4::uuid, gen_random_uuid()), $2, $3) RETURNING id`,
          [revisionId, index, step.instruction, membership.stepKey],
        );
        await saveStepMemberships(client, revisionId, inserted.rows[0]!.id, membership.variantKeys);
        if (!Array.isArray(step.ingredients)) continue;
        for (let usageIndex = 0; usageIndex < step.ingredients.length; usageIndex += 1) {
          const usage: UsageInput = step.ingredients[usageIndex]!;
          const specialKind: string =
            typeof usage.specialKind === 'string' ? usage.specialKind : '';
          const isSpecialEntry: boolean = specialKind.length > 0;
          const quantity: IngredientAmount | null = parseIngredientAmount(
            isSpecialEntry ? undefined : usage.amount,
          );
          if (quantity === null) throw new InvalidStepInputError();
          await client.query(
            `INSERT INTO ingredient_usage (recipe_step_id, usage_key, ingredient_id, ingredient_alias_id, text_override, special_kind, unit_id, amount, amount_max, amount_text, note, is_optional, sort_order)
             VALUES ($1, gen_random_uuid(), (SELECT id FROM ingredient WHERE public_id = $2),
               (SELECT ingredient_alias.id FROM ingredient_alias INNER JOIN ingredient ON ingredient.id = ingredient_alias.ingredient_id WHERE ingredient_alias.public_id = $3 AND ingredient.public_id = $2),
               $4, $5, (SELECT id FROM unit WHERE public_id = $6), $7, $8, $9, $10, $11, $12)`,
            [
              inserted.rows[0]!.id,
              !isSpecialEntry &&
              typeof usage.ingredientPublicId === 'string' &&
              usage.ingredientPublicId.length > 0
                ? usage.ingredientPublicId
                : null,
              !isSpecialEntry &&
              typeof usage.ingredientAliasPublicId === 'string' &&
              usage.ingredientAliasPublicId.length > 0
                ? usage.ingredientAliasPublicId
                : null,
              isSpecialEntry ? null : textOverride(usage.textOverride),
              isSpecialEntry ? specialKind : null,
              !isSpecialEntry &&
              typeof usage.unitPublicId === 'string' &&
              usage.unitPublicId.length > 0
                ? usage.unitPublicId
                : null,
              quantity.amount,
              quantity.amountMax,
              quantity.amountText,
              typeof usage.note === 'string' && usage.note.trim().length > 0 ? usage.note : null,
              !isSpecialEntry && usage.isOptional === true,
              usageIndex,
            ],
          );
        }
      }
      await client.query(
        'UPDATE ordinary_recipe AS recipe SET draft_revision_id = $1, updated_at = now() WHERE id = $2',
        [revisionId, current.id],
      );
      await recordRecipeContributor(client, revisionId, user?.principal_id ?? null);
      await client.query('COMMIT');
      return reply.code(204).send();
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      if (error instanceof InvalidStepInputError)
        return reply
          .code(400)
          .send({ code: 'INVALID_RECIPE_STEPS', error: 'The recipe steps are invalid.' });
      throw error;
    } finally {
      client.release();
    }
  });
  api.get('/cookbook/share-links/:token', async (request, reply) => {
    const token: string = (request.params as { token: string }).token;
    const result = await pool.query<SharedRecipeRow>(
      `SELECT ${recipeImageSql('revision')}, recipe.public_id, tenant.slug AS tenant_slug, recipe.slug, revision.title, revision.summary, revision.id AS revision_id,
        tenant.display_name AS cookbook_name, revision.version, ${recipeFactsSql('revision')},
        ${recipeCreatorDisplayNameSql()} AS creator_display_name,
        ${recipeContributorsSql()} AS contributors
       FROM ordinary_recipe AS recipe
       INNER JOIN tenant ON tenant.id = recipe.tenant_id
       INNER JOIN recipe_revision AS revision ON revision.id = recipe.published_revision_id
       WHERE tenant.disabled_at IS NULL AND NOT tenant.name_reset_required AND recipe.deleted_at IS NULL
         AND ${activeRecipeShareLinkSql('$1')}`,
      [tokenHash(token)],
    );
    const recipe = result.rows[0];
    if (recipe === undefined) return recipeNotFound(reply);
    const variants = await pool.query<VariantRow>(
      `SELECT id, variant_key, name, slug, is_default, is_visible, ${variantFactsSql('recipe_variant')} FROM recipe_variant WHERE recipe_revision_id = $1 AND (is_visible OR is_default) ORDER BY name`,
      [recipe.revision_id],
    );
    const selectedVariant: VariantRow | undefined = variants.rows.find(
      (variant: VariantRow): boolean => variant.is_default,
    );
    if (selectedVariant === undefined) return recipeNotFound(reply);
    const steps = await pool.query<SharedRecipeStepRow>(
      `SELECT recipe_step.id AS public_id, recipe_step.sort_order, recipe_step.instruction
       FROM recipe_step
       INNER JOIN recipe_variant_step_override AS membership ON membership.step_id = recipe_step.id
       INNER JOIN recipe_variant AS variant ON variant.id = membership.variant_id
       WHERE recipe_step.recipe_revision_id = $1 AND variant.variant_key = $2 AND membership.state = 'INCLUDE'
       ORDER BY recipe_step.sort_order ASC`,
      [recipe.revision_id, selectedVariant.variant_key],
    );
    const ingredientUsages = await pool.query<SharedIngredientUsageRow>(
      `SELECT recipe_step.id AS step_public_id, ingredient_usage.sort_order, ingredient_usage.amount::text,
        ingredient_usage.amount_max::text, ingredient_usage.amount_text,
        unit.public_id AS unit_public_id, unit.symbol AS unit_symbol,
        unit.localization_key AS unit_localization_key, ingredient.public_id AS ingredient_public_id,
        ${unitTranslationsSql()} AS unit_translations,
        COALESCE(ingredient_alias.alias, ingredient.canonical_name, ingredient_usage.text_override) AS ingredient_name,
        (ingredient_usage.ingredient_id IS NOT NULL) AS is_catalog_ingredient,
        ingredient_usage.special_kind, ingredient_usage.note, ingredient_usage.is_optional
       FROM ingredient_usage
       INNER JOIN recipe_step ON recipe_step.id = ingredient_usage.recipe_step_id
       LEFT JOIN ingredient ON ingredient.id = ingredient_usage.ingredient_id
       LEFT JOIN ingredient_alias ON ingredient_alias.id = ingredient_usage.ingredient_alias_id
       LEFT JOIN unit ON unit.id = ingredient_usage.unit_id
       WHERE recipe_step.id = ANY($1::uuid[])
       ORDER BY recipe_step.sort_order ASC, ingredient_usage.sort_order ASC`,
      [steps.rows.map((step: SharedRecipeStepRow): string => step.public_id)],
    );
    return reply.send({
      image_url:
        recipe.image_url === null
          ? null
          : `${recipe.image_url}?shareToken=${encodeURIComponent(token)}`,
      public_id: recipe.public_id,
      tenant_slug: recipe.tenant_slug,
      cookbook_name: recipe.cookbook_name,
      version: recipe.version,
      slug: recipe.slug,
      title: recipe.title,
      summary: recipe.summary,
      metadata: recipe.metadata,
      diet: recipe.diet,
      createdAt: recipe.createdAt,
      updatedAt: recipe.updatedAt,
      creator_display_name: recipe.creator_display_name,
      contributors: recipe.contributors,
      can_edit: false,
      can_share: false,
      selectedVariant: selectedVariant.slug,
      variants: [
        {
          variant_key: selectedVariant.variant_key,
          name: selectedVariant.name,
          slug: selectedVariant.slug,
          is_default: selectedVariant.is_default,
          is_visible: selectedVariant.is_visible,
          metadata: selectedVariant.metadata,
          diet: selectedVariant.diet,
        },
      ],
      steps: steps.rows.map((step: SharedRecipeStepRow) => ({
        ...step,
        ingredients: ingredientUsages.rows
          .filter(
            (usage: SharedIngredientUsageRow): boolean => usage.step_public_id === step.public_id,
          )
          .map(({ step_public_id: _stepPublicId, ...usage }: SharedIngredientUsageRow) => usage),
      })),
    });
  });

  api.get('/cookbook/tenants/:tenantSlug/recipe-policy', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'tenant:manage',
    );
    if (tenantId === null) return;
    const policy = await pool.query<{
      recipe_retention_days: number;
      default_recipe_visibility: RecipeVisibility;
      default_recipe_discoverability: RecipeDiscoverability;
      show_on_start_page: boolean;
      frontpage_recipe_count: number;
      frontpage_heading: string | null;
      description: string | null;
    }>(
      'SELECT recipe_retention_days, default_recipe_visibility, default_recipe_discoverability, show_on_start_page, frontpage_recipe_count, frontpage_heading, description FROM tenant WHERE id = $1',
      [tenantId],
    );
    return reply.send({
      recipeRetentionDays: policy.rows[0]!.recipe_retention_days,
      defaultVisibility: policy.rows[0]!.default_recipe_visibility,
      defaultDiscoverability: policy.rows[0]!.default_recipe_discoverability,
      showOnStartPage: policy.rows[0]!.show_on_start_page,
      frontpageRecipeCount: policy.rows[0]!.frontpage_recipe_count,
      frontpageHeading: policy.rows[0]!.frontpage_heading,
      description: policy.rows[0]!.description,
    });
  });

  api.patch('/cookbook/tenants/:tenantSlug/recipe-policy', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'tenant:manage',
    );
    if (tenantId === null) return;
    const body = request.body as Record<string, unknown>;
    const retentionDays: unknown = body.recipeRetentionDays;
    const visibility = body.defaultVisibility;
    const discoverability = body.defaultDiscoverability;
    const showOnStartPage = body.showOnStartPage;
    const frontpageRecipeCount = body.frontpageRecipeCount;
    const frontpageHeading = body.frontpageHeading;
    const description = body.description;
    if (
      (retentionDays !== undefined &&
        (typeof retentionDays !== 'number' ||
          !Number.isInteger(retentionDays) ||
          retentionDays < 1 ||
          retentionDays > 36500)) ||
      (visibility !== 'PRIVATE' && visibility !== 'MEMBERS_ONLY' && visibility !== 'PUBLIC') ||
      (discoverability !== 'DISCOVERABLE' && discoverability !== 'UNLISTED') ||
      typeof showOnStartPage !== 'boolean' ||
      typeof frontpageRecipeCount !== 'number' ||
      !Number.isSafeInteger(frontpageRecipeCount) ||
      frontpageRecipeCount < 1 ||
      frontpageRecipeCount > 100 ||
      (frontpageHeading !== null &&
        (typeof frontpageHeading !== 'string' ||
          frontpageHeading.trim().length === 0 ||
          frontpageHeading.length > 80)) ||
      (description !== null &&
        (typeof description !== 'string' ||
          description.trim().length === 0 ||
          description.length > 280))
    )
      return reply
        .code(400)
        .send({ code: 'INVALID_RECIPE_POLICY', error: 'The recipe policy is invalid.' });
    await pool.query(
      'UPDATE tenant SET default_recipe_visibility = $1, default_recipe_discoverability = $2, show_on_start_page = $3, frontpage_recipe_count = $4, frontpage_heading = $5, description = $6, recipe_retention_days = COALESCE($8, recipe_retention_days), updated_at = now() WHERE id = $7',
      [
        visibility,
        discoverability,
        showOnStartPage,
        frontpageRecipeCount,
        frontpageHeading,
        description,
        tenantId,
        retentionDays ?? null,
      ],
    );
    return reply.code(204).send();
  });

  api.get('/cookbook/tenants/:tenantSlug/drafts', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantAnyPermission(
      pool,
      request,
      reply,
      tenantSlug,
      ['recipe:create', 'recipe:update'],
    );
    if (tenantId === null) return;
    const user = await currentAuthenticatedPrincipal(pool, request);
    const drafts = await pool.query<DraftRow>(
      draftSelectSql('recipe.draft_revision_id IS NOT NULL'),
      [tenantId, user?.principal_id ?? null],
    );
    return reply.send({ recipes: drafts.rows.map(draftResponse) });
  });

  api.get('/cookbook/tenants/:tenantSlug/recipes', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'recipe:update',
    );
    if (tenantId === null) return;
    const query = request.query as { page?: unknown; filter?: unknown };
    const page: number = parseManagedRecipePage(query.page);
    const filter: string = parseManagedRecipeFilter(query.filter);
    const recipeCount = await pool.query<ManagedRecipeCountRow>(
      `SELECT count(*)::integer AS total_recipes
       FROM ordinary_recipe AS recipe
       INNER JOIN recipe_revision ON recipe_revision.id = recipe.published_revision_id
       WHERE recipe.deleted_at IS NULL AND recipe.tenant_id = $1
         AND recipe_revision_search_match_rank(recipe_revision.id, recipe_revision.title, recipe_revision.summary, $2) < 5`,
      [tenantId, filter],
    );
    const totalRecipes: number = recipeCount.rows[0]?.total_recipes ?? 0;
    const totalPages: number = Math.ceil(totalRecipes / managedRecipePageSize);
    const resolvedPage: number = Math.min(page, Math.max(totalPages, 1));
    const recipes = await pool.query<ManagedRecipeRow>(
      `SELECT recipe.public_id, recipe.slug, recipe_revision.title, recipe_revision.summary, ${recipeImageSql('recipe_revision')}, ${defaultVariantDietSql('recipe_revision')} AS diet,
         COALESCE(array_agg(category.public_id ORDER BY category.name) FILTER (WHERE category.public_id IS NOT NULL), '{}') AS category_public_ids
       FROM ordinary_recipe AS recipe
       INNER JOIN recipe_revision ON recipe_revision.id = recipe.published_revision_id
       LEFT JOIN recipe_revision_category ON recipe_revision_category.recipe_revision_id = recipe_revision.id
       LEFT JOIN category ON category.id = recipe_revision_category.category_id
       WHERE recipe.deleted_at IS NULL AND recipe.tenant_id = $1
         AND recipe_revision_search_match_rank(recipe_revision.id, recipe_revision.title, recipe_revision.summary, $2) < 5
       GROUP BY recipe.created_at, recipe.updated_at, recipe.visibility_override, recipe.discoverability_override, recipe.is_featured, recipe.published_revision_id, recipe.draft_revision_id, recipe.tenant_id, recipe.id, recipe.public_id, recipe.slug, recipe_revision.id, recipe_revision.title, recipe_revision.summary
       ORDER BY
        recipe_revision_search_match_rank(recipe_revision.id, recipe_revision.title, recipe_revision.summary, $2),
         lower(recipe_revision.title),
         recipe_revision.title,
         recipe.public_id
       LIMIT $3 OFFSET $4`,
      [tenantId, filter, managedRecipePageSize, (resolvedPage - 1) * managedRecipePageSize],
    );
    return reply.send({
      recipes: recipes.rows,
      page: resolvedPage,
      pageSize: managedRecipePageSize,
      totalPages,
      totalRecipes,
    });
  });

  api.post('/cookbook/tenants/:tenantSlug/recipes', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'recipe:create',
    );
    if (tenantId === null) return;
    const input: RecipeCreateInput | null = parseRecipeCreateInput(request.body);
    if (input === null) return invalidRecipe(reply);
    if (input.visibilityOverride !== null || input.discoverabilityOverride !== null) {
      const visibilityTenantId: string | null = await requireTenantPermission(
        pool,
        request,
        reply,
        tenantSlug,
        'recipe:visibility-update',
      );
      if (visibilityTenantId === null) return;
    }
    const user = await currentAuthenticatedPrincipal(pool, request);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const recipe = await client.query<RecipeIdentifierRow>(
        `INSERT INTO ordinary_recipe (tenant_id, lineage_public_id, slug, visibility_override, discoverability_override, is_featured)
         VALUES ($1, gen_random_uuid(), $2, $3, $4, $5) RETURNING id, public_id`,
        [
          tenantId,
          input.slug,
          input.visibilityOverride,
          input.discoverabilityOverride,
          input.isFeatured,
        ],
      );
      const created: RecipeIdentifierRow = recipe.rows[0]!;
      const revision = await client.query<{ id: string }>(
        `INSERT INTO recipe_revision (recipe_id, revision_no, status, title, summary, created_by_principal_id)
         VALUES ($1, 1, 'DRAFT', $2, $3, $4) RETURNING id`,
        [created.id, input.title, input.summary, user?.principal_id ?? null],
      );
      await createDefaultVariant(client, revision.rows[0]!.id);
      if (input.nameAliases !== undefined)
        await replaceRecipeNameAliases(client, revision.rows[0]!.id, input.nameAliases);
      await saveRecipeFacts(client, revision.rows[0]!.id, input);
      await recordRecipeContributor(client, revision.rows[0]!.id, user?.principal_id ?? null);
      await replaceCategories(client, revision.rows[0]!.id, tenantId, input.categoryPublicIds);
      await client.query(
        'UPDATE ordinary_recipe AS recipe SET draft_revision_id = $1 WHERE id = $2',
        [revision.rows[0]!.id, created.id],
      );
      await client.query('COMMIT');
      return reply
        .code(201)
        .send(
          draftResponse(
            (await draftForRecipe(pool, tenantId, user?.principal_id ?? null, created.public_id))!,
          ),
        );
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      if (isUniqueViolation(error))
        return reply
          .code(409)
          .send({ code: 'RECIPE_CONFLICT', error: 'The recipe URL name is already in use.' });
      if (error instanceof InvalidCategoryError) return invalidCategories(reply);
      throw error;
    } finally {
      client.release();
    }
  });

  api.get('/cookbook/tenants/:tenantSlug/recipes/:publicId/draft', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'recipe:update',
    );
    if (tenantId === null) return;
    const publicId: string = (request.params as { publicId: string }).publicId;
    const user = await currentAuthenticatedPrincipal(pool, request);
    const draft: DraftRow | null = await draftForRecipe(
      pool,
      tenantId,
      user?.principal_id ?? null,
      publicId,
    );
    if (draft === null) return recipeNotFound(reply);
    return reply.send(draftResponse(draft));
  });

  api.patch('/cookbook/tenants/:tenantSlug/recipes/:publicId', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'recipe:update',
    );
    if (tenantId === null) return;
    const input: RecipeMetadataInput | null = parseRecipeMetadataInput(request.body);
    if (input === null) return invalidRecipe(reply);
    const publicId: string = (request.params as { publicId: string }).publicId;
    const user = await currentAuthenticatedPrincipal(pool, request);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const recipe = await client.query<{
        id: string;
        visibility_override: RecipeVisibility | null;
        discoverability_override: RecipeDiscoverability | null;
      }>(
        'SELECT id, visibility_override, discoverability_override FROM ordinary_recipe AS recipe WHERE deleted_at IS NULL AND tenant_id = $1 AND public_id = $2 FOR UPDATE',
        [tenantId, publicId],
      );
      const current = recipe.rows[0];
      if (current === undefined) {
        await client.query('ROLLBACK');
        return recipeNotFound(reply);
      }
      if (
        current.visibility_override !== input.visibilityOverride ||
        current.discoverability_override !== input.discoverabilityOverride
      ) {
        const visibilityTenantId: string | null = await requireTenantPermission(
          pool,
          request,
          reply,
          tenantSlug,
          'recipe:visibility-update',
        );
        if (visibilityTenantId === null) {
          await client.query('ROLLBACK');
          return;
        }
      }
      await client.query(
        'UPDATE ordinary_recipe AS recipe SET slug = $1, visibility_override = $2, discoverability_override = $3, is_featured = $4, updated_at = now() WHERE id = $5',
        [
          input.slug,
          input.visibilityOverride,
          input.discoverabilityOverride,
          input.isFeatured,
          current.id,
        ],
      );
      await client.query('COMMIT');
      return reply.send(
        draftResponse(
          (await draftForRecipe(pool, tenantId, user?.principal_id ?? null, publicId))!,
        ),
      );
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      if (isUniqueViolation(error))
        return reply
          .code(409)
          .send({ code: 'RECIPE_CONFLICT', error: 'The recipe URL name is already in use.' });
      throw error;
    } finally {
      client.release();
    }
  });

  api.get('/cookbook/tenants/:tenantSlug/recipes/:publicId/revisions', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'recipe:revision:read',
    );
    if (tenantId === null) return;
    const publicId: string = (request.params as { publicId: string }).publicId;
    const revisions = await pool.query<RevisionListRow>(
      `SELECT revision.public_id, revision.version, revision.status, revision.published_at, revision.title
       FROM recipe_revision AS revision
       INNER JOIN ordinary_recipe AS recipe ON recipe.id = revision.recipe_id
       WHERE recipe.deleted_at IS NULL AND recipe.tenant_id = $1 AND recipe.public_id = $2 AND revision.status IN ('PUBLISHED', 'ARCHIVED')
       ORDER BY revision.version DESC`,
      [tenantId, publicId],
    );
    return reply.send({ revisions: revisions.rows.map(revisionListResponse) });
  });

  api.get(
    '/cookbook/tenants/:tenantSlug/recipes/:publicId/revisions/:revisionPublicId',
    async (request, reply) => {
      const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
      const tenantId: string | null = await requireTenantPermission(
        pool,
        request,
        reply,
        tenantSlug,
        'recipe:revision:read',
      );
      if (tenantId === null) return;
      const params = request.params as { publicId: string; revisionPublicId: string };
      const revision = await pool.query<RevisionSnapshotRow>(
        `SELECT ${recipeImageSql('revision')}, revision.public_id, revision.version, revision.status, revision.published_at, revision.title, revision.summary, ${recipeNameAliasesSql('revision')} AS name_aliases, ${recipeFactsSql('revision')}
         FROM recipe_revision AS revision
         INNER JOIN ordinary_recipe AS recipe ON recipe.id = revision.recipe_id
         WHERE recipe.deleted_at IS NULL AND recipe.tenant_id = $1 AND recipe.public_id = $2 AND revision.public_id = $3
           AND revision.status IN ('PUBLISHED', 'ARCHIVED')`,
        [tenantId, params.publicId, params.revisionPublicId],
      );
      const snapshot = revision.rows[0];
      if (snapshot === undefined) return recipeNotFound(reply);
      const [categories, steps, variants] = await Promise.all([
        pool.query<{ public_id: string; name: string }>(
          `SELECT category.public_id, category.name FROM recipe_revision_category AS assignment
           INNER JOIN category ON category.id = assignment.category_id
           INNER JOIN recipe_revision ON recipe_revision.id = assignment.recipe_revision_id
           WHERE recipe_revision.public_id = $1 ORDER BY category.name`,
          [params.revisionPublicId],
        ),
        pool.query<RevisionStepRow>(
          `SELECT step.step_key, step.sort_order, step.instruction,
             COALESCE(json_agg(json_build_object('usageKey', usage.usage_key, 'ingredientName', COALESCE(ingredient_alias.alias, ingredient.canonical_name),
               'textOverride', usage.text_override, 'specialKind', usage.special_kind, 'amount', usage.amount::text,
               'amountMax', usage.amount_max::text, 'amountText', usage.amount_text,
               'unitSymbol', unit.symbol, 'note', usage.note, 'isOptional', usage.is_optional, 'sortOrder', usage.sort_order)
               ORDER BY usage.sort_order) FILTER (WHERE usage.id IS NOT NULL), '[]') AS ingredients
           FROM recipe_step AS step
           LEFT JOIN ingredient_usage AS usage ON usage.recipe_step_id = step.id
           LEFT JOIN ingredient ON ingredient.id = usage.ingredient_id
           LEFT JOIN ingredient_alias ON ingredient_alias.id = usage.ingredient_alias_id
           LEFT JOIN unit ON unit.id = usage.unit_id
           INNER JOIN recipe_revision ON recipe_revision.id = step.recipe_revision_id
           WHERE recipe_revision.public_id = $1
           GROUP BY step.id ORDER BY step.sort_order`,
          [params.revisionPublicId],
        ),
        pool.query<RevisionVariantRow>(
          `SELECT variant.variant_key, variant.name, variant.slug, variant.is_default, variant.is_visible, ${variantFactsSql('variant')},
             COALESCE(array_agg(step.step_key ORDER BY step.sort_order) FILTER (WHERE step.step_key IS NOT NULL), '{}') AS included_step_keys
           FROM recipe_variant AS variant
           LEFT JOIN recipe_variant_step_override AS override ON override.variant_id = variant.id
           LEFT JOIN recipe_step AS step ON step.id = override.step_id
           INNER JOIN recipe_revision ON recipe_revision.id = variant.recipe_revision_id
           WHERE recipe_revision.public_id = $1
           GROUP BY variant.id ORDER BY variant.name`,
          [params.revisionPublicId],
        ),
      ]);
      return reply.send({
        ...revisionSnapshotResponse(snapshot),
        categories: categories.rows.map((category: { public_id: string; name: string }) => ({
          publicId: category.public_id,
          name: category.name,
        })),
        steps: steps.rows.map((step: RevisionStepRow) => ({
          stepKey: step.step_key,
          sortOrder: step.sort_order,
          instruction: step.instruction,
          ingredients: step.ingredients,
        })),
        variants: variants.rows.map((variant: RevisionVariantRow) => ({
          variantKey: variant.variant_key,
          name: variant.name,
          slug: variant.slug,
          isDefault: variant.is_default,
          isVisible: variant.is_visible,
          metadata: variant.metadata,
          diet: variant.diet,
          includedStepKeys: variant.included_step_keys,
        })),
      });
    },
  );

  api.patch('/cookbook/tenants/:tenantSlug/recipes/:publicId/draft', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'recipe:update',
    );
    if (tenantId === null) return;
    const input: RecipeDraftInput | null = parseRecipeDraftInput(request.body);
    if (input === null) return invalidRecipe(reply);
    const publicId: string = (request.params as { publicId: string }).publicId;
    const user = await currentAuthenticatedPrincipal(pool, request);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const recipe = await client.query<{
        id: string;
        draft_revision_id: string | null;
        published_revision_id: string | null;
      }>(
        'SELECT id, draft_revision_id, published_revision_id FROM ordinary_recipe AS recipe WHERE deleted_at IS NULL AND tenant_id = $1 AND public_id = $2 FOR UPDATE',
        [tenantId, publicId],
      );
      const current = recipe.rows[0];
      if (current === undefined) {
        await client.query('ROLLBACK');
        return recipeNotFound(reply);
      }
      const draftId: string =
        current.draft_revision_id ??
        (await createDraftFromPublished(
          client,
          current.published_revision_id,
          user?.principal_id ?? null,
        ));
      await client.query(`UPDATE recipe_revision SET title = $1, summary = $2 WHERE id = $3`, [
        input.title,
        input.summary,
        draftId,
      ]);
      if (input.nameAliases !== undefined)
        await replaceRecipeNameAliases(client, draftId, input.nameAliases);
      await saveRecipeFacts(client, draftId, input);
      await replaceCategories(client, draftId, tenantId, input.categoryPublicIds);
      await client.query(
        'UPDATE ordinary_recipe AS recipe SET draft_revision_id = $1, updated_at = now() WHERE id = $2',
        [draftId, current.id],
      );
      await recordRecipeContributor(client, draftId, user?.principal_id ?? null);
      await client.query('COMMIT');
      return reply.send(
        draftResponse(
          (await draftForRecipe(pool, tenantId, user?.principal_id ?? null, publicId))!,
        ),
      );
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      if (isUniqueViolation(error))
        return reply
          .code(409)
          .send({ code: 'RECIPE_CONFLICT', error: 'The recipe URL name is already in use.' });
      if (error instanceof InvalidCategoryError) return invalidCategories(reply);
      throw error;
    } finally {
      client.release();
    }
  });

  api.get(
    '/cookbook/tenants/:tenantSlug/recipes/:publicId/draft/variants',
    async (request, reply) => {
      const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
      const tenantId: string | null = await requireTenantPermission(
        pool,
        request,
        reply,
        tenantSlug,
        'variant:read',
      );
      if (tenantId === null) return;
      const publicId: string = (request.params as { publicId: string }).publicId;
      const revisionId: string | null = await currentRevisionId(pool, tenantId, publicId);
      if (revisionId === null) return recipeNotFound(reply);
      return reply.send({ variants: await variantsForRevision(pool, revisionId) });
    },
  );

  api.post(
    '/cookbook/tenants/:tenantSlug/recipes/:publicId/draft/variants',
    async (request, reply) => {
      const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
      const tenantId: string | null = await requireTenantPermission(
        pool,
        request,
        reply,
        tenantSlug,
        'variant:create',
      );
      if (tenantId === null) return;
      const input: VariantInput | null = parseVariantInput(request.body);
      if (input === null) return invalidVariant(reply);
      const publicId: string = (request.params as { publicId: string }).publicId;
      const user = await currentAuthenticatedPrincipal(pool, request);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const draftId: string | null = await ensureDraft(
          client,
          tenantId,
          publicId,
          user?.principal_id ?? null,
        );
        if (draftId === null) {
          await client.query('ROLLBACK');
          return recipeNotFound(reply);
        }
        const sourceDefault: QueryResult<{ id: string }> = await client.query<{ id: string }>(
          'SELECT id FROM recipe_variant WHERE recipe_revision_id = $1 AND is_default',
          [draftId],
        );
        const sourceDefaultId: string | undefined = sourceDefault.rows[0]?.id;
        if (sourceDefaultId === undefined) throw new InvalidVariantInputError();
        if (input.isDefault)
          await client.query(
            'UPDATE recipe_variant SET is_default = false WHERE recipe_revision_id = $1',
            [draftId],
          );
        const inserted: QueryResult<{ id: string; variant_key: string }> = await client.query<{
          id: string;
          variant_key: string;
        }>(
          `INSERT INTO recipe_variant (
             recipe_revision_id, variant_key, name, slug, is_default, is_visible,
             difficulty, total_minutes, active_minutes, kcal, servings, utensils, diet
           )
           SELECT $1, gen_random_uuid(), $2, $3, $4, $5,
             difficulty, total_minutes, active_minutes, kcal, servings, utensils, diet
           FROM recipe_variant WHERE id = $6
           RETURNING id, variant_key`,
          [draftId, input.name, input.slug, input.isDefault, input.isVisible, sourceDefaultId],
        );
        await saveRecipeFacts(client, draftId, input, inserted.rows[0]!.id);
        await client.query(
          `INSERT INTO recipe_variant_step_override (variant_id, step_id, state)
           SELECT $1, step_id, state FROM recipe_variant_step_override WHERE variant_id = $2`,
          [inserted.rows[0]!.id, sourceDefaultId],
        );
        await client.query('COMMIT');
        return reply.code(201).send({ variantKey: inserted.rows[0]!.variant_key });
      } catch (error: unknown) {
        await client.query('ROLLBACK');
        if (error instanceof InvalidVariantInputError) return invalidVariant(reply);
        if (isUniqueViolation(error)) return variantConflict(reply);
        throw error;
      } finally {
        client.release();
      }
    },
  );

  api.put(
    '/cookbook/tenants/:tenantSlug/recipes/:publicId/draft/variants/:variantKey',
    async (request, reply) => {
      const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
      const tenantId: string | null = await requireTenantPermission(
        pool,
        request,
        reply,
        tenantSlug,
        'variant:update',
      );
      if (tenantId === null) return;
      const input: VariantInput | null = parseVariantInput(request.body);
      if (input === null) return invalidVariant(reply);
      const params = request.params as { publicId: string; variantKey: string };
      const user = await currentAuthenticatedPrincipal(pool, request);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const draftId: string | null = await ensureDraft(
          client,
          tenantId,
          params.publicId,
          user?.principal_id ?? null,
        );
        if (draftId === null) {
          await client.query('ROLLBACK');
          return recipeNotFound(reply);
        }
        const variantId: string | null = await variantIdForKey(client, draftId, params.variantKey);
        if (variantId === null) throw new InvalidVariantInputError();
        const current = await client.query<{ is_default: boolean }>(
          'SELECT is_default FROM recipe_variant WHERE id = $1',
          [variantId],
        );
        if (current.rows[0]!.is_default && !input.isDefault) throw new InvalidVariantInputError();
        if (input.isDefault)
          await client.query(
            'UPDATE recipe_variant SET is_default = false WHERE recipe_revision_id = $1',
            [draftId],
          );
        await client.query(
          'UPDATE recipe_variant SET name = $1, slug = $2, is_default = $3, is_visible = $4 WHERE id = $5',
          [input.name, input.slug, input.isDefault, input.isVisible, variantId],
        );
        await saveRecipeFacts(client, draftId, input, variantId);
        await client.query('COMMIT');
        return reply.code(204).send();
      } catch (error: unknown) {
        await client.query('ROLLBACK');
        if (error instanceof InvalidVariantInputError) return invalidVariant(reply);
        if (isUniqueViolation(error)) return variantConflict(reply);
        throw error;
      } finally {
        client.release();
      }
    },
  );

  api.put(
    '/cookbook/tenants/:tenantSlug/recipes/:publicId/draft/variants/:variantKey/step-overrides',
    async (request, reply) => {
      const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
      const tenantId: string | null = await requireTenantPermission(
        pool,
        request,
        reply,
        tenantSlug,
        'variant:update',
      );
      if (tenantId === null) return;
      const overrides: unknown = (request.body as { overrides?: unknown })?.overrides;
      if (!Array.isArray(overrides) || !overrides.every(isValidVariantOverride))
        return invalidVariant(reply);
      const params = request.params as { publicId: string; variantKey: string };
      const user = await currentAuthenticatedPrincipal(pool, request);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const draftId: string | null = await ensureDraft(
          client,
          tenantId,
          params.publicId,
          user?.principal_id ?? null,
        );
        if (draftId === null) {
          await client.query('ROLLBACK');
          return recipeNotFound(reply);
        }
        const variantId: string | null = await variantIdForKey(client, draftId, params.variantKey);
        const inputValues = overrides as VariantOverrideInput[];
        const stepMappings = await client.query<{ source_id: string; target_id: string }>(
          `SELECT source.id AS source_id, target.id AS target_id
           FROM recipe_step AS source
           INNER JOIN recipe_step AS target ON target.step_key = source.step_key
           WHERE source.id = ANY($1::uuid[]) AND target.recipe_revision_id = $2`,
          [inputValues.map((override: VariantOverrideInput): string => override.stepId), draftId],
        );
        const targetStepIdBySourceId: Map<string, string> = new Map(
          stepMappings.rows.map(
            (mapping: { source_id: string; target_id: string }): [string, string] => [
              mapping.source_id,
              mapping.target_id,
            ],
          ),
        );
        const values: VariantOverrideInput[] = inputValues.map(
          (override: VariantOverrideInput): VariantOverrideInput => ({
            ...override,
            stepId: targetStepIdBySourceId.get(override.stepId) ?? override.stepId,
          }),
        );
        const distinctStepIds: string[] = [
          ...new Set(values.map((override: VariantOverrideInput): string => override.stepId)),
        ];
        const steps = await client.query<{ count: string }>(
          'SELECT count(*) FROM recipe_step WHERE recipe_revision_id = $1 AND id = ANY($2::uuid[])',
          [draftId, distinctStepIds],
        );
        if (
          variantId === null ||
          Number(steps.rows[0]?.count ?? '0') !== distinctStepIds.length ||
          distinctStepIds.length !== values.length
        )
          throw new InvalidVariantInputError();
        await client.query('DELETE FROM recipe_variant_step_override WHERE variant_id = $1', [
          variantId,
        ]);
        for (const override of values)
          await client.query(
            'INSERT INTO recipe_variant_step_override (variant_id, step_id, state) VALUES ($1, $2, $3)',
            [variantId, override.stepId, override.state],
          );
        await client.query('COMMIT');
        return reply.code(204).send();
      } catch (error: unknown) {
        await client.query('ROLLBACK');
        if (error instanceof InvalidVariantInputError) return invalidVariant(reply);
        throw error;
      } finally {
        client.release();
      }
    },
  );

  api.delete(
    '/cookbook/tenants/:tenantSlug/recipes/:publicId/draft/variants/:variantKey',
    async (request, reply) => {
      const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
      const tenantId: string | null = await requireTenantPermission(
        pool,
        request,
        reply,
        tenantSlug,
        'variant:delete',
      );
      if (tenantId === null) return;
      const replacementDefaultVariantKey = (
        request.body as { replacementDefaultVariantKey?: unknown }
      )?.replacementDefaultVariantKey;
      const params = request.params as { publicId: string; variantKey: string };
      const user = await currentAuthenticatedPrincipal(pool, request);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const draftId: string | null = await ensureDraft(
          client,
          tenantId,
          params.publicId,
          user?.principal_id ?? null,
        );
        if (draftId === null) {
          await client.query('ROLLBACK');
          return recipeNotFound(reply);
        }
        const target = await client.query<{
          id: string;
          is_default: boolean;
        }>(
          'SELECT id, is_default FROM recipe_variant WHERE recipe_revision_id = $1 AND variant_key = $2 FOR UPDATE',
          [draftId, params.variantKey],
        );
        const variant = target.rows[0];
        if (variant === undefined) throw new InvalidVariantInputError();
        const replacementId: string | null = await variantIdForKey(
          client,
          draftId,
          typeof replacementDefaultVariantKey === 'string' ? replacementDefaultVariantKey : null,
        );
        if (variant.is_default && (replacementId === null || replacementId === variant.id))
          throw new InvalidVariantInputError();
        const directSteps = await client.query<{ exists: boolean }>(
          "SELECT EXISTS (SELECT 1 FROM recipe_variant_step_override WHERE variant_id = $1 AND state = 'INCLUDE') AS exists",
          [variant.id],
        );
        if (directSteps.rows[0]?.exists === true) throw new VariantHasStepsError();
        if (variant.is_default) {
          await client.query('UPDATE recipe_variant SET is_default = false WHERE id = $1', [
            variant.id,
          ]);
          await client.query('UPDATE recipe_variant SET is_default = true WHERE id = $1', [
            replacementId,
          ]);
        }
        await client.query('DELETE FROM recipe_variant WHERE id = $1', [variant.id]);
        await client.query('COMMIT');
        return reply.code(204).send();
      } catch (error: unknown) {
        await client.query('ROLLBACK');
        if (error instanceof InvalidVariantInputError) return invalidVariant(reply);
        if (error instanceof VariantHasStepsError)
          return reply.code(409).send({
            code: 'RECIPE_VARIANT_HAS_STEPS',
            error: 'Remove the variant from every step before deleting it.',
          });
        throw error;
      } finally {
        client.release();
      }
    },
  );

  api.post('/cookbook/tenants/:tenantSlug/recipes/:publicId/publish', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'recipe:publish',
    );
    if (tenantId === null) return;
    const publicId: string = (request.params as { publicId: string }).publicId;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const recipe = await client.query<{
        id: string;
        draft_revision_id: string | null;
        published_revision_id: string | null;
      }>(
        'SELECT id, draft_revision_id, published_revision_id FROM ordinary_recipe AS recipe WHERE deleted_at IS NULL AND tenant_id = $1 AND public_id = $2 FOR UPDATE',
        [tenantId, publicId],
      );
      const current = recipe.rows[0];
      if (current === undefined || current.draft_revision_id === null) {
        await client.query('ROLLBACK');
        return recipeNotFound(reply);
      }
      const categoryCount = await client.query<{ count: string }>(
        'SELECT count(*) FROM recipe_revision_category WHERE recipe_revision_id = $1',
        [current.draft_revision_id],
      );
      if (Number(categoryCount.rows[0]?.count ?? '0') === 0) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          code: 'PUBLISH_CATEGORY_REQUIRED',
          error: 'A published recipe needs at least one category.',
        });
      }
      if (current.published_revision_id !== null)
        await client.query("UPDATE recipe_revision SET status = 'ARCHIVED' WHERE id = $1", [
          current.published_revision_id,
        ]);
      await client.query(
        `UPDATE recipe_revision SET status = 'PUBLISHED', published_at = now(),
          version = COALESCE((SELECT max(version) + 1 FROM recipe_revision WHERE recipe_id = $1 AND status IN ('PUBLISHED', 'ARCHIVED')), 1)
         WHERE id = $2`,
        [current.id, current.draft_revision_id],
      );
      await client.query(
        'UPDATE ordinary_recipe AS recipe SET published_revision_id = $1, draft_revision_id = NULL, updated_at = now() WHERE id = $2',
        [current.draft_revision_id, current.id],
      );
      const removedImageKeys: string[] = await pruneRecipeImageHistory(client, current.id);
      await client.query('COMMIT');
      try {
        await removeRecipeImageFiles(recipeMediaDirectory(), removedImageKeys);
      } catch (error: unknown) {
        request.log.error(error);
      }
      const user = await currentAuthenticatedPrincipal(pool, request);
      return reply.send(
        draftResponse(
          (await draftForRecipe(pool, tenantId, user?.principal_id ?? null, publicId))!,
        ),
      );
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });

  api.post(
    '/cookbook/tenants/:tenantSlug/recipes/:publicId/share-links',
    async (request, reply) => {
      const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
      const tenantId: string | null = await requireTenantPermission(
        pool,
        request,
        reply,
        tenantSlug,
        'recipe:visibility-update',
      );
      if (tenantId === null) return;
      const publicId: string = (request.params as { publicId: string }).publicId;
      const user = await currentAuthenticatedPrincipal(pool, request);
      const recipe = await pool.query<{ id: string }>(
        'SELECT id FROM ordinary_recipe AS recipe WHERE deleted_at IS NULL AND tenant_id = $1 AND public_id = $2 AND published_revision_id IS NOT NULL',
        [tenantId, publicId],
      );
      if (recipe.rows[0] === undefined)
        return reply.code(409).send({
          code: 'RECIPE_NOT_PUBLISHED',
          error: 'Only published recipes can be shared.',
        });
      const shareLinkInput: ShareLinkInput | null = parseShareLinkInput(request.body);
      if (shareLinkInput === null)
        return reply.code(400).send({
          code: 'INVALID_SHARE_LINK',
          error: 'The share link is invalid.',
        });
      const token: string = randomBytes(32).toString('base64url');
      await pool.query(
        'INSERT INTO recipe_share_link (recipe_id, name, token, token_hash, created_by_principal_id, expires_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [
          recipe.rows[0].id,
          shareLinkInput.name,
          token,
          tokenHash(token),
          user?.principal_id ?? null,
          shareLinkInput.expiresAt,
        ],
      );
      return reply.code(201).send({ token, path: `/shared/recipes/${token}` });
    },
  );

  api.get('/cookbook/tenants/:tenantSlug/recipes/:publicId/share-links', async (request, reply) => {
    const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
    const tenantId: string | null = await requireTenantPermission(
      pool,
      request,
      reply,
      tenantSlug,
      'recipe:visibility-update',
    );
    if (tenantId === null) return;
    const publicId: string = (request.params as { publicId: string }).publicId;
    const links = await pool.query<{
      id: string;
      name: string | null;
      token: string;
      created_at: Date;
      expires_at: Date | null;
    }>(
      `SELECT recipe_share_link.id, recipe_share_link.name, recipe_share_link.token, recipe_share_link.created_at, recipe_share_link.expires_at
       FROM recipe_share_link
       INNER JOIN ordinary_recipe AS recipe ON recipe.id = recipe_share_link.recipe_id
       WHERE recipe.deleted_at IS NULL AND recipe.tenant_id = $1 AND recipe.public_id = $2
         AND recipe_share_link.revoked_at IS NULL
         AND (recipe_share_link.expires_at IS NULL OR recipe_share_link.expires_at > now())
       ORDER BY recipe_share_link.created_at DESC`,
      [tenantId, publicId],
    );
    return reply.send({
      shareLinks: links.rows.map((link) => ({
        id: link.id,
        name: link.name,
        path: `/shared/recipes/${link.token}`,
        createdAt: link.created_at.toISOString(),
        expiresAt: link.expires_at?.toISOString() ?? null,
      })),
    });
  });

  api.delete(
    '/cookbook/tenants/:tenantSlug/recipes/:publicId/share-links/:shareLinkId',
    async (request, reply) => {
      const tenantSlug: string = (request.params as { tenantSlug: string }).tenantSlug;
      const tenantId: string | null = await requireTenantPermission(
        pool,
        request,
        reply,
        tenantSlug,
        'recipe:visibility-update',
      );
      if (tenantId === null) return;
      const parameters = request.params as { publicId: string; shareLinkId: string };
      const result = await pool.query(
        `UPDATE recipe_share_link SET revoked_at = now()
         FROM ordinary_recipe AS recipe
         WHERE recipe_share_link.recipe_id = recipe.id
           AND recipe.tenant_id = $1 AND recipe.public_id = $2
           AND recipe_share_link.id = $3 AND recipe_share_link.revoked_at IS NULL`,
        [tenantId, parameters.publicId, parameters.shareLinkId],
      );
      if (result.rowCount === 0)
        return reply
          .code(404)
          .send({ code: 'SHARE_LINK_NOT_FOUND', error: 'The share link was not found.' });
      return reply.code(204).send();
    },
  );
}

interface StepInput {
  id?: string;
  includedVariantKeys?: string[];
  instruction: string;
  ingredients: UsageInput[];
}
interface UsageInput {
  ingredientPublicId?: string;
  ingredientAliasPublicId?: string;
  textOverride?: string;
  specialKind?: string;
  amount?: string;
  unitPublicId?: string;
  note?: string;
  isOptional?: boolean;
}
interface VariantOverrideInput {
  stepId: string;
  state: 'INCLUDE';
}
function isValidStep(value: unknown): value is StepInput {
  if (typeof value !== 'object' || value === null) return false;
  const step = value as StepInput;
  return (
    (step.id === undefined || (typeof step.id === 'string' && uuidPattern.test(step.id))) &&
    (step.includedVariantKeys === undefined ||
      (Array.isArray(step.includedVariantKeys) &&
        step.includedVariantKeys.every(
          (key: unknown): boolean => typeof key === 'string' && uuidPattern.test(key),
        ))) &&
    typeof step.instruction === 'string' &&
    step.instruction.trim().length > 0 &&
    Array.isArray(step.ingredients) &&
    step.ingredients.every((usage: unknown): boolean => {
      if (typeof usage !== 'object' || usage === null) return false;
      const candidate = usage as UsageInput;
      const specialKind: string =
        typeof candidate.specialKind === 'string' ? candidate.specialKind : '';
      const hasSpecialKind: boolean = specialKind.length > 0;
      const hasNoSpecialKind: boolean =
        candidate.specialKind === undefined || candidate.specialKind === '';
      const hasIngredient: boolean =
        typeof candidate.ingredientPublicId === 'string' && candidate.ingredientPublicId.length > 0;
      const hasIngredientAlias: boolean =
        typeof candidate.ingredientAliasPublicId === 'string' &&
        candidate.ingredientAliasPublicId.length > 0;
      const hasTextOverride: boolean =
        typeof candidate.textOverride === 'string' && candidate.textOverride.trim().length > 0;
      return (
        (hasSpecialKind ? !hasIngredient : hasIngredient !== hasTextOverride) &&
        (!hasIngredientAlias || hasIngredient) &&
        (hasSpecialKind || parseIngredientAmount(candidate.amount) !== null) &&
        (hasNoSpecialKind || (hasSpecialKind && specialKinds.has(specialKind)))
      );
    })
  );
}
function isValidVariantOverride(value: unknown): value is VariantOverrideInput {
  if (typeof value !== 'object' || value === null) return false;
  const override = value as VariantOverrideInput;
  return (
    typeof override.stepId === 'string' &&
    uuidPattern.test(override.stepId) &&
    override.state === 'INCLUDE'
  );
}
const specialKinds: ReadonlySet<string> = new Set([
  'NO_ICON',
  'REMOVE',
  'ADD',
  'INFO',
  'IMPORTANT',
  'COOK',
  'COOL',
  'HEAT',
  'WAIT',
  'WORK_STEP',
]);

function textOverride(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  return value.trim();
}
async function validateStepInput(
  client: PoolClient,
  tenantId: string,
  steps: StepInput[],
): Promise<void> {
  const usages: UsageInput[] = steps.flatMap((step: StepInput): UsageInput[] => step.ingredients);
  const ingredientIds: string[] = [
    ...new Set(
      usages
        .map((usage: UsageInput): string => usage.ingredientPublicId ?? '')
        .filter((id: string): boolean => id.length > 0),
    ),
  ];
  const unitIds: string[] = [
    ...new Set(
      usages
        .map((usage: UsageInput): string => usage.unitPublicId ?? '')
        .filter((id: string): boolean => id.length > 0),
    ),
  ];
  const aliasUsages: UsageInput[] = usages.filter(
    (usage: UsageInput): boolean =>
      typeof usage.ingredientAliasPublicId === 'string' && usage.ingredientAliasPublicId.length > 0,
  );
  const ingredients = await client.query<{ count: string }>(
    'SELECT count(*) FROM ingredient WHERE public_id = ANY($1::uuid[]) AND owner_tenant_id = $2',
    [ingredientIds, tenantId],
  );
  const units =
    unitIds.length === 0
      ? 0
      : Number(
          (
            await client.query<{ count: string }>(
              'SELECT count(*) FROM unit WHERE public_id = ANY($1::uuid[]) AND (owner_tenant_id IS NULL OR owner_tenant_id = $2)',
              [unitIds, tenantId],
            )
          ).rows[0]?.count ?? '0',
        );
  if (
    Number(ingredients.rows[0]?.count ?? '0') !== ingredientIds.length ||
    units !== unitIds.length
  )
    throw new InvalidStepInputError();
  for (const usage of aliasUsages) {
    const alias = await client.query(
      `SELECT 1 FROM ingredient_alias
       INNER JOIN ingredient ON ingredient.id = ingredient_alias.ingredient_id
       WHERE ingredient_alias.public_id = $1 AND ingredient.public_id = $2
         AND ingredient.owner_tenant_id = $3`,
      [usage.ingredientAliasPublicId, usage.ingredientPublicId, tenantId],
    );
    if (alias.rowCount !== 1) throw new InvalidStepInputError();
  }
}
class InvalidStepInputError extends Error {}
class InvalidVariantInputError extends Error {}

function parseRecipeDraftInput(value: unknown): RecipeDraftInput | null {
  if (typeof value !== 'object' || value === null) return null;
  const body = value as Record<string, unknown>;
  const title: string = typeof body.title === 'string' ? body.title.trim() : '';
  const summary =
    typeof body.summary === 'string' && body.summary.trim().length > 0 ? body.summary.trim() : null;
  const categoryPublicIds: string[] | null =
    Array.isArray(body.categoryPublicIds) &&
    body.categoryPublicIds.every((id: unknown): boolean => typeof id === 'string')
      ? [...new Set(body.categoryPublicIds)]
      : null;
  if (
    title.length === 0 ||
    title.length > 240 ||
    (summary !== null && summary.length > 2000) ||
    categoryPublicIds === null
  )
    return null;
  const nameAliases: string[] | null | undefined =
    body.nameAliases === undefined ? undefined : parseRecipeNameAliases(body.nameAliases);
  const facts: RecipeFactsInput | null = parseRecipeFactsInput(body);
  return facts === null || nameAliases === null
    ? null
    : { title, summary, categoryPublicIds, nameAliases, ...facts };
}

function parseRecipeMetadataInput(value: unknown): RecipeMetadataInput | null {
  if (typeof value !== 'object' || value === null) return null;
  const body = value as Record<string, unknown>;
  const slug: string = typeof body.slug === 'string' ? body.slug.trim() : '';
  const visibilityOverride = body.visibilityOverride;
  const discoverabilityOverride = body.discoverabilityOverride;
  if (
    !slugPattern.test(slug) ||
    (visibilityOverride !== null &&
      visibilityOverride !== 'PRIVATE' &&
      visibilityOverride !== 'MEMBERS_ONLY' &&
      visibilityOverride !== 'PUBLIC') ||
    (discoverabilityOverride !== null &&
      discoverabilityOverride !== 'DISCOVERABLE' &&
      discoverabilityOverride !== 'UNLISTED') ||
    typeof body.isFeatured !== 'boolean'
  )
    return null;
  return { slug, visibilityOverride, discoverabilityOverride, isFeatured: body.isFeatured };
}

function parseRecipeCreateInput(value: unknown): RecipeCreateInput | null {
  const draft: RecipeDraftInput | null = parseRecipeDraftInput(value);
  const metadata: RecipeMetadataInput | null = parseRecipeMetadataInput(value);
  if (draft === null || metadata === null) return null;
  return { ...draft, ...metadata };
}
function parseVariantInput(value: unknown): VariantInput | null {
  if (typeof value !== 'object' || value === null) return null;
  const body = value as Record<string, unknown>;
  const name: string = typeof body.name === 'string' ? body.name.trim() : '';
  const slug: string = typeof body.slug === 'string' ? body.slug.trim() : '';
  if (
    name.length === 0 ||
    name.length > 240 ||
    !slugPattern.test(slug) ||
    typeof body.isDefault !== 'boolean' ||
    typeof body.isVisible !== 'boolean' ||
    (body.isDefault && !body.isVisible)
  )
    return null;
  const facts: RecipeFactsInput | null = parseRecipeFactsInput(body);
  if (facts === null) return null;
  return { ...facts, name, slug, isDefault: body.isDefault, isVisible: body.isVisible };
}

async function createDraftFromPublished(
  client: PoolClient,
  publishedId: string | null,
  principalId: string | null,
): Promise<string> {
  if (publishedId === null) throw new Error('A recipe without a draft cannot be edited.');
  const revision = await client.query<{ id: string }>(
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

async function createDefaultVariant(client: PoolClient, revisionId: string): Promise<void> {
  await client.query(
    `INSERT INTO recipe_variant (recipe_revision_id, variant_key, name, slug, is_default, is_visible)
     VALUES ($1, gen_random_uuid(), 'Default', 'default', true, true)`,
    [revisionId],
  );
}

async function currentRevisionId(
  pool: Pool,
  tenantId: string,
  publicId: string,
): Promise<string | null> {
  const result = await pool.query<{ id: string }>(
    'SELECT COALESCE(draft_revision_id, published_revision_id) AS id FROM ordinary_recipe AS recipe WHERE deleted_at IS NULL AND tenant_id = $1 AND public_id = $2',
    [tenantId, publicId],
  );
  return result.rows[0]?.id ?? null;
}

export async function ensureDraft(
  client: PoolClient,
  tenantId: string,
  publicId: string,
  principalId: string | null,
): Promise<string | null> {
  const recipe = await client.query<{
    id: string;
    draft_revision_id: string | null;
    published_revision_id: string | null;
  }>(
    'SELECT id, draft_revision_id, published_revision_id FROM ordinary_recipe AS recipe WHERE deleted_at IS NULL AND tenant_id = $1 AND public_id = $2 FOR UPDATE',
    [tenantId, publicId],
  );
  const current = recipe.rows[0];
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

async function variantsForRevision(pool: Pool, revisionId: string): Promise<object[]> {
  const variants = await pool.query<VariantRow>(
    `SELECT variant.id, variant.variant_key, variant.name, variant.slug, variant.is_default, variant.is_visible, ${variantFactsSql('variant')}
     FROM recipe_variant AS variant WHERE variant.recipe_revision_id = $1 ORDER BY variant.name`,
    [revisionId],
  );
  const overrides = await pool.query<{
    variant_id: string;
    step_id: string;
    state: 'INCLUDE';
  }>(
    'SELECT variant_id, step_id, state FROM recipe_variant_step_override WHERE variant_id IN (SELECT id FROM recipe_variant WHERE recipe_revision_id = $1)',
    [revisionId],
  );
  return variants.rows.map((variant: VariantRow): object => ({
    variantKey: variant.variant_key,
    name: variant.name,
    slug: variant.slug,
    isDefault: variant.is_default,
    isVisible: variant.is_visible,
    metadata: variant.metadata,
    diet: variant.diet,
    overrides: overrides.rows
      .filter((override) => override.variant_id === variant.id)
      .map((override) => ({ stepId: override.step_id, state: override.state })),
  }));
}

async function variantIdForKey(
  client: PoolClient,
  revisionId: string,
  variantKey: string | null,
): Promise<string | null> {
  if (variantKey === null || !uuidPattern.test(variantKey)) return null;
  const result = await client.query<{ id: string }>(
    'SELECT id FROM recipe_variant WHERE recipe_revision_id = $1 AND variant_key = $2',
    [revisionId, variantKey],
  );
  return result.rows[0]?.id ?? null;
}

async function replaceCategories(
  client: PoolClient,
  revisionId: string,
  tenantId: string,
  publicIds: string[],
): Promise<void> {
  if (publicIds.length > 0) {
    const result = await client.query<{ count: string }>(
      'SELECT count(*) FROM category WHERE tenant_id = $1 AND public_id = ANY($2::uuid[])',
      [tenantId, publicIds],
    );
    if (Number(result.rows[0]?.count ?? '0') !== publicIds.length) throw new InvalidCategoryError();
  }
  await client.query('DELETE FROM recipe_revision_category WHERE recipe_revision_id = $1', [
    revisionId,
  ]);
  if (publicIds.length > 0)
    await client.query(
      `INSERT INTO recipe_revision_category (recipe_revision_id, category_id)
       SELECT $1, id FROM category WHERE tenant_id = $2 AND public_id = ANY($3::uuid[])`,
      [revisionId, tenantId, publicIds],
    );
}

async function draftForRecipe(
  pool: Pool,
  tenantId: string,
  principalId: string | null,
  publicId: string,
): Promise<DraftRow | null> {
  const result = await pool.query<DraftRow>(draftSelectSql('recipe.public_id = $3'), [
    tenantId,
    principalId,
    publicId,
  ]);
  return result.rows[0] ?? null;
}

function draftSelectSql(condition: string): string {
  return `SELECT ${recipeImageSql('revision')}, recipe.public_id, recipe.slug, revision.title, revision.summary, ${recipeNameAliasesSql('revision')} AS name_aliases, ${recipeFactsSql('revision', 'published')},
    COALESCE(array_agg(category.public_id) FILTER (WHERE category.public_id IS NOT NULL), '{}') AS category_public_ids,
    recipe.visibility_override, recipe.discoverability_override, recipe.is_featured,
    tenant.default_recipe_visibility, tenant.default_recipe_discoverability,
    EXISTS (
      SELECT 1 FROM tenant_membership_role
      INNER JOIN tenant_role_permission ON tenant_role_permission.tenant_role_id = tenant_membership_role.tenant_role_id
      WHERE tenant_membership_role.tenant_id = recipe.tenant_id
        AND tenant_membership_role.principal_id = $2
        AND tenant_role_permission.permission_code = 'recipe:visibility-update'
    ) AS can_change_visibility,
    published.version AS published_version, recipe.published_revision_id IS NOT NULL AS has_published_revision,
    recipe.draft_revision_id IS NOT NULL AS has_draft_revision
    FROM ordinary_recipe AS recipe
    INNER JOIN tenant ON tenant.id = recipe.tenant_id
    LEFT JOIN recipe_revision AS revision ON revision.id = COALESCE(recipe.draft_revision_id, recipe.published_revision_id)
    LEFT JOIN recipe_revision AS published ON published.id = recipe.published_revision_id
    LEFT JOIN recipe_revision_category AS assignment ON assignment.recipe_revision_id = revision.id
    LEFT JOIN category ON category.id = assignment.category_id
    WHERE recipe.deleted_at IS NULL AND recipe.tenant_id = $1 AND ${condition}
    GROUP BY recipe.created_at, recipe.updated_at, recipe.visibility_override, recipe.discoverability_override, recipe.is_featured, recipe.published_revision_id, recipe.draft_revision_id, recipe.tenant_id, recipe.id, recipe.public_id, recipe.slug, revision.id, revision.title, revision.summary, recipe.visibility_override, recipe.discoverability_override, recipe.is_featured, tenant.default_recipe_visibility, tenant.default_recipe_discoverability, published.id, published.version
    ORDER BY revision.title ASC`;
}

function draftResponse(row: DraftRow): object {
  return {
    image_url: row.image_url,
    metadata: row.metadata,
    diet: row.diet,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    publicId: row.public_id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    categoryPublicIds: row.category_public_ids,
    nameAliases: row.name_aliases,
    visibilityOverride: row.visibility_override,
    discoverabilityOverride: row.discoverability_override,
    isFeatured: row.is_featured,
    effectiveVisibility: row.visibility_override ?? row.default_recipe_visibility,
    effectiveDiscoverability: row.discoverability_override ?? row.default_recipe_discoverability,
    canChangeVisibility: row.can_change_visibility,
    publishedVersion: row.published_version,
    hasPublishedRevision: row.has_published_revision,
    isDraft: row.has_draft_revision,
  };
}
function revisionListResponse(row: RevisionListRow): object {
  return {
    publicId: row.public_id,
    version: row.version,
    status: row.status,
    publishedAt: row.published_at.toISOString(),
    title: row.title,
  };
}
function revisionSnapshotResponse(row: RevisionSnapshotRow): object {
  return {
    image_url: row.image_url,
    metadata: row.metadata,
    diet: row.diet,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    publicId: row.public_id,
    version: row.version,
    status: row.status,
    publishedAt: row.published_at.toISOString(),
    title: row.title,
    summary: row.summary,
    nameAliases: row.name_aliases,
  };
}
function tokenHash(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
interface ShareLinkInput {
  name: string | null;
  expiresAt: Date | null;
}
function parseShareLinkInput(value: unknown): ShareLinkInput | null {
  if (typeof value !== 'object' || value === null) return { name: null, expiresAt: null };
  const body = value as Record<string, unknown>;
  const rawName: unknown = body.name;
  const name: string | null =
    typeof rawName === 'string' && rawName.trim().length > 0 ? rawName.trim() : null;
  if (
    (rawName !== undefined && rawName !== null && typeof rawName !== 'string') ||
    (name !== null && name.length > 160)
  )
    return null;
  const expiresAt: unknown = body.expiresAt;
  if (expiresAt === undefined || expiresAt === null) return { name, expiresAt: null };
  if (typeof expiresAt !== 'string') return null;
  const parsed: Date = new Date(expiresAt);
  if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) return null;
  return { name, expiresAt: parsed };
}
function invalidRecipe(reply: FastifyReply): FastifyReply {
  return reply.code(400).send({ code: 'INVALID_RECIPE', error: 'The recipe is invalid.' });
}
function invalidCategories(reply: FastifyReply): FastifyReply {
  return reply
    .code(400)
    .send({ code: 'INVALID_RECIPE_CATEGORY', error: 'A recipe category is invalid.' });
}
function recipeNotFound(reply: FastifyReply): FastifyReply {
  return reply.code(404).send({ code: 'RECIPE_NOT_FOUND', error: 'The recipe was not found.' });
}
function invalidVariant(reply: FastifyReply): FastifyReply {
  return reply
    .code(400)
    .send({ code: 'INVALID_RECIPE_VARIANT', error: 'The recipe variant is invalid.' });
}
function variantConflict(reply: FastifyReply): FastifyReply {
  return reply.code(409).send({
    code: 'RECIPE_VARIANT_CONFLICT',
    error: 'The recipe variant URL name is already in use.',
  });
}
class InvalidCategoryError extends Error {}
class VariantHasStepsError extends Error {}
function isUniqueViolation(error: unknown): error is { code: string } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}
