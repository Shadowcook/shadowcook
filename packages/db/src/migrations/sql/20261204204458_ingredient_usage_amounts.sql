ALTER TABLE ingredient_usage
  ADD COLUMN amount_max numeric(24, 12),
  ADD COLUMN amount_text text,
  ADD CONSTRAINT ingredient_usage_amount_range_check
    CHECK (amount_max IS NULL OR (amount IS NOT NULL AND amount_max >= amount)),
  ADD CONSTRAINT ingredient_usage_amount_text_check
    CHECK (amount_text IS NULL OR
      (amount IS NULL AND amount_max IS NULL AND amount_text ~ '[^[:space:]]')),
  ADD CONSTRAINT ingredient_usage_special_amount_check
    CHECK (special_kind IS NULL OR (amount_max IS NULL AND amount_text IS NULL));
