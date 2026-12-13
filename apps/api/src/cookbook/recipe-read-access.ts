// These predicates use the recipe and tenant aliases in published cookbook queries.
export const publishedRecipeVisibilitySql: string = `
  (COALESCE(recipe.visibility_override, tenant.default_recipe_visibility) = 'PUBLIC'
    OR (COALESCE(recipe.visibility_override, tenant.default_recipe_visibility) = 'MEMBERS_ONLY'
      AND EXISTS (
        SELECT 1 FROM tenant_membership
        WHERE tenant_membership.tenant_id = recipe.tenant_id
          AND tenant_membership.principal_id = $1
      ))
    OR (COALESCE(recipe.visibility_override, tenant.default_recipe_visibility) = 'PRIVATE'
      AND EXISTS (
        SELECT 1 FROM tenant_membership_role
        INNER JOIN tenant_role_permission ON tenant_role_permission.tenant_role_id = tenant_membership_role.tenant_role_id
        WHERE tenant_membership_role.tenant_id = recipe.tenant_id
          AND tenant_membership_role.principal_id = $1
          AND tenant_role_permission.permission_code = 'recipe:visibility-update'
      )))
`;

export function activeRecipeShareLinkSql(tokenHashParameter: string): string {
  return `EXISTS (
    SELECT 1 FROM recipe_share_link
    WHERE recipe_share_link.recipe_id = recipe.id
      AND recipe_share_link.token_hash = ${tokenHashParameter}
      AND recipe_share_link.revoked_at IS NULL
      AND (recipe_share_link.expires_at IS NULL OR recipe_share_link.expires_at > now())
  )`;
}
