import type { ChangeEvent, JSX } from 'react';
import type { RecipeImportTranslation } from './translations';
import type { ImportMode, ImportPreview, ImportRecipeOption, ImportVariant } from './types';

interface Properties {
  preview: ImportPreview;
  text: RecipeImportTranslation;
  mode: ImportMode;
  targetId: string;
  referencedRecipeId?: string;
  sourceKey: string;
  onMode: (mode: ImportMode) => void;
  onTarget: (targetId: string) => void;
  onSource: (sourceKey: string) => void;
}

export default function ImportDestination(properties: Properties): JSX.Element {
  const { preview, text, mode }: Properties = properties;
  const variants: ImportVariant[] = preview.document.recipe.variants;
  return (
    <>
      {properties.referencedRecipeId !== undefined ? (
        <p>{text.destination.referencedRecipeHint}</p>
      ) : preview.permissions.canUpdateRecipe ? (
        <label>
          {text.destination.label}
          <select
            value={mode}
            onChange={(event: ChangeEvent<HTMLSelectElement>): void =>
              properties.onMode(event.currentTarget.value as ImportMode)
            }
          >
            {preview.permissions.canCreateRecipe ? (
              <option value="CREATE">{text.destination.create}</option>
            ) : null}
            <option value="UPDATE">{text.destination.update}</option>
            {preview.permissions.canCreateVariants ? (
              <option value="ADD_VARIANT">{text.destination.addVariant}</option>
            ) : null}
          </select>
        </label>
      ) : null}
      {mode === 'CREATE' ? null : (
        <>
          <label>
            {text.destination.target}
            <select
              required
              disabled={properties.referencedRecipeId !== undefined}
              value={properties.targetId}
              onChange={(event: ChangeEvent<HTMLSelectElement>): void =>
                properties.onTarget(event.currentTarget.value)
              }
            >
              <option value="" disabled>
                {text.destination.choose}
              </option>
              {preview.recipes
                .filter(
                  (recipe: ImportRecipeOption): boolean =>
                    properties.referencedRecipeId === undefined ||
                    recipe.publicId === properties.referencedRecipeId,
                )
                .map((recipe: ImportRecipeOption): JSX.Element => (
                  <option key={recipe.publicId} value={recipe.publicId}>
                    {recipe.title} (/{recipe.slug})
                  </option>
                ))}
            </select>
          </label>
          {properties.referencedRecipeId !== undefined &&
          !preview.recipes.some(
            (recipe: ImportRecipeOption): boolean =>
              recipe.publicId === properties.referencedRecipeId,
          ) ? (
            <p className="message" role="alert">
              {text.errors.RECIPE_NOT_FOUND}
            </p>
          ) : null}
          <p className="hint">
            {mode === 'UPDATE' ? text.destination.updateHint : text.destination.variantHint}
          </p>
        </>
      )}
      {mode === 'ADD_VARIANT' && variants.length > 1 ? (
        <label>
          {text.destination.sourceVariant}
          <select
            value={properties.sourceKey}
            onChange={(event: ChangeEvent<HTMLSelectElement>): void =>
              properties.onSource(event.currentTarget.value)
            }
          >
            {variants.map((variant: ImportVariant): JSX.Element => (
              <option key={variant.key} value={variant.key}>
                {variant.name} (/{variant.slug})
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </>
  );
}
