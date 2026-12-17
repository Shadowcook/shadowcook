import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResult } from 'pg';
import { currentSessionUser } from '../auth/session.js';
import type { AuthenticatedSessionUser } from '../auth/session.js';
import { recipeImageSql } from './recipe-image-routes.js';
import { publishedRecipeVisibilitySql } from './recipe-read-access.js';
import { isRecipeDiet, recipeDietFilterValues, variantDietFilterSql } from './recipe-facts.js';

interface GlobalRecipeSearchQuery {
  recipeFilter?: unknown;
  diet?: unknown;
  page?: unknown;
}

interface GlobalRecipeMatch {
  public_id: string;
  slug: string;
  title: string;
  summary: string | null;
  image_url: string | null;
  cookbook_slug: string;
  cookbook_name: string;
}

const pageSize: number = 50;

export function registerGlobalRecipeSearch(api: FastifyInstance, pool: Pool): void {
  api.get('/cookbook/recipe-search', async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'private, no-store');
    const user: AuthenticatedSessionUser | null = await currentSessionUser(pool, request);
    if (user?.password_change_required === true) {
      return reply.code(403).send({
        code: 'PASSWORD_CHANGE_REQUIRED',
        error: 'A password change is required before continuing.',
      });
    }
    const query: GlobalRecipeSearchQuery = request.query as GlobalRecipeSearchQuery;
    if (query.diet !== undefined && !isRecipeDiet(query.diet)) {
      return reply
        .code(400)
        .send({ code: 'INVALID_RECIPE_FILTER', error: 'The diet filter is invalid.' });
    }
    const filter: string =
      typeof query.recipeFilter === 'string' ? query.recipeFilter.trim().slice(0, 200) : '';
    const page: number = searchPage(query.page);
    if (filter === '') return reply.send({ recipes: [], page, hasNextPage: false });

    const diets: string[] | null = isRecipeDiet(query.diet)
      ? recipeDietFilterValues(query.diet)
      : null;
    const matches: QueryResult<GlobalRecipeMatch> = await pool.query<GlobalRecipeMatch>(
      `SELECT recipe.public_id, recipe.slug, recipe_revision.title, recipe_revision.summary,
              ${recipeImageSql('recipe_revision')},
              tenant.slug AS cookbook_slug, tenant.display_name AS cookbook_name
       FROM ordinary_recipe AS recipe
       INNER JOIN tenant ON tenant.id = recipe.tenant_id
       INNER JOIN recipe_revision ON recipe_revision.id = recipe.published_revision_id
       CROSS JOIN LATERAL (
         SELECT recipe_revision_search_match_rank(
           recipe_revision.id, recipe_revision.title, recipe_revision.summary, $2
         ) AS rank
       ) AS search
       WHERE recipe.deleted_at IS NULL
         AND normalize_search_text($2) <> ''
         AND search.rank < 5
         AND COALESCE(recipe.discoverability_override, tenant.default_recipe_discoverability) = 'DISCOVERABLE'
         AND ${publishedRecipeVisibilitySql}
         AND ($3::text[] IS NULL OR ${variantDietFilterSql('recipe_revision', '$3::text[]')})
       ORDER BY search.rank, recipe_revision.title, recipe.public_id
       LIMIT $4 OFFSET $5`,
      [user?.principal_id ?? null, filter, diets, pageSize + 1, (page - 1) * pageSize],
    );
    return reply.send({
      recipes: matches.rows.slice(0, pageSize),
      page,
      hasNextPage: matches.rows.length > pageSize,
    });
  });
}

function searchPage(value: unknown): number {
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value)) return 1;
  const page: number = Number(value);
  return page <= 2147483647 ? page : 1;
}
