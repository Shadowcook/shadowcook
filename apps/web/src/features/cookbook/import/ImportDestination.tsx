import ImportTargetSearch from './ImportTargetSearch';
import type { ChangeEvent, JSX } from 'react';
import type { RecipeImportTranslation } from './translations';
import type { ImportMode, ImportPreview, ImportRecipeOption, ImportVariant } from './types';

interface Properties {
  preview: ImportPreview;
  text: RecipeImportTranslation;
  mode: ImportMode;
  target: ImportRecipeOption | null;
  tenantSlug: string;
  title: string;
  referencedRecipeId?: string;
  sourceKey: string;
  onMode: (mode: ImportMode) => void;
  onTarget: (target: ImportRecipeOption) => void;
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
          {properties.referencedRecipeId === undefined ? (
            <ImportTargetSearch
              tenantSlug={properties.tenantSlug}
              title={properties.title}
              selected={properties.target}
              text={text}
              onSelect={properties.onTarget}
            />
          ) : properties.target === null ? (
            <p className="message" role="alert">
              {text.errors.RECIPE_NOT_FOUND}
            </p>
          ) : (
            <label>
              {text.destination.target}
              <input readOnly value={`${properties.target.title} (/${properties.target.slug})`} />
            </label>
          )}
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
