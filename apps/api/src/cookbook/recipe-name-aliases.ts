import type { PoolClient } from 'pg';

export function parseRecipeNameAliases(value: unknown): string[] | null {
  if (
    !Array.isArray(value) ||
    value.length > 20 ||
    !value.every(
      (alias: unknown): alias is string =>
        typeof alias === 'string' &&
        [...alias].length <= 240 &&
        alias.trim().length > 0 &&
        !/[\r\n\0]/.test(alias),
    )
  ) {
    return null;
  }

  return [...new Set(value.map((alias: string): string => alias.trim()))];
}

export function recipeNameAliasesSql(revision: string): string {
  return `ARRAY(
    SELECT alias FROM recipe_revision_name_alias
    WHERE recipe_revision_id = ${revision}.id ORDER BY sort_order
  )`;
}

export async function replaceRecipeNameAliases(
  client: PoolClient,
  revisionId: string,
  aliases: string[],
): Promise<void> {
  await client.query('DELETE FROM recipe_revision_name_alias WHERE recipe_revision_id = $1', [
    revisionId,
  ]);
  if (aliases.length === 0) return;

  await client.query(
    `INSERT INTO recipe_revision_name_alias (recipe_revision_id, alias, sort_order)
     SELECT $1, alias, sort_order FROM unnest($2::text[]) WITH ORDINALITY AS names(alias, sort_order)`,
    [revisionId, aliases],
  );
}
