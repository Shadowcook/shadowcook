import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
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

let database: DisposablePostgresDatabase;
let api: FastifyInstance;

before(async (): Promise<void> => {
  database = await createDisposablePostgresDatabase();
  api = createTestApi(database.pool);
  await api.ready();
});

after(async (): Promise<void> => {
  if (api !== undefined) await api.close();
  if (database !== undefined) await database.close();
});

test('published description and step notes are private and follow recipe read access', async (): Promise<void> => {
  const author: TestUser = await createTestUser(database.pool, {
    email: 'note-author@example.test',
  });
  const reader: TestUser = await createTestUser(database.pool, {
    email: 'note-reader@example.test',
  });
  const cookbook: TestTenant = await assignTenantRole(
    database.pool,
    author.principalId,
    'sticky-notes',
    ['recipe:create', 'recipe:update', 'recipe:publish', 'recipe:visibility-update'],
  );
  const category: TestCategory = await createTestCategory(
    database.pool,
    cookbook.id,
    'Notes',
    'notes',
  );
  const authorHeaders: { cookie: string } = { cookie: await login(author) };
  const readerHeaders: { cookie: string } = { cookie: await login(reader) };
  const collection: string = `/cookbook/tenants/${cookbook.slug}/recipes`;
  const created: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: collection,
    headers: authorHeaders,
    payload: {
      title: 'The recipe',
      slug: 'the-recipe',
      summary: '',
      categoryPublicIds: [category.publicId],
      visibilityOverride: 'PUBLIC',
      discoverabilityOverride: 'DISCOVERABLE',
      isFeatured: true,
    },
  });
  assert.equal(created.statusCode, 201, created.body);
  const { publicId }: { publicId: string } = created.json();
  const managementPath: string = `${collection}/${publicId}`;
  const draft: LightMyRequestResponse = await api.inject({
    method: 'PUT',
    url: `${managementPath}/draft/steps`,
    headers: authorHeaders,
    payload: { steps: [{ instruction: 'Stir.', ingredients: [] }] },
  });
  assert.equal(draft.statusCode, 204, draft.body);
  const published: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `${managementPath}/publish`,
    headers: authorHeaders,
  });
  assert.equal(published.statusCode, 200, published.body);
  const recipePath: string = `/cookbook/recipes/${publicId}`;
  const recipe: LightMyRequestResponse = await api.inject(recipePath);
  assert.equal(recipe.statusCode, 200, recipe.body);
  const stepId: string = recipe.json<{ steps: Array<{ public_id: string }> }>().steps[0]!.public_id;
  const notesPath: string = `${recipePath}/sticky-notes`;
  const stepPath: string = `${notesPath}/${stepId}`;
  const descriptionPath: string = `${notesPath}/description`;
  const original: { body: string; color: string } = {
    body: 'Private author text',
    color: 'yellow',
  };
  const updated: { body: string; color: string } = { body: 'Private edited text', color: 'blue' };
  const readerNote: { body: string; color: string } = {
    body: 'Private reader text',
    color: 'green',
  };

  assert.equal((await api.inject(notesPath)).statusCode, 401);
  assert.equal(
    (await api.inject({ method: 'PUT', url: stepPath, payload: original })).statusCode,
    401,
  );
  assert.equal(
    (
      await api.inject({
        method: 'PUT',
        url: `${notesPath}/${randomUUID()}`,
        headers: readerHeaders,
        payload: readerNote,
      })
    ).statusCode,
    404,
  );
  assert.equal(
    (
      await api.inject({
        method: 'PUT',
        url: stepPath,
        headers: readerHeaders,
        payload: { ...readerNote, color: 'transparent' },
      })
    ).statusCode,
    422,
  );

  const first: LightMyRequestResponse = await api.inject({
    method: 'PUT',
    url: stepPath,
    headers: authorHeaders,
    payload: original,
  });
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.headers['cache-control'], 'private, no-store');
  assert.deepEqual(first.json(), { stepId, ...original });

  const otherReader: LightMyRequestResponse = await api.inject({
    url: notesPath,
    headers: readerHeaders,
  });
  assert.deepEqual(otherReader.json(), { notes: [] });
  assert.equal(
    (await api.inject({ method: 'DELETE', url: stepPath, headers: readerHeaders })).statusCode,
    204,
  );

  const edited: LightMyRequestResponse = await api.inject({
    method: 'PUT',
    url: stepPath,
    headers: authorHeaders,
    payload: updated,
  });
  assert.deepEqual(edited.json(), { stepId, ...updated });
  const authorNotes: LightMyRequestResponse = await api.inject({
    url: notesPath,
    headers: authorHeaders,
  });
  assert.equal(authorNotes.headers['cache-control'], 'private, no-store');
  assert.deepEqual(authorNotes.json(), { notes: [{ stepId, ...updated }] });
  assert.doesNotMatch(
    (await api.inject({ url: recipePath, headers: authorHeaders })).body,
    /Private edited text/,
  );

  assert.equal(
    (await api.inject({ method: 'PUT', url: descriptionPath, payload: original })).statusCode,
    401,
  );
  const savedDescription: LightMyRequestResponse = await api.inject({
    method: 'PUT',
    url: descriptionPath,
    headers: authorHeaders,
    payload: original,
  });
  assert.equal(savedDescription.statusCode, 200, savedDescription.body);
  assert.equal(savedDescription.headers['cache-control'], 'private, no-store');
  assert.deepEqual(savedDescription.json(), original);
  assert.deepEqual((await api.inject({ url: notesPath, headers: authorHeaders })).json(), {
    notes: [{ stepId, ...updated }],
    descriptionNote: original,
  });
  assert.equal(
    (await api.inject({ method: 'DELETE', url: descriptionPath, headers: readerHeaders }))
      .statusCode,
    204,
  );
  assert.deepEqual((await api.inject({ url: notesPath, headers: readerHeaders })).json(), {
    notes: [],
  });
  assert.doesNotMatch(
    (await api.inject({ url: recipePath, headers: authorHeaders })).body,
    /Private author text/,
  );

  await database.pool.query(
    "UPDATE ordinary_recipe SET visibility_override = 'PRIVATE' WHERE public_id = $1",
    [publicId],
  );
  assert.equal((await api.inject({ url: notesPath, headers: readerHeaders })).statusCode, 404);
  assert.equal(
    (
      await api.inject({
        method: 'PUT',
        url: descriptionPath,
        headers: readerHeaders,
        payload: readerNote,
      })
    ).statusCode,
    404,
  );
  assert.equal(
    (
      await api.inject({
        method: 'PUT',
        url: stepPath,
        headers: readerHeaders,
        payload: readerNote,
      })
    ).statusCode,
    404,
  );

  const shared: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `${managementPath}/share-links`,
    headers: authorHeaders,
    payload: {},
  });
  assert.equal(shared.statusCode, 201, shared.body);
  const { token }: { token: string } = shared.json();
  const shareHeaders: Record<string, string> = { ...readerHeaders, 'x-recipe-share-token': token };
  const sharedRecipe: LightMyRequestResponse = await api.inject(`/cookbook/share-links/${token}`);
  assert.equal(sharedRecipe.statusCode, 200, sharedRecipe.body);
  assert.doesNotMatch(sharedRecipe.body, /Private edited text/);

  const sharedNote: LightMyRequestResponse = await api.inject({
    method: 'PUT',
    url: stepPath,
    headers: shareHeaders,
    payload: readerNote,
  });
  assert.equal(sharedNote.statusCode, 200, sharedNote.body);
  assert.deepEqual((await api.inject({ url: notesPath, headers: shareHeaders })).json(), {
    notes: [{ stepId, ...readerNote }],
  });
  assert.equal(
    (await api.inject({ method: 'DELETE', url: stepPath, headers: shareHeaders })).statusCode,
    204,
  );
  assert.deepEqual((await api.inject({ url: notesPath, headers: shareHeaders })).json(), {
    notes: [],
  });
  for (const note of [readerNote, updated]) {
    const saved: LightMyRequestResponse = await api.inject({
      method: 'PUT',
      url: descriptionPath,
      headers: shareHeaders,
      payload: note,
    });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.deepEqual(saved.json(), note);
  }
  assert.deepEqual((await api.inject({ url: notesPath, headers: shareHeaders })).json(), {
    notes: [],
    descriptionNote: updated,
  });
  assert.equal(
    (await api.inject({ method: 'DELETE', url: descriptionPath, headers: shareHeaders }))
      .statusCode,
    204,
  );
  assert.deepEqual((await api.inject({ url: notesPath, headers: shareHeaders })).json(), {
    notes: [],
  });
  assert.equal(
    (
      await api.inject({
        method: 'PUT',
        url: stepPath,
        headers: shareHeaders,
        payload: readerNote,
      })
    ).statusCode,
    200,
  );
  await database.pool.query('UPDATE recipe_share_link SET revoked_at = now() WHERE token = $1', [
    token,
  ]);
  assert.equal((await api.inject({ url: notesPath, headers: shareHeaders })).statusCode, 404);
  assert.equal(
    (await api.inject({ method: 'DELETE', url: descriptionPath, headers: shareHeaders }))
      .statusCode,
    404,
  );

  const countSql: string =
    'SELECT count(*)::int AS count FROM recipe_step_sticky_note WHERE step_id = $1';
  assert.equal(
    (await database.pool.query<{ count: number }>(countSql, [stepId])).rows[0]!.count,
    2,
  );
  await database.pool.query('DELETE FROM recipe_step WHERE id = $1', [stepId]);
  assert.equal(
    (await database.pool.query<{ count: number }>(countSql, [stepId])).rows[0]!.count,
    0,
  );
  assert.deepEqual((await api.inject({ url: notesPath, headers: authorHeaders })).json(), {
    notes: [],
    descriptionNote: original,
  });

  const replacementDraft: LightMyRequestResponse = await api.inject({
    method: 'PUT',
    url: `${managementPath}/draft/steps`,
    headers: authorHeaders,
    payload: { steps: [{ instruction: 'Fold.', ingredients: [] }] },
  });
  assert.equal(replacementDraft.statusCode, 204, replacementDraft.body);
  const republished: LightMyRequestResponse = await api.inject({
    method: 'POST',
    url: `${managementPath}/publish`,
    headers: authorHeaders,
  });
  assert.equal(republished.statusCode, 200, republished.body);
  assert.deepEqual((await api.inject({ url: notesPath, headers: authorHeaders })).json(), {
    notes: [],
    descriptionNote: original,
  });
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
