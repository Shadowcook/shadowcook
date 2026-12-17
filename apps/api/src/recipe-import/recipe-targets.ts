import type { Pool, PoolClient, QueryResult } from 'pg';

export interface ImportRecipeOption {
  publicId: string;
  slug: string;
  title: string;
}

export async function referencedRecipeOption(
  client: PoolClient,
  tenantId: string,
  publicId: string,
): Promise<ImportRecipeOption[]> {
  const result: QueryResult<ImportRecipeOption> = await client.query<ImportRecipeOption>(
    `SELECT recipe.public_id AS "publicId", recipe.slug, revision.title
     FROM ordinary_recipe AS recipe
     INNER JOIN recipe_revision AS revision ON revision.id = COALESCE(recipe.draft_revision_id, recipe.published_revision_id)
     WHERE recipe.tenant_id = $1 AND recipe.public_id = $2 AND recipe.deleted_at IS NULL`,
    [tenantId, publicId],
  );
  return result.rows;
}

export async function searchImportRecipeTargets(
  pool: Pool,
  tenantId: string,
  search: string,
  suggest: boolean,
): Promise<ImportRecipeOption[]> {
  if (search.length === 0) return [];
  const result: QueryResult<ImportRecipeOption> = await pool.query<ImportRecipeOption>(
    `WITH search_query AS (
       SELECT lower(unaccent($2)) AS term
     ), search_tokens AS (
       SELECT DISTINCT token FROM regexp_split_to_table(normalize_search_text($2), ' ') AS token
       WHERE length(token) >= 3 AND $3
     ), targets AS (
       SELECT recipe.public_id AS "publicId", recipe.slug, revision.title,
         CASE
           WHEN normalized.title = search_query.term THEN 0
           WHEN normalized.slug = replace(search_query.term, '-', ' ') THEN 1
           WHEN starts_with(normalized.title, search_query.term) THEN 2
           WHEN strpos(normalized.title, search_query.term) > 0 THEN 3
           WHEN strpos(normalized.slug, replace(search_query.term, '-', ' ')) > 0 THEN 4
           WHEN normalize_search_text($2) <> ''
             AND recipe_search_match_rank(revision.title, NULL, $2) < 3 THEN 5
           ELSE 6
         END AS rank,
         (SELECT count(*) FROM search_tokens
           WHERE recipe_search_match_rank(revision.title, NULL, token) < 3) AS shared_terms
       FROM ordinary_recipe AS recipe
       INNER JOIN recipe_revision AS revision ON revision.id = COALESCE(recipe.draft_revision_id, recipe.published_revision_id)
       CROSS JOIN search_query
       CROSS JOIN LATERAL (
         SELECT lower(unaccent(revision.title)) AS title, replace(recipe.slug, '-', ' ') AS slug
       ) AS normalized
       WHERE recipe.tenant_id = $1 AND recipe.deleted_at IS NULL
     )
     SELECT "publicId", slug, title
     FROM targets
     WHERE rank < 6 OR shared_terms > 0
     ORDER BY rank, shared_terms DESC, abs(length(title) - length($2)), lower(title), "publicId"
     LIMIT $4`,
    [tenantId, search, suggest, suggest ? 10 : 25],
  );
  return result.rows;
}
