import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResult } from 'pg';
import { currentSessionUser } from '../auth/session.js';
import { activeRecipeShareLinkSql, publishedRecipeVisibilitySql } from './recipe-read-access.js';

interface RecipeParams {
  publicId: string;
}

interface StepParams extends RecipeParams {
  stepId: string;
}

interface NoteInput {
  body: string;
  color: string;
}

interface Note extends NoteInput {
  stepId: string;
}

interface RecipeNotes {
  notes: Note[];
  descriptionNote: NoteInput | null;
}

const uuidPattern: RegExp = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const colors: ReadonlySet<string> = new Set([
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'blue',
  'teal',
  'green',
]);

const readableRecipeSql: string = `
  WITH readable_recipe AS (
    SELECT recipe.id, recipe.published_revision_id
    FROM ordinary_recipe AS recipe
    INNER JOIN tenant ON tenant.id = recipe.tenant_id
    WHERE recipe.public_id = $2 AND recipe.deleted_at IS NULL
      AND recipe.published_revision_id IS NOT NULL
      AND tenant.disabled_at IS NULL AND NOT tenant.name_reset_required
      AND CASE WHEN $3::bytea IS NULL THEN ${publishedRecipeVisibilitySql}
               ELSE ${activeRecipeShareLinkSql('$3')} END
  )
`;

const readableStepsSql: string = `${readableRecipeSql}, readable_steps AS (
    SELECT step.id
    FROM recipe_step AS step
    INNER JOIN readable_recipe ON readable_recipe.published_revision_id = step.recipe_revision_id
    WHERE EXISTS (
      SELECT 1 FROM recipe_variant_step_override AS membership
      INNER JOIN recipe_variant AS variant ON variant.id = membership.variant_id
      WHERE membership.step_id = step.id AND membership.state = 'INCLUDE'
        AND variant.recipe_revision_id = step.recipe_revision_id
        AND (variant.is_default OR ($3::bytea IS NULL AND variant.is_visible))
    )
  )
`;

export function registerStickyNoteRoutes(api: FastifyInstance, pool: Pool): void {
  const notesPath: string = '/cookbook/recipes/:publicId/sticky-notes';
  const stepPath: string = notesPath + '/:stepId';
  const descriptionPath: string = notesPath + '/description';

  api.get<{ Params: RecipeParams }>(notesPath, async (request, reply) => {
    const access: Access | null = await noteAccess(pool, request, reply);
    if (access === null) return reply;

    const result: QueryResult<RecipeNotes> = await pool.query(
      `${readableStepsSql}
       SELECT COALESCE((
         SELECT jsonb_agg(jsonb_build_object('stepId', sticky.step_id, 'body', sticky.body, 'color', sticky.color))
         FROM recipe_step_sticky_note AS sticky
         INNER JOIN readable_steps ON readable_steps.id = sticky.step_id
         WHERE sticky.principal_id = $1
       ), '[]'::jsonb) AS notes,
       CASE WHEN description.recipe_id IS NULL THEN NULL
            ELSE jsonb_build_object('body', description.body, 'color', description.color)
       END AS "descriptionNote"
       FROM readable_recipe
       LEFT JOIN recipe_description_sticky_note AS description
         ON description.recipe_id = readable_recipe.id AND description.principal_id = $1`,
      access,
    );
    const recipeNotes: RecipeNotes | undefined = result.rows[0];
    if (recipeNotes === undefined) return unavailable(reply);
    const { notes, descriptionNote }: RecipeNotes = recipeNotes;
    return reply.send(descriptionNote === null ? { notes } : { notes, descriptionNote });
  });

  api.put<{ Params: RecipeParams }>(descriptionPath, async (request, reply) => {
    const access: Access | null = await noteAccess(pool, request, reply);
    if (access === null) return reply;

    const note: NoteInput | null = parseNote(request.body);
    if (note === null) return invalidNote(reply);

    const result: QueryResult<NoteInput> = await pool.query(
      `${readableRecipeSql}
       INSERT INTO recipe_description_sticky_note (recipe_id, principal_id, body, color)
       SELECT recipe.id, $1, $4, $5
       FROM recipe
       INNER JOIN readable_recipe ON readable_recipe.id = recipe.id
       FOR KEY SHARE OF recipe
       ON CONFLICT (recipe_id, principal_id) DO UPDATE SET body = EXCLUDED.body, color = EXCLUDED.color
       RETURNING body, color`,
      [...access, note.body, note.color],
    );
    return result.rows[0] === undefined ? unavailable(reply) : reply.send(result.rows[0]);
  });

  api.delete<{ Params: RecipeParams }>(descriptionPath, async (request, reply) => {
    const access: Access | null = await noteAccess(pool, request, reply);
    if (access === null) return reply;

    const result: QueryResult<{ id: string }> = await pool.query(
      `${readableRecipeSql}, removed AS (
         DELETE FROM recipe_description_sticky_note AS sticky USING readable_recipe
         WHERE sticky.recipe_id = readable_recipe.id AND sticky.principal_id = $1
       )
       SELECT id FROM readable_recipe`,
      access,
    );
    return result.rows[0] === undefined ? unavailable(reply) : reply.code(204).send();
  });

  api.put<{ Params: StepParams }>(stepPath, async (request, reply) => {
    const access: Access | null = await noteAccess(pool, request, reply);
    if (access === null) return reply;

    const note: NoteInput | null = parseNote(request.body);
    if (note === null) return invalidNote(reply);

    const result: QueryResult<Note> = await pool.query(
      `${readableStepsSql}
       INSERT INTO recipe_step_sticky_note (step_id, principal_id, body, color)
       SELECT step.id, $1, $5, $6
       FROM recipe_step AS step
       INNER JOIN readable_steps ON readable_steps.id = step.id
       WHERE step.id = $4
       FOR KEY SHARE OF step
       ON CONFLICT (step_id, principal_id) DO UPDATE SET body = EXCLUDED.body, color = EXCLUDED.color
       RETURNING step_id AS "stepId", body, color`,
      [...access, request.params.stepId, note.body, note.color],
    );
    return result.rows[0] === undefined ? unavailable(reply) : reply.send(result.rows[0]);
  });

  api.delete<{ Params: StepParams }>(stepPath, async (request, reply) => {
    const access: Access | null = await noteAccess(pool, request, reply);
    if (access === null) return reply;

    const result: QueryResult<{ id: string }> = await pool.query(
      `${readableStepsSql}, target AS (
         SELECT id FROM readable_steps WHERE id = $4
       ), removed AS (
         DELETE FROM recipe_step_sticky_note AS sticky USING target
         WHERE sticky.step_id = target.id AND sticky.principal_id = $1
       )
       SELECT id FROM target`,
      [...access, request.params.stepId],
    );
    return result.rows[0] === undefined ? unavailable(reply) : reply.code(204).send();
  });
}

type Access = [principalId: string, recipeId: string, shareTokenHash: Buffer | null];

async function noteAccess(
  pool: Pool,
  request: FastifyRequest<{ Params: RecipeParams | StepParams }>,
  reply: FastifyReply,
): Promise<Access | null> {
  reply.header('Cache-Control', 'private, no-store');
  const user: Awaited<ReturnType<typeof currentSessionUser>> = await currentSessionUser(
    pool,
    request,
  );
  if (user === null) {
    reply.code(401).send({ code: 'AUTHENTICATION_REQUIRED', error: 'Authentication is required.' });
    return null;
  }
  if (user.password_change_required) {
    reply.code(403).send({
      code: 'PASSWORD_CHANGE_REQUIRED',
      error: 'A password change is required before continuing.',
    });
    return null;
  }

  const { publicId }: RecipeParams = request.params;
  const shareToken: string | string[] | undefined = request.headers['x-recipe-share-token'];
  if (
    !uuidPattern.test(publicId) ||
    ('stepId' in request.params && !uuidPattern.test(request.params.stepId)) ||
    (shareToken !== undefined && typeof shareToken !== 'string')
  ) {
    unavailable(reply);
    return null;
  }
  const tokenHash: Buffer | null =
    shareToken === undefined ? null : createHash('sha256').update(shareToken).digest();
  return [user.principal_id, publicId, tokenHash];
}

function unavailable(reply: FastifyReply): FastifyReply {
  return reply.code(404).send({
    code: 'STICKY_NOTE_TARGET_NOT_FOUND',
    error: 'The recipe or step is unavailable.',
  });
}

function invalidNote(reply: FastifyReply): FastifyReply {
  return reply
    .code(422)
    .send({ code: 'INVALID_STICKY_NOTE', error: 'The sticky note is invalid.' });
}

function parseNote(value: unknown): NoteInput | null {
  if (typeof value !== 'object' || value === null) return null;
  const { body, color } = value as Partial<NoteInput>;
  if (typeof body !== 'string' || typeof color !== 'string' || !colors.has(color)) return null;
  const content: string = body.trim();
  if (content.length === 0 || content.length > 4000 || content.includes('\0')) return null;
  return { body: content, color };
}
