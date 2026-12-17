import { useEffect, useRef, useState } from 'react';
import type { JSX, RefObject, SubmitEvent } from 'react';
import type { Translation } from '../../../i18n';
import {
  useRecipeSlugAvailability,
  type RecipeSlugStatus,
} from '../model/use-recipe-slug-availability';
import type { Category } from '../model/types';
import {
  importedRecipeSlug,
  changeImportVariantName,
  importVariantSlugStatus,
  importMappings,
  initialImportChoices,
  recipeWithVariantDetails,
  suggestedImportCategories,
} from './model';
import type {
  ImportChoice,
  ImportDocument,
  ImportMapping,
  ImportMode,
  ImportTarget,
  ImportStep,
  ImportStepReference,
  ImportEntry,
  ImportSuggestions,
  ImportPreview,
  ImportRecipeOption,
  ImportReviewSubmission,
  ImportVariant,
  ImportVariantDetails,
} from './types';
import ImportDestination from './ImportDestination';
import ImportMappingTable from './ImportMappingTable';
import ImportRecipeDetails from './ImportRecipeDetails';
import ImportRecipePreview from './ImportRecipePreview';
import ImportWizardProgress from './ImportWizardProgress';

type ReviewStep = 0 | 1 | 2;

interface Properties {
  preview: ImportPreview;
  categories: readonly Category[];
  tenantSlug: string;
  text: Translation;
  busy: boolean;
  active: boolean;
  onBack: () => void;
  onError: (error: unknown) => void;
  onSubmit: (submission: ImportReviewSubmission) => Promise<void>;
}

export default function ImportReview(properties: Properties): JSX.Element {
  const { preview, text }: Properties = properties;
  const reference: ImportStepReference | undefined = preview.document.recipe.steps.find(
    (step: ImportStep | ImportStepReference): step is ImportStepReference => 'targetStep' in step,
  );
  const referencedRecipeId: string | undefined = reference?.targetStep.recipePublicId.toLowerCase();
  const [mode, setMode] = useState<ImportMode>(
    referencedRecipeId !== undefined
      ? 'ADD_VARIANT'
      : preview.permissions.canCreateRecipe
        ? 'CREATE'
        : 'UPDATE',
  );
  const [selectedTarget, setSelectedTarget] = useState<ImportRecipeOption | null>(null);
  const targetRecipe: ImportRecipeOption | null =
    referencedRecipeId === undefined
      ? selectedTarget
      : (preview.recipes.find(
          (recipe: ImportRecipeOption): boolean => recipe.publicId === referencedRecipeId,
        ) ?? null);
  const [sourceKey, setSourceKey] = useState<string>(
    preview.document.recipe.variants.find((variant: ImportVariant): boolean => variant.isDefault)!
      .key,
  );
  const [step, setStep] = useState<ReviewStep>(0);
  const [ingredients, setIngredients] = useState<ImportChoice[]>(
    initialImportChoices(preview.ingredients, preview.document.ingredients),
  );
  const [units, setUnits] = useState<ImportChoice[]>(
    initialImportChoices(preview.units, preview.document.units),
  );
  const [title, setTitle] = useState<string>(preview.document.recipe.title);
  const [slug, setSlug] = useState<string>(importedRecipeSlug(preview.document.recipe.title));
  const [categories, setCategories] = useState<string[]>(
    suggestedImportCategories(preview.document.recipe.categoryPaths ?? [], properties.categories),
  );
  const [variantDetails, setVariantDetails] = useState<ImportVariantDetails[]>(
    preview.document.recipe.variants.map((variant: ImportVariant): ImportVariantDetails =>
      changeImportVariantName(variant, variant.name, text.recipeEditor.variantDefault),
    ),
  );
  const [incomplete, setIncomplete] = useState<boolean>(false);
  const heading: RefObject<HTMLHeadingElement | null> = useRef<HTMLHeadingElement>(null);
  const status: RecipeSlugStatus = useRecipeSlugAvailability(
    properties.tenantSlug,
    mode === 'CREATE' ? slug : '',
    null,
    null,
  );
  const addingVariant: boolean = mode === 'ADD_VARIANT';
  const variants: ImportVariant[] = addingVariant
    ? preview.document.recipe.variants.filter(
        (variant: ImportVariant): boolean => variant.key === sourceKey,
      )
    : preview.document.recipe.variants;
  const editedVariants: ImportVariantDetails[] = variantDetails.filter(
    (variant: ImportVariantDetails): boolean => !addingVariant || variant.key === sourceKey,
  );
  const variantsAllowed: boolean =
    mode === 'ADD_VARIANT'
      ? preview.permissions.canUpdateRecipe && preview.permissions.canCreateVariants
      : mode === 'UPDATE' || preview.permissions.canCreateVariants || variants.length === 1;
  const targetId: string | undefined = targetRecipe?.publicId;
  const targetAvailable: boolean = mode === 'CREATE' || targetId !== undefined;
  const document: ImportDocument = recipeWithVariantDetails(
    preview.document,
    editedVariants,
    text.recipeEditor.variantDefault,
  );
  if (addingVariant) {
    const variant: ImportVariant = document.recipe.variants.find(
      (candidate: ImportVariant): boolean => candidate.key === sourceKey,
    )!;
    const stepKeys: Set<string> = new Set(variant.includedStepKeys);
    document.recipe.steps = document.recipe.steps.filter(
      (step: ImportStep | ImportStepReference): boolean => stepKeys.has(step.key),
    );
    document.recipe.variants = [{ ...variant, isDefault: true, isVisible: true }];
  } else {
    document.recipe.title = title.trim();
  }
  const entries: ImportEntry[] = document.recipe.steps.flatMap(
    (step: ImportStep | ImportStepReference): ImportEntry[] =>
      'targetStep' in step ? [] : step.entries,
  );
  const ingredientKeys: Set<string | undefined> = new Set(
    entries.map((entry: ImportEntry): string | undefined => entry.ingredientKey),
  );
  const unitKeys: Set<string | undefined> = new Set(
    entries.map((entry: ImportEntry): string | undefined => entry.unitKey),
  );
  const ingredientSuggestions: ImportSuggestions[] = preview.ingredients.filter(
    (suggestion: ImportSuggestions): boolean => ingredientKeys.has(suggestion.key),
  );
  const unitSuggestions: ImportSuggestions[] = preview.units.filter(
    (suggestion: ImportSuggestions): boolean => unitKeys.has(suggestion.key),
  );
  const headings: string[] = [
    text.recipeImport.wizard.overview,
    text.recipeImport.wizard.details,
    text.recipeImport.wizard.mapping,
  ];
  useEffect((): void => {
    if (properties.active) heading.current?.focus();
  }, [step, properties.active]);

  function changeTitle(value: string): void {
    if (slug === importedRecipeSlug(title)) setSlug(importedRecipeSlug(value));
    setTitle(value);
  }
  function updateChoice(updated: ImportChoice, isUnit: boolean): void {
    const update: (current: ImportChoice[]) => ImportChoice[] = (
      current: ImportChoice[],
    ): ImportChoice[] =>
      current.map((choice: ImportChoice): ImportChoice =>
        choice.key === updated.key ? updated : choice,
      );
    if (isUnit) setUnits(update);
    else setIngredients(update);
  }
  function previous(): void {
    setIncomplete(false);
    if (step === 0) properties.onBack();
    else setStep(step === 2 ? 1 : 0);
  }
  async function advance(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (properties.busy) return;
    if (step === 0) {
      setStep(1);
      return;
    }
    if (
      !targetAvailable ||
      (!addingVariant && (title.trim().length === 0 || title.length > 240)) ||
      editedVariants.some(
        (variant: ImportVariantDetails): boolean =>
          importVariantSlugStatus(variant, editedVariants) !== 'valid',
      ) ||
      (mode === 'CREATE' &&
        (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
          slug.length > 160 ||
          status === 'conflict' ||
          status === 'invalid' ||
          status === 'checking')) ||
      !variantsAllowed
    ) {
      setIncomplete(true);
      if (step === 2) setStep(1);
      return;
    }
    if (step === 1) {
      setIncomplete(false);
      setStep(2);
      return;
    }
    const ingredientMappings: ImportMapping[] | null = importMappings(
      ingredients.filter((choice: ImportChoice): boolean => ingredientKeys.has(choice.key)),
      false,
    );
    const unitMappings: ImportMapping[] | null = importMappings(
      units.filter((choice: ImportChoice): boolean => unitKeys.has(choice.key)),
      true,
    );
    if (ingredientMappings === null || unitMappings === null) {
      setIncomplete(true);
      return;
    }
    setIncomplete(false);
    const target: ImportTarget | undefined =
      mode === 'CREATE'
        ? undefined
        : mode === 'UPDATE'
          ? { mode, recipePublicId: targetId! }
          : { mode, recipePublicId: targetId!, variantKey: sourceKey };
    await properties.onSubmit({
      document,
      target,
      slug: mode === 'CREATE' ? slug : undefined,
      categoryPublicIds: addingVariant ? undefined : categories,
      ingredients: ingredientMappings,
      units: unitMappings,
    });
  }
  return (
    <form className="recipe-import__review" onSubmit={advance} noValidate>
      <ImportWizardProgress step={step + 1} text={text} />
      <h2 ref={heading} tabIndex={-1}>
        {headings[step]}
      </h2>
      <fieldset disabled={properties.busy}>
        {step === 0 ? (
          <ImportRecipePreview document={document} text={text} />
        ) : step === 1 ? (
          <>
            <ImportDestination
              preview={preview}
              text={text.recipeImport}
              mode={mode}
              target={targetRecipe}
              tenantSlug={properties.tenantSlug}
              title={title}
              referencedRecipeId={referencedRecipeId}
              sourceKey={sourceKey}
              onMode={setMode}
              onTarget={setSelectedTarget}
              onSource={setSourceKey}
            />
            <ImportRecipeDetails
              text={text}
              showRecipeFields={!addingVariant}
              showSlug={mode === 'CREATE'}
              title={title}
              slug={slug}
              slugStatus={status}
              categories={properties.categories}
              selectedCategoryIds={categories}
              variants={
                addingVariant
                  ? variants.map((variant: ImportVariant): ImportVariant => ({
                      ...variant,
                      isDefault: false,
                    }))
                  : variants
              }
              variantDetails={editedVariants}
              onSlug={setSlug}
              onTitle={changeTitle}
              onCategories={setCategories}
              onVariantDetails={(updated: ImportVariantDetails[]): void => {
                setVariantDetails((current: ImportVariantDetails[]): ImportVariantDetails[] =>
                  current.map(
                    (detail: ImportVariantDetails): ImportVariantDetails =>
                      updated.find(
                        (candidate: ImportVariantDetails): boolean => candidate.key === detail.key,
                      ) ?? detail,
                  ),
                );
              }}
            />
          </>
        ) : (
          <>
            <p>{text.recipeImport.mappingHint}</p>
            <ImportMappingTable
              suggestions={ingredientSuggestions}
              entities={preview.document.ingredients}
              choices={ingredients}
              isUnit={false}
              canCreate={preview.permissions.canCreateIngredients}
              canAddAliases={preview.permissions.canAddIngredientAliases}
              disabled={properties.busy}
              tenantSlug={properties.tenantSlug}
              text={text}
              onChange={(choice: ImportChoice): void => updateChoice(choice, false)}
              onError={properties.onError}
            />
            <ImportMappingTable
              suggestions={unitSuggestions}
              entities={preview.document.units}
              choices={units}
              isUnit
              canCreate={preview.permissions.canCreateUnits}
              canAddAliases={false}
              disabled={properties.busy}
              tenantSlug={properties.tenantSlug}
              text={text}
              onChange={(choice: ImportChoice): void => updateChoice(choice, true)}
              onError={properties.onError}
            />
            {(preview.document.recipeReferences?.length ?? 0) === 0 ? null : (
              <p className="hint">{text.recipeImport.referenceHint}</p>
            )}
          </>
        )}
        {step === 1 && !variantsAllowed ? (
          <p className="message" role="alert">
            {text.recipeImport.errors.IMPORT_CREATE_PERMISSION_REQUIRED}
          </p>
        ) : null}
        {incomplete ? (
          <p className="message" role="alert">
            {text.recipeImport.errors.incomplete}
          </p>
        ) : null}
        <div className="recipe-import__actions">
          <button type="button" className="button--secondary" onClick={previous}>
            {text.recipeImport.wizard.previous}
          </button>
          <button type="submit" disabled={properties.busy || (step === 1 && status === 'checking')}>
            {properties.busy
              ? text.recipeImport.submitting
              : step === 2
                ? text.recipeImport.wizard.finish
                : text.recipeImport.wizard.next}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
