import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { QueryResult } from 'pg';
import { createTestApi } from '../helpers/api.js';
import {
  assignTenantRole,
  createTestCategory,
  createTestUser,
  type TestCategory,
  type TestTenant,
  type TestUser,
} from '../helpers/actors.js';
import {
  createDisposablePostgresDatabase,
  type DisposablePostgresDatabase,
} from '../helpers/disposable-postgres.js';
import type {
  ImportInput,
  MatchCandidate,
  PortableRecipeDocument,
  PortableVariant,
  PortableStep,
  PortableStepReference,
} from '../../src/recipe-import/types.js';
import { requiredImportEntities } from '../../src/recipe-import/required-entities.js';
import { loadCookbookExport } from '../../src/cookbook/export-data.js';
import type { CookbookExport } from '../../src/cookbook/export-types.js';

let database: DisposablePostgresDatabase;
let api: FastifyInstance;
let tenant: TestTenant;
let foreignTenant: TestTenant;
let category: TestCategory;
let foreignCategory: TestCategory;
let cookie: string;
let restrictedCookie: string;
let unitId: string;
let foreignIngredientId: string;

before(async (): Promise<void> => {
  database = await createDisposablePostgresDatabase();
  api = createTestApi(database.pool);
  const user: TestUser = await createTestUser(database.pool, {
    email: 'recipe-import@example.test',
  });
  tenant = await assignTenantRole(database.pool, user.principalId, 'import-cookbook', [
    'recipe:create',
    'recipe:update',
    'recipe:publish',
    'variant:create',
    'variant:update',
    'variant:delete',
    'variant:read',
    'ingredient:create',
    'ingredient:update',
    'unit:create',
  ]);
  category = await createTestCategory(database.pool, tenant.id, 'Salads', 'salads');
  foreignTenant = await assignTenantRole(database.pool, user.principalId, 'other-import', [
    'recipe:create',
  ]);
  foreignCategory = await createTestCategory(database.pool, foreignTenant.id, 'Other', 'other');
  const ingredient: QueryResult<{ public_id: string }> = await database.pool.query(
    "INSERT INTO ingredient (owner_tenant_id, canonical_name) VALUES ($1, 'Foreign salt') RETURNING public_id",
    [foreignTenant.id],
  );
  foreignIngredientId = ingredient.rows[0]!.public_id;
  await database.pool.query(
    "INSERT INTO ingredient (owner_tenant_id, canonical_name) VALUES ($1, 'Salt')",
    [tenant.id],
  );
  await database.pool.query(
    "INSERT INTO ingredient_alias (ingredient_id, alias) SELECT id, 'Salz' FROM ingredient WHERE owner_tenant_id = $1 AND canonical_name = 'Salt'",
    [tenant.id],
  );
  const unit: QueryResult<{ public_id: string }> = await database.pool.query(
    "INSERT INTO unit (name, symbol, dimension, base_factor, base_offset) VALUES ('Gram', 'g', 'MASS', 1, 0) RETURNING public_id",
  );
  unitId = unit.rows[0]!.public_id;
  cookie = await login(user);
  const restricted: TestUser = await createTestUser(database.pool, {
    email: 'restricted-import@example.test',
  });
  const role: QueryResult<{ id: string }> = await database.pool.query(
    "INSERT INTO tenant_role (tenant_id, name) VALUES ($1, 'Import existing only') RETURNING id",
    [tenant.id],
  );
  await database.pool.query(
    'INSERT INTO tenant_role_permission (tenant_role_id, permission_code) VALUES ($1, $2)',
    [role.rows[0]!.id, 'recipe:create'],
  );
  await database.pool.query(
    'INSERT INTO tenant_membership (tenant_id, principal_id) VALUES ($1, $2)',
    [tenant.id, restricted.principalId],
  );
  await database.pool.query(
    'INSERT INTO tenant_membership_role (tenant_id, principal_id, tenant_role_id) VALUES ($1, $2, $3)',
    [tenant.id, restricted.principalId, role.rows[0]!.id],
  );
  restrictedCookie = await login(restricted);
});

after(async (): Promise<void> => {
  if (api !== undefined) await api.close();
  if (database !== undefined) await database.close();
});

async function login(user: TestUser): Promise<string> {
  const response: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email: user.email, password: user.password },
  });
  assert.equal(response.statusCode, 200, response.body);
  return String(response.headers['set-cookie']);
}

type AuthoredDocument = Omit<PortableRecipeDocument, 'recipe'> & {
  recipe: Omit<PortableRecipeDocument['recipe'], 'steps'> & { steps: PortableStep[] };
};

function example(name: string = 'simple'): AuthoredDocument {
  return JSON.parse(
    readFileSync(
      new URL(`../../skills/v1/shadowcook-recipe/examples/${name}.json`, import.meta.url),
      'utf8',
    ),
  ) as AuthoredDocument;
}

function payload(document: PortableRecipeDocument, slug: string): ImportInput {
  const required = requiredImportEntities(document);
  return {
    json: JSON.stringify(document),
    slug,
    categoryPublicIds: [category.publicId],
    ingredients: required.ingredients.map((source) => ({
      key: source.key,
      action: 'CREATE',
      name: `${source.name} ${slug}`,
    })),
    units: required.units.map((source) =>
      source.key === 'g'
        ? { key: source.key, action: 'EXISTING', publicId: unitId }
        : {
            key: source.key,
            action: 'CREATE',
            name: `${source.name} ${slug}`,
            symbol: `${source.symbol}-${slug}`,
          },
    ),
  };
}

async function submit(
  input: ImportInput,
  session: string = cookie,
): Promise<LightMyRequestResponse> {
  return api.inject({
    method: 'POST',
    url: `/cookbook/tenants/${tenant.slug}/recipe-imports`,
    headers: { cookie: session },
    payload: input,
  });
}

async function counts(): Promise<object> {
  return (
    await database.pool.query(
      'SELECT (SELECT count(*)::integer FROM recipe) AS recipes, (SELECT count(*)::integer FROM ingredient) AS ingredients, (SELECT count(*)::integer FROM unit) AS units',
    )
  ).rows[0]!;
}

test('preview validates without writes, suggests exact aliases and retains unknown unit ambiguity', async (): Promise<void> => {
  const document: AuthoredDocument = example();
  document.ingredients[1]!.name = 'Salz';
  const beforeCounts: object = await counts();
  const response: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `/cookbook/tenants/${tenant.slug}/recipe-imports/preview`,
    headers: { cookie },
    payload: { json: JSON.stringify(document) },
  });
  assert.equal(response.statusCode, 200, response.body);
  const preview: {
    ingredients: { key: string; candidates: MatchCandidate[]; suggestedPublicId: string | null }[];
    units: { suggestedPublicId: string | null }[];
  } = response.json();
  assert.ok(
    response
      .json<{ categories: { public_id: string }[] }>()
      .categories.some((item): boolean => item.public_id === category.publicId),
  );
  assert.equal(
    preview.ingredients.find((item): boolean => item.key === 'salt')!.candidates[0]!.match,
    'ALIAS',
  );
  assert.ok(preview.ingredients.find((item): boolean => item.key === 'salt')!.suggestedPublicId);
  assert.equal(preview.units[0]!.suggestedPublicId, unitId);
  delete document.units[0]!.conversion;
  const unknown: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `/cookbook/tenants/${tenant.slug}/recipe-imports/preview`,
    headers: { cookie },
    payload: { json: JSON.stringify(document) },
  });
  assert.equal(
    unknown.json<{ units: { suggestedPublicId: string | null }[] }>().units[0]!.suggestedPublicId,
    null,
  );
  assert.deepEqual(await counts(), beforeCounts);
});

test('import creates an unpublished draft with amounts, ordered variants and unverified provenance', async (): Promise<void> => {
  const document: AuthoredDocument = example('variants');
  const [rangeEntry, textEntry] = document.recipe.steps[0]!.entries;
  rangeEntry!.amountMax = '550.123456789012';
  delete textEntry!.amount;
  textEntry!.amountText = '  nach Geschmack  ';
  document.recipe.variants[0]!.metadata = { totalMinutes: 15, activeMinutes: 5, servings: 2 };
  document.recipe.variants[0]!.diet = 'VEGAN';
  document.recipe.variants[1]!.metadata = { totalMinutes: 90, utensils: 'Oven' };
  document.recipe.variants[1]!.diet = null;
  const source = {
    instanceUrl: 'https://source.example',
    tenantPublicId: randomUUID(),
    publicId: randomUUID(),
  };
  const lineage: string = randomUUID();
  document.recipe.provenance = { source, revisionPublicId: randomUUID(), lineagePublicId: lineage };
  document.ingredients[0]!.source = { ...source, publicId: randomUUID() };
  document.units[0]!.source = { ...source, tenantPublicId: null, publicId: randomUUID() };
  const response: LightMyRequestResponse = await submit(payload(document, 'imported-soup'));
  assert.equal(response.statusCode, 201, response.body);
  const id: string = response.json<{ publicId: string }>().publicId;
  const state: QueryResult<{
    status: string;
    lineage_public_id: string;
    published_revision_id: string | null;
  }> = await database.pool.query(
    'SELECT revision.status, recipe.lineage_public_id, recipe.published_revision_id FROM recipe INNER JOIN recipe_revision revision ON revision.id = recipe.draft_revision_id WHERE recipe.public_id = $1',
    [id],
  );
  assert.equal(state.rows[0]!.status, 'DRAFT');
  assert.equal(state.rows[0]!.lineage_public_id, lineage);
  assert.equal(state.rows[0]!.published_revision_id, null);
  const variants: QueryResult<{ name: string; steps: number }> = await database.pool.query(
    'SELECT variant.name, count(membership.step_id)::integer AS steps FROM recipe_variant variant INNER JOIN recipe_revision revision ON revision.id = variant.recipe_revision_id INNER JOIN recipe ON recipe.id = revision.recipe_id LEFT JOIN recipe_variant_step_override membership ON membership.variant_id = variant.id WHERE recipe.public_id = $1 GROUP BY variant.id ORDER BY variant.name',
    [id],
  );
  assert.deepEqual(
    variants.rows.map((variant: { name: string; steps: number }): number => variant.steps).sort(),
    document.recipe.variants
      .map((variant: PortableVariant): number => variant.includedStepKeys.length)
      .sort(),
  );
  assert.equal(
    (
      await database.pool.query(
        "SELECT count(*)::integer AS count FROM unit WHERE name LIKE 'Pinch imported-soup'",
      )
    ).rows[0]!.count,
    0,
  );
  const exported: CookbookExport = await loadCookbookExport(database.pool, tenant.id);
  const range: CookbookExport['ingredient_usages'][number] | undefined =
    exported.ingredient_usages.find(
      (usage: CookbookExport['ingredient_usages'][number]): boolean => usage.amount_max !== null,
    );
  assert.equal(range?.amount, rangeEntry!.amount + '.000000000000');
  assert.equal(range?.amount_max, rangeEntry!.amountMax);
  assert.ok(
    exported.ingredient_usages.some(
      (usage: CookbookExport['ingredient_usages'][number]): boolean =>
        usage.amount_text === 'nach Geschmack',
    ),
  );
  for (const variant of document.recipe.variants) {
    const imported: CookbookExport['variants'][number] = exported.variants.find(
      (item: CookbookExport['variants'][number]): boolean => item.slug === variant.slug,
    )!;
    assert.equal(imported.metadata.totalMinutes, variant.metadata!.totalMinutes);
    assert.equal(imported.diet, variant.diet);
  }
  assert.equal(
    exported.import_sources.recipes.find((origin): boolean => origin.recipe_public_id === id)!
      .remote_recipe_public_id,
    source.publicId,
  );
  assert.equal(
    exported.import_sources.ingredients.filter((origin): boolean => origin.recipe_public_id === id)
      .length,
    1,
  );
  assert.equal(
    exported.import_sources.units.filter((origin): boolean => origin.recipe_public_id === id)
      .length,
    1,
  );
  assert.equal(
    (await database.pool.query('SELECT count(*)::integer AS count FROM recipe_upstream')).rows[0]!
      .count,
    0,
  );
  await database.pool.query(
    `DELETE FROM ingredient_usage usage USING recipe_step step, recipe_revision revision, recipe
    WHERE usage.recipe_step_id = step.id AND step.recipe_revision_id = revision.id AND revision.recipe_id = recipe.id
      AND recipe.public_id = $1 AND usage.unit_id = (SELECT id FROM unit WHERE public_id = $2)`,
    [id, unitId],
  );
  const afterEditing: CookbookExport = await loadCookbookExport(database.pool, tenant.id);
  assert.ok(afterEditing.units.some((unit): boolean => unit.public_id === unitId));
});

test('foreign selections, incompatible units and duplicate catalogue names roll back every write', async (): Promise<void> => {
  const beforeCounts: object = await counts();
  const foreign: ImportInput = payload(example(), 'foreign-selection');
  foreign.ingredients[1] = { key: 'salt', action: 'EXISTING', publicId: foreignIngredientId };
  assert.equal((await submit(foreign)).statusCode, 409);
  const categories: ImportInput = payload(example(), 'foreign-category');
  categories.categoryPublicIds = [foreignCategory.publicId];
  assert.equal((await submit(categories)).json<{ code: string }>().code, 'INVALID_RECIPE_CATEGORY');
  const document: AuthoredDocument = example();
  document.units[0]!.conversion!.baseFactor = '1000';
  assert.equal(
    (await submit(payload(document, 'wrong-unit'))).json<{ code: string }>().code,
    'IMPORT_UNIT_MISMATCH',
  );
  const duplicate: ImportInput = payload(example(), 'duplicate-catalogue');
  duplicate.ingredients[1] = { key: 'salt', action: 'CREATE', name: 'Salt' };
  assert.equal(
    (await submit(duplicate)).json<{ code: string }>().code,
    'IMPORT_CATALOGUE_CONFLICT',
  );
  assert.deepEqual(await counts(), beforeCounts);
});

test('creation permissions, required mapping keys and recipe URL conflicts are enforced', async (): Promise<void> => {
  const beforeCounts: object = await counts();
  const denied: LightMyRequestResponse = await submit(
    payload(example(), 'denied-import'),
    restrictedCookie,
  );
  assert.equal(denied.statusCode, 403);
  assert.equal(denied.json<{ code: string }>().code, 'IMPORT_CREATE_PERMISSION_REQUIRED');
  const missing: ImportInput = payload(example(), 'missing-map');
  missing.ingredients.pop();
  assert.equal((await submit(missing)).json<{ code: string }>().code, 'IMPORT_MAPPING_INVALID');
  const duplicateUrl: ImportInput = payload(example(), 'imported-soup');
  assert.equal(
    (await submit(duplicateUrl)).json<{ code: string }>().code,
    'RECIPE_IMPORT_CONFLICT',
  );
  assert.deepEqual(await counts(), beforeCounts);
  const noLogin: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `/cookbook/tenants/${tenant.slug}/recipe-imports/preview`,
    payload: { json: JSON.stringify(example()) },
  });
  assert.equal(noLogin.statusCode, 401);
});

test('malformed documents report stable issue codes and catalogue search is cookbook-scoped', async (): Promise<void> => {
  const unsupported: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `/cookbook/tenants/${tenant.slug}/recipe-imports/preview`,
    headers: { cookie, 'content-type': 'application/x-unsupported' },
    payload: '{}',
  });
  assert.equal(unsupported.statusCode, 415);
  assert.equal(unsupported.json<{ code: string }>().code, 'INVALID_RECIPE_IMPORT');
  const catalogue: LightMyRequestResponse = await api.inject({
    url: `/cookbook/tenants/${tenant.slug}/editor-catalogue`,
    headers: { cookie: restrictedCookie },
  });
  assert.equal(catalogue.statusCode, 200);
  assert.deepEqual(
    catalogue
      .json<{ categories: { public_id: string }[] }>()
      .categories.map((item): string => item.public_id),
    [category.publicId],
  );
  const response: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `/cookbook/tenants/${tenant.slug}/recipe-imports/preview`,
    headers: { cookie },
    payload: { json: '{"key":"a","key":"b"}' },
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json<{ issues: { code: string }[] }>().issues[0]!.code, 'DUPLICATE');
  const search: LightMyRequestResponse = await api.inject({
    url: `/cookbook/tenants/${tenant.slug}/recipe-imports/catalogue?kind=INGREDIENT&search=Salt`,
    headers: { cookie },
  });
  assert.equal(search.statusCode, 200, search.body);
  assert.ok(
    !search
      .json<{ candidates: MatchCandidate[] }>()
      .candidates.some(
        (candidate: MatchCandidate): boolean => candidate.publicId === foreignIngredientId,
      ),
  );
});

test('explicit ingredient aliases require update permission, preserve authored names and roll back on failure', async (): Promise<void> => {
  const salt: { public_id: string; id: string } = (
    await database.pool.query<{ public_id: string; id: string }>(
      "SELECT id, public_id FROM ingredient WHERE owner_tenant_id = $1 AND canonical_name = 'Salt'",
      [tenant.id],
    )
  ).rows[0]!;
  const document: AuthoredDocument = example();
  document.ingredients[1]!.name = 'Sodium chloride';
  const input: ImportInput = payload(document, 'alias-import');
  input.ingredients[1] = {
    key: 'salt',
    action: 'EXISTING',
    publicId: salt.public_id,
    addAsAlias: true,
  };
  const denied: ImportInput = {
    ...input,
    ingredients: [
      { key: 'tomatoes', action: 'EXISTING', publicId: salt.public_id },
      input.ingredients[1]!,
    ],
  };
  const beforeCounts: object = await counts();
  const deniedResponse: LightMyRequestResponse = await submit(denied, restrictedCookie);
  assert.equal(deniedResponse.statusCode, 403);
  assert.equal(deniedResponse.json<{ code: string }>().code, 'IMPORT_ALIAS_PERMISSION_REQUIRED');
  const invalidUnit: PortableRecipeDocument = structuredClone(document);
  invalidUnit.units[0]!.conversion!.baseFactor = '1000';
  const invalid: LightMyRequestResponse = await submit({
    ...input,
    json: JSON.stringify(invalidUnit),
  });
  assert.equal(invalid.json<{ code: string }>().code, 'IMPORT_UNIT_MISMATCH');
  assert.deepEqual(await counts(), beforeCounts);
  assert.equal(
    (
      await database.pool.query(
        'SELECT count(*)::integer AS count FROM ingredient_alias WHERE ingredient_id = $1 AND alias = $2',
        [salt.id, 'Sodium chloride'],
      )
    ).rows[0]!.count,
    0,
  );
  const created: LightMyRequestResponse = await submit(input);
  assert.equal(created.statusCode, 201, created.body);
  const publicId: string = created.json<{ publicId: string }>().publicId;
  const usage: QueryResult<{ alias: string }> = await database.pool.query(
    `SELECT alias.alias FROM ingredient_usage usage INNER JOIN ingredient_alias alias ON alias.id = usage.ingredient_alias_id
     INNER JOIN recipe_step step ON step.id = usage.recipe_step_id INNER JOIN recipe_revision revision ON revision.id = step.recipe_revision_id
     INNER JOIN recipe ON recipe.id = revision.recipe_id WHERE recipe.public_id = $1 AND usage.ingredient_id = $2`,
    [publicId, salt.id],
  );
  assert.deepEqual(
    usage.rows.map((row: { alias: string }): string => row.alias),
    ['Sodium chloride'],
  );
  const again: ImportInput = payload(document, 'alias-import-again');
  again.ingredients[1] = input.ingredients[1]!;
  assert.equal((await submit(again)).statusCode, 201);
  assert.equal(
    (
      await database.pool.query(
        'SELECT count(*)::integer AS count FROM ingredient_alias WHERE ingredient_id = $1 AND alias = $2',
        [salt.id, 'Sodium chloride'],
      )
    ).rows[0]!.count,
    1,
  );
});

interface ImportedRevision {
  draft_title: string | null;
  published_title: string | null;
  slug: string;
}

interface ImportedVariant {
  slug: string;
  variant_key: string;
  is_default: boolean;
  instructions: string[];
}

async function importedVariants(recipePublicId: string): Promise<ImportedVariant[]> {
  const result: QueryResult<ImportedVariant> = await database.pool.query<ImportedVariant>(
    `SELECT variant.slug, variant.variant_key, variant.is_default,
       array_agg(step.instruction ORDER BY step.sort_order) AS instructions
     FROM recipe
     INNER JOIN recipe_variant AS variant ON variant.recipe_revision_id = COALESCE(recipe.draft_revision_id, recipe.published_revision_id)
     INNER JOIN recipe_variant_step_override AS membership ON membership.variant_id = variant.id
     INNER JOIN recipe_step AS step ON step.id = membership.step_id
     WHERE recipe.public_id = $1 GROUP BY variant.id ORDER BY variant.slug`,
    [recipePublicId],
  );
  return result.rows;
}

test('updates the target draft while retaining the published recipe, URL and matching variant keys', async (): Promise<void> => {
  const original: PortableRecipeDocument = example('variants');
  const created: LightMyRequestResponse = await submit(payload(original, 'update-target'));
  assert.equal(created.statusCode, 201, created.body);
  const recipePublicId: string = created.json<{ publicId: string }>().publicId;
  const published: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `/cookbook/tenants/${tenant.slug}/recipes/${recipePublicId}/publish`,
    headers: { cookie },
  });
  assert.equal(published.statusCode, 200, published.body);
  const [retained]: ImportedVariant[] = await importedVariants(recipePublicId);
  const replacement: AuthoredDocument = example();
  replacement.recipe.title = 'Revised title';
  replacement.recipe.variants[0]!.slug = retained!.slug;
  const update: ImportInput = {
    ...payload(replacement, 'update-content'),
    slug: undefined,
    target: { mode: 'UPDATE', recipePublicId },
  };
  assert.equal((await submit(update, restrictedCookie)).statusCode, 403);
  const updated: LightMyRequestResponse = await submit(update);
  assert.equal(updated.statusCode, 200, updated.body);
  assert.deepEqual(updated.json(), { publicId: recipePublicId, slug: 'update-target' });
  const result: QueryResult<ImportedRevision> = await database.pool.query<ImportedRevision>(
    `SELECT draft.title AS draft_title, published.title AS published_title, recipe.slug
     FROM recipe
     INNER JOIN recipe_revision AS draft ON draft.id = recipe.draft_revision_id
     INNER JOIN recipe_revision AS published ON published.id = recipe.published_revision_id
     WHERE recipe.public_id = $1`,
    [recipePublicId],
  );
  assert.deepEqual(result.rows, [
    {
      draft_title: replacement.recipe.title,
      published_title: original.recipe.title,
      slug: 'update-target',
    },
  ]);
  assert.deepEqual(await importedVariants(recipePublicId), [
    {
      slug: retained!.slug,
      variant_key: retained!.variant_key,
      is_default: true,
      instructions: replacement.recipe.steps.map((step): string => step.instruction),
    },
  ]);
});

test('appends only the selected variant and its steps, and rolls back a duplicate variant URL', async (): Promise<void> => {
  const created: LightMyRequestResponse = await submit(payload(example(), 'variant-target'));
  assert.equal(created.statusCode, 201, created.body);
  const recipePublicId: string = created.json<{ publicId: string }>().publicId;
  const beforeImport: ImportedVariant[] = await importedVariants(recipePublicId);
  const document: AuthoredDocument = example('variants');
  const selected: PortableVariant = document.recipe.variants[0]!;
  selected.slug = 'new-soup-variant';
  const selectedSteps: PortableStep[] = document.recipe.steps.filter((step): boolean =>
    selected.includedStepKeys.includes(step.key),
  );
  const input: ImportInput = {
    ...payload(
      { ...document, recipe: { ...document.recipe, steps: selectedSteps } },
      'variant-content',
    ),
    json: JSON.stringify(document),
    slug: undefined,
    categoryPublicIds: undefined,
    target: { mode: 'ADD_VARIANT', recipePublicId, variantKey: selected.key },
  };
  const appended: LightMyRequestResponse = await submit(input);
  assert.equal(appended.statusCode, 200, appended.body);
  assert.deepEqual(appended.json(), { publicId: recipePublicId, slug: 'variant-target' });
  const afterImport: ImportedVariant[] = await importedVariants(recipePublicId);
  assert.deepEqual(
    afterImport.filter((variant: ImportedVariant): boolean => variant.is_default),
    beforeImport,
  );
  assert.equal(afterImport.length, 2);
  assert.deepEqual(
    afterImport.find((variant: ImportedVariant): boolean => variant.slug === selected.slug)
      ?.instructions,
    selectedSteps.map((step): string => step.instruction),
  );

  const beforeConflict: object = await counts();
  const conflict: LightMyRequestResponse = await submit({
    ...input,
    ingredients: input.ingredients.map((mapping) =>
      mapping.action === 'CREATE' ? { ...mapping, name: mapping.name + ' conflict' } : mapping,
    ),
    units: input.units.map((mapping) =>
      mapping.action === 'CREATE'
        ? { ...mapping, name: mapping.name + ' conflict', symbol: mapping.symbol + '-conflict' }
        : mapping,
    ),
  });
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(conflict.json<{ code: string }>().code, 'IMPORT_VARIANT_SLUG_CONFLICT');
  assert.deepEqual(await counts(), beforeConflict);
  assert.deepEqual(await importedVariants(recipePublicId), afterImport);
});

test('shares matching step rows, inserts changed steps in order, and rejects incompatible shared order', async (): Promise<void> => {
  const original: AuthoredDocument = example();
  original.recipe.steps.push({ key: 'serve', instruction: 'Serve the salad.', entries: [] });
  original.recipe.variants[0]!.includedStepKeys.push('serve');
  const created: LightMyRequestResponse = await submit(payload(original, 'shared-steps'));
  assert.equal(created.statusCode, 201, created.body);
  const recipePublicId: string = created.json<{ publicId: string }>().publicId;
  const catalogue: QueryResult<{ canonical_name: string; public_id: string }> =
    await database.pool.query(
      'SELECT canonical_name, public_id FROM ingredient WHERE owner_tenant_id = $1',
      [tenant.id],
    );
  const mappings: ImportInput['ingredients'] = original.ingredients.map((ingredient) => ({
    key: ingredient.key,
    action: 'EXISTING',
    publicId: catalogue.rows.find(
      (row): boolean => row.canonical_name === ingredient.name + ' shared-steps',
    )!.public_id,
  }));
  const imported: AuthoredDocument = structuredClone(original);
  const shared: PortableStep = imported.recipe.steps[0]!;
  shared.entries[0]!.amount = '400.00';
  const changed: typeof shared = structuredClone(shared);
  changed.key = 'prepare-extra';
  changed.entries[0]!.amount = '200';
  for (const entry of changed.entries) entry.key += '-extra';
  imported.recipe.steps.splice(1, 0, changed);
  imported.recipe.variants[0]!.slug = 'with-extra-tomatoes';
  imported.recipe.variants[0]!.includedStepKeys = ['prepare', 'prepare-extra', 'serve'];
  const input: ImportInput = {
    json: JSON.stringify(imported),
    target: { mode: 'ADD_VARIANT', recipePublicId, variantKey: 'default' },
    ingredients: mappings,
    units: [{ key: 'g', action: 'EXISTING', publicId: unitId }],
  };
  const response: LightMyRequestResponse = await submit(input);
  assert.equal(response.statusCode, 200, response.body);
  const memberships: QueryResult<{ slug: string; steps: string[] }> = await database.pool.query(
    `SELECT variant.slug, array_agg(step.id ORDER BY step.sort_order) AS steps
     FROM recipe
     INNER JOIN recipe_variant AS variant ON variant.recipe_revision_id = recipe.draft_revision_id
     INNER JOIN recipe_variant_step_override AS membership ON membership.variant_id = variant.id
     INNER JOIN recipe_step AS step ON step.id = membership.step_id
     WHERE recipe.public_id = $1 GROUP BY variant.id ORDER BY variant.slug`,
    [recipePublicId],
  );
  const [base, added]: typeof memberships.rows = memberships.rows;
  assert.equal(base!.steps.length, 2);
  assert.equal(added!.steps.length, 3);
  assert.deepEqual([added!.steps[0], added!.steps[2]], base!.steps);
  assert.ok(!base!.steps.includes(added!.steps[1]!));

  imported.recipe.steps.reverse();
  imported.recipe.variants[0]!.slug = 'reversed';
  imported.recipe.variants[0]!.includedStepKeys.reverse();
  const conflict: LightMyRequestResponse = await submit({
    ...input,
    json: JSON.stringify(imported),
  });
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(conflict.json<{ code: string }>().code, 'IMPORT_STEP_ORDER_CONFLICT');
  assert.equal((await importedVariants(recipePublicId)).length, 2);
});

test('links the explicitly referenced step by stable key across revisions without copying entries', async (): Promise<void> => {
  const original: AuthoredDocument = example();
  original.recipe.steps.push(
    { key: 'rest', instruction: 'Let the salad rest.', entries: [] },
    { key: 'rest-again', instruction: 'Let the salad rest.', entries: [] },
  );
  original.recipe.variants[0]!.includedStepKeys.push('rest', 'rest-again');
  const created: LightMyRequestResponse = await submit(payload(original, 'reference-target'));
  assert.equal(created.statusCode, 201, created.body);
  const recipePublicId: string = created.json<{ publicId: string }>().publicId;
  const published: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `/cookbook/tenants/${tenant.slug}/recipes/${recipePublicId}/publish`,
    headers: { cookie },
  });
  assert.equal(published.statusCode, 200, published.body);
  const key: QueryResult<{ step_key: string }> = await database.pool.query(
    `SELECT step.step_key FROM recipe
     INNER JOIN recipe_step AS step ON step.recipe_revision_id = recipe.published_revision_id
     WHERE recipe.public_id = $1 AND step.sort_order = 2`,
    [recipePublicId],
  );
  const reference: PortableStepReference = {
    key: 'shared-rest',
    targetStep: { recipePublicId, stepKey: key.rows[0]!.step_key },
  };
  const document: PortableRecipeDocument = {
    ...original,
    recipe: {
      ...original.recipe,
      steps: [reference, { key: 'finish', instruction: 'Serve chilled.', entries: [] }],
      variants: [
        {
          ...original.recipe.variants[0]!,
          slug: 'chilled',
          includedStepKeys: [reference.key, 'finish'],
        },
      ],
    },
  };
  const input: ImportInput = {
    json: JSON.stringify(document),
    target: { mode: 'ADD_VARIANT', recipePublicId, variantKey: 'default' },
    ingredients: [],
    units: [],
  };
  const preview: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `/cookbook/tenants/${tenant.slug}/recipe-imports/preview`,
    headers: { cookie },
    payload: { json: input.json },
  });
  assert.equal(preview.statusCode, 200, preview.body);
  assert.deepEqual(
    preview
      .json<{ recipes: { publicId: string }[] }>()
      .recipes.map((recipe): string => recipe.publicId),
    [recipePublicId],
  );

  const wrongRecipe: LightMyRequestResponse = await submit({
    ...input,
    target: { mode: 'ADD_VARIANT', recipePublicId: randomUUID(), variantKey: 'default' },
  });
  assert.equal(wrongRecipe.statusCode, 400, wrongRecipe.body);
  assert.equal(wrongRecipe.json<{ code: string }>().code, 'IMPORT_TARGET_STEP_RECIPE_REQUIRED');

  const missingKey: string = randomUUID();
  const missing: LightMyRequestResponse = await submit({
    ...input,
    json: input.json.replace(reference.targetStep.stepKey, missingKey),
  });
  assert.equal(missing.statusCode, 409, missing.body);
  assert.equal(missing.json<{ code: string }>().code, 'IMPORT_TARGET_STEP_MISSING');

  const appended: LightMyRequestResponse = await submit(input);
  assert.equal(appended.statusCode, 200, appended.body);
  const reused: QueryResult<{ step_key: string; member_count: number }> = await database.pool.query(
    `SELECT step.step_key, count(membership.variant_id)::integer AS member_count
     FROM recipe
     INNER JOIN recipe_step AS step ON step.recipe_revision_id = recipe.draft_revision_id
     INNER JOIN recipe_variant_step_override AS membership ON membership.step_id = step.id
     WHERE recipe.public_id = $1 GROUP BY step.id ORDER BY step.sort_order`,
    [recipePublicId],
  );
  assert.equal(reused.rows.length, 4);
  assert.deepEqual(
    reused.rows.filter((row): boolean => row.member_count === 2),
    [{ step_key: reference.targetStep.stepKey, member_count: 2 }],
  );
});

test('target suggestions are ranked and capped, and search is cookbook scoped and permission gated', async (): Promise<void> => {
  const title: string = 'Käsekuchen';
  const base: AuthoredDocument = example();
  base.recipe.steps[0]!.entries = [];
  base.recipe.title = title;
  const exact: LightMyRequestResponse = await submit(payload(base, 'search-cheesecake'));
  assert.equal(exact.statusCode, 201, exact.body);

  for (let index: number = 0; index < 26; index += 1) {
    base.recipe.title = `Käsekuchen mit Belag ${index}`;
    const created: LightMyRequestResponse = await submit(payload(base, `search-topping-${index}`));
    assert.equal(created.statusCode, 201, created.body);
  }

  base.recipe.title = 'Käsekuchen aus fremdem Kochbuch';
  const foreign: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `/cookbook/tenants/${foreignTenant.slug}/recipe-imports`,
    headers: { cookie },
    payload: { ...payload(base, 'foreign-cheesecake'), categoryPublicIds: [] },
  });
  assert.equal(foreign.statusCode, 201, foreign.body);
  const targetPath: string = `/cookbook/tenants/${tenant.slug}/recipe-imports/targets`;
  const suggestions: LightMyRequestResponse = await api.inject({
    url: `${targetPath}?title=Kasekuchen`,
    headers: { cookie },
  });
  assert.equal(suggestions.statusCode, 200, suggestions.body);
  const ranked: { recipes: { title: string; slug: string }[] } = suggestions.json();
  assert.equal(ranked.recipes.length, 10);
  assert.equal(ranked.recipes[0]!.title, title);

  const search: LightMyRequestResponse = await api.inject({
    url: `${targetPath}?search=search-topping`,
    headers: { cookie },
  });
  assert.equal(search.statusCode, 200, search.body);
  const results: typeof ranked = search.json();
  assert.equal(results.recipes.length, 25);
  assert.ok(results.recipes.every((recipe): boolean => recipe.slug.startsWith('search-topping-')));

  const otherCookbook: LightMyRequestResponse = await api.inject({
    url: `${targetPath}?search=foreign-cheesecake`,
    headers: { cookie },
  });
  assert.deepEqual(otherCookbook.json(), { recipes: [] });
  assert.equal(
    (
      await api.inject({
        url: `${targetPath}?title=Kasekuchen`,
        headers: { cookie: restrictedCookie },
      })
    ).statusCode,
    403,
  );

  const preview: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `/cookbook/tenants/${tenant.slug}/recipe-imports/preview`,
    headers: { cookie },
    payload: { json: JSON.stringify(base) },
  });
  assert.equal(preview.statusCode, 200, preview.body);
  assert.deepEqual(preview.json<typeof ranked>().recipes, []);
});
