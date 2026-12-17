CREATE TABLE recipe_revision_name_alias (
  recipe_revision_id uuid NOT NULL REFERENCES recipe_revision(id) ON DELETE CASCADE,
  alias text NOT NULL CHECK (alias = btrim(alias) AND char_length(alias) BETWEEN 1 AND 240),
  sort_order integer NOT NULL CHECK (sort_order BETWEEN 1 AND 20),
  PRIMARY KEY (recipe_revision_id, sort_order),
  UNIQUE (recipe_revision_id, alias)
);

CREATE FUNCTION recipe_revision_search_match_rank(
  revision_id uuid, title text, summary text, search_text text
)
RETURNS integer
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN normalize_search_text(search_text) = '' THEN 0
    ELSE LEAST(
      recipe_search_match_rank(title, summary, search_text),
      (SELECT min(recipe_search_match_rank(alias, NULL, search_text))
       FROM recipe_revision_name_alias
       WHERE recipe_revision_id = revision_id)
    )
  END;
$$;
