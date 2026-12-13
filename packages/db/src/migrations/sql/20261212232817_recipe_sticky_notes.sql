CREATE TABLE recipe_step_sticky_note (
  step_id uuid NOT NULL REFERENCES recipe_step(id) ON DELETE CASCADE,
  principal_id uuid NOT NULL REFERENCES principal(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000 AND body ~ '[^[:space:]]'),
  color text NOT NULL CHECK (color IN ('yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'teal', 'green')),
  PRIMARY KEY (step_id, principal_id)
);

CREATE INDEX recipe_step_sticky_note_principal_idx ON recipe_step_sticky_note(principal_id);

CREATE TABLE recipe_description_sticky_note (
  recipe_id uuid NOT NULL REFERENCES recipe(id) ON DELETE CASCADE,
  principal_id uuid NOT NULL REFERENCES principal(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000 AND body ~ '[^[:space:]]'),
  color text NOT NULL CHECK (color IN ('yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'teal', 'green')),
  PRIMARY KEY (recipe_id, principal_id)
);

CREATE INDEX recipe_description_sticky_note_principal_idx ON recipe_description_sticky_note(principal_id);
