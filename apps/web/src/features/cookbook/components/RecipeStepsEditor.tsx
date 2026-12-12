import { formatIngredientAmount } from '../model/ingredient-amount';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { ChangeEvent, JSX, MouseEvent, Ref, RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Translation } from '../../../i18n';
import { localizedUnitSymbol, type UnitTranslations } from '../../../i18n/unit-localization';
import { request } from '../../../lib/api/client';
import { createBrowserUuid } from '../../../lib/browser/uuid';
import AdminIcon from '../../../components/AdminIcon';
import MessageDialog from '../../../components/MessageDialog';
import RecipeEditorSaveButton from './RecipeEditorSaveButton';
import IngredientPicker from './IngredientPicker';
import RecipeLinkPicker from './RecipeLinkPicker';
import type { DraftVariant } from './RecipeVariantsEditor';
import { refreshStepVariants, setStepVariant, stepVariantKeys } from '../model/step-variants';
import { recipeRequestError } from '../model/recipe-request-error';

interface Unit {
  publicId: string;
  symbol: string;
  translations: UnitTranslations;
}
interface Usage {
  ingredientPublicId: string;
  ingredientAliasPublicId: string;
  ingredientName: string;
  textOverride: string;
  specialKind: string;
  amount: string;
  unitPublicId: string;
  note: string;
  isOptional: boolean;
  isFreeTextMode: boolean;
}
interface LoadedUsage extends Omit<Usage, 'amount'> {
  amount: string | null;
  amountMax: string | null;
  amountText: string | null;
}
interface SavedUsage {
  ingredientPublicId: string;
  ingredientAliasPublicId: string;
  textOverride: string;
  specialKind: string;
  amount: string;
  unitPublicId: string;
  note: string;
  isOptional: boolean;
}
interface SavedStep {
  id: string;
  includedVariantKeys?: string[];
  instruction: string;
  ingredients: SavedUsage[];
}
interface Step {
  id: string;
  instruction: string;
  ingredients: Usage[];
}
interface RecipeLinkSelection {
  stepIndex: number;
  start: number;
  end: number;
  search: string;
}
interface LinkedRecipe {
  publicId: string;
  title: string;
}
interface RecipeStepsEditorProperties {
  ref: Ref<RecipeStepsEditorHandle>;
  tenantSlug: string;
  recipePublicId: string;
  text: Translation;
  onDraftChanged: () => Promise<void>;
  variantsVersion: number;
  actionsContainer: HTMLDivElement | null;
  isBusy: boolean;
  onBusyChanged: (isBusy: boolean) => void;
  onPendingChanges: (hasChanges: boolean) => void;
}

export interface RecipeStepsEditorHandle {
  saveChanges: () => Promise<void>;
}
const emptyUsage: Usage = {
  ingredientPublicId: '',
  ingredientAliasPublicId: '',
  ingredientName: '',
  textOverride: '',
  specialKind: '',
  amount: '',
  unitPublicId: '',
  note: '',
  isOptional: false,
  isFreeTextMode: false,
};

export default function RecipeStepsEditor(properties: RecipeStepsEditorProperties): JSX.Element {
  const [steps, setSteps] = useState<Step[]>([]);
  const savedStepsState: RefObject<Step[] | null> = useRef<Step[] | null>(null);
  const instructionRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const [units, setUnits] = useState<Unit[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [message, setMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const changedMembershipIds: RefObject<Set<string>> = useRef<Set<string>>(new Set<string>());
  const stepIdsByKey: RefObject<Map<string, string>> = useRef<Map<string, string>>(
    new Map<string, string>(),
  );
  const editedStepIds: RefObject<Set<string>> = useRef<Set<string>>(new Set<string>());
  const [variants, setVariants] = useState<DraftVariant[]>([]);
  const [recipeLinkSelection, setRecipeLinkSelection] = useState<RecipeLinkSelection | null>(null);
  const base: string = `/cookbook/tenants/${encodeURIComponent(properties.tenantSlug)}/recipes/${properties.recipePublicId}/draft`;
  async function loadEditor(): Promise<void> {
    setIsLoading(true);
    setMessage('');
    try {
      const [stepResponse, catalogue] = await Promise.all([
        request<{
          steps: Array<{
            id: string;
            stepKey: string;
            instruction: string;
            ingredients: LoadedUsage[];
          }>;
        }>(`${base}/steps`),
        request<{ units: Unit[] }>(
          `/cookbook/tenants/${encodeURIComponent(properties.tenantSlug)}/editor-catalogue`,
        ),
      ]);
      const loadedSteps: unknown = stepResponse.steps;
      const loadedUnits: unknown = catalogue.units;
      if (!Array.isArray(loadedSteps) || !Array.isArray(loadedUnits)) {
        setMessage(properties.text.errors.requestFailed);
        return;
      }
      stepIdsByKey.current = new Map(
        loadedSteps.map((step): [string, string] => [step.stepKey, step.id]),
      );
      const loaded: Step[] = loadedSteps.map((step): Step => ({
        id: step.id,
        instruction: step.instruction,
        ingredients: Array.isArray(step.ingredients)
          ? step.ingredients.map((usage: LoadedUsage): Usage => ({
              ...emptyUsage,
              ...usage,
              ingredientPublicId: usage.ingredientPublicId ?? '',
              ingredientAliasPublicId: usage.ingredientAliasPublicId ?? '',
              ingredientName: usage.ingredientName ?? '',
              textOverride: usage.textOverride ?? '',
              specialKind: usage.specialKind ?? '',
              amount: formatIngredientAmount(
                usage.amount,
                usage.amountMax,
                usage.amountText,
                properties.text.locale,
              ),
              unitPublicId: usage.unitPublicId ?? '',
              note: usage.note ?? '',
              isFreeTextMode:
                (usage.textOverride ?? '').trim().length > 0 &&
                (usage.specialKind ?? '').length === 0,
            }))
          : [],
      }));
      savedStepsState.current = loaded;
      setSteps(loaded);
      setUnits(loadedUnits);
      try {
        const variantResponse: { variants: DraftVariant[] } = await request<{
          variants: DraftVariant[];
        }>(`${base}/variants`);
        setVariants(Array.isArray(variantResponse.variants) ? variantResponse.variants : []);
      } catch (_error: unknown) {
        setVariants([]);
      }
    } catch (_error: unknown) {
      setMessage(properties.text.errors.requestFailed);
    } finally {
      setIsLoading(false);
    }
  }
  useEffect((): void => {
    void loadEditor();
  }, [base, properties.tenantSlug, properties.text.errors.requestFailed]);
  const hasChanges: boolean =
    (savedStepsState.current !== null && steps !== savedStepsState.current) ||
    changedMembershipIds.current.size > 0;
  const { onPendingChanges } = properties;
  useEffect((): void => {
    onPendingChanges(hasChanges);
  }, [hasChanges, onPendingChanges]);
  useEffect((): (() => void) | undefined => {
    if (properties.variantsVersion === 0) return;
    let cancelled: boolean = false;
    void Promise.all([
      request<{ variants: DraftVariant[] }>(`${base}/variants`),
      request<{ steps: Array<{ id: string; stepKey: string }> }>(`${base}/steps`),
    ])
      .then(([response, stepResponse]): void => {
        const localIdByServerId: Map<string, string> = new Map(
          stepResponse.steps.map((step): [string, string] => [
            step.id,
            stepIdsByKey.current.get(step.stepKey) ?? step.id,
          ]),
        );
        const loaded: DraftVariant[] = response.variants.map(
          (variant: DraftVariant): DraftVariant => ({
            ...variant,
            overrides: variant.overrides.map((override) => ({
              ...override,
              stepId: localIdByServerId.get(override.stepId) ?? override.stepId,
            })),
          }),
        );
        if (!cancelled)
          setVariants((current: DraftVariant[]): DraftVariant[] =>
            refreshStepVariants(loaded, current, editedStepIds.current),
          );
      })
      .catch((error: unknown): void => {
        if (!cancelled) setErrorMessage(recipeRequestError(error, properties.text));
      });
    return (): void => {
      cancelled = true;
    };
  }, [base, properties.variantsVersion]);
  function updateStep(index: number, patch: Partial<Step>): void {
    setSteps((current): Step[] =>
      current.map((step, candidate): Step => (candidate === index ? { ...step, ...patch } : step)),
    );
  }
  function updateUsage(stepIndex: number, usageIndex: number, patch: Partial<Usage>): void {
    setSteps((current): Step[] =>
      current.map((step, candidate): Step =>
        candidate !== stepIndex
          ? step
          : {
              ...step,
              ingredients: step.ingredients.map((usage, usageCandidate): Usage =>
                usageCandidate === usageIndex ? { ...usage, ...patch } : usage,
              ),
            },
      ),
    );
  }
  function moveStep(index: number, direction: number): void {
    setSteps((current): Step[] => move(current, index, direction));
  }
  function addStep(afterIndex?: number): void {
    const newStep: Step = { id: createBrowserUuid(), instruction: '', ingredients: [] };
    editedStepIds.current.add(newStep.id);
    setVariants((current: DraftVariant[]): DraftVariant[] =>
      current.map((variant: DraftVariant): DraftVariant =>
        variant.isDefault
          ? {
              ...variant,
              overrides: [...variant.overrides, { stepId: newStep.id, state: 'INCLUDE' }],
            }
          : variant,
      ),
    );
    setRecipeLinkSelection(null);
    setSteps((current: Step[]): Step[] => {
      const insertionIndex: number = afterIndex === undefined ? current.length : afterIndex + 1;
      return [...current.slice(0, insertionIndex), newStep, ...current.slice(insertionIndex)];
    });
    window.requestAnimationFrame((): void => {
      instructionRefs.current.get(newStep.id)?.focus();
    });
  }
  function moveUsage(stepIndex: number, usageIndex: number, direction: number): void {
    setSteps((current): Step[] =>
      current.map((step, candidate): Step =>
        candidate !== stepIndex
          ? step
          : { ...step, ingredients: move(step.ingredients, usageIndex, direction) },
      ),
    );
  }
  function updateInstruction(stepIndex: number, value: string, cursor: number): void {
    updateStep(stepIndex, { instruction: value });
    const match: RecipeLinkSelection | null = recipeLinkSelectionAt(value, cursor, stepIndex);
    setRecipeLinkSelection(match);
  }
  function insertRecipeLink(recipe: LinkedRecipe): void {
    if (recipeLinkSelection === null) return;
    const step: Step | undefined = steps[recipeLinkSelection.stepIndex];
    if (step === undefined) return;
    const syntax: string = `{recipe:${recipe.publicId}}`;
    const instruction: string =
      step.instruction.slice(0, recipeLinkSelection.start) +
      syntax +
      step.instruction.slice(recipeLinkSelection.end);
    updateStep(recipeLinkSelection.stepIndex, { instruction });
    setRecipeLinkSelection(null);
  }
  function effectiveState(variant: DraftVariant, stepId: string): boolean {
    const local = (variant.overrides ?? []).find((override) => override.stepId === stepId);
    return local?.state === 'INCLUDE';
  }
  function toggleVariant(variant: DraftVariant, stepId: string): void {
    changedMembershipIds.current.add(stepId);
    editedStepIds.current.add(stepId);
    setVariants((current: DraftVariant[]): DraftVariant[] =>
      setStepVariant(
        current,
        variant.variantKey,
        stepId,
        !stepVariantKeys(current, stepId).includes(variant.variantKey),
      ),
    );
  }
  async function persistSteps(): Promise<void> {
    await request<void>(`${base}/steps`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ steps: savedSteps() }),
    });
    savedStepsState.current = steps;
    editedStepIds.current.clear();
    changedMembershipIds.current.clear();
    await properties.onDraftChanged();
    await loadEditor();
  }
  useImperativeHandle(properties.ref, (): RecipeStepsEditorHandle => ({
    async saveChanges(): Promise<void> {
      if (hasChanges) await persistSteps();
    },
  }));
  async function save(): Promise<void> {
    if (isLoading || isSaving || properties.isBusy) return;
    setIsSaving(true);
    properties.onBusyChanged(true);
    setMessage('');
    try {
      await persistSteps();
      setMessage(properties.text.recipeEditor.stepsSaved);
    } catch (error: unknown) {
      setErrorMessage(recipeRequestError(error, properties.text));
    } finally {
      setIsSaving(false);
      properties.onBusyChanged(false);
    }
  }
  function savedSteps(): SavedStep[] {
    return steps
      .filter((step: Step): boolean => step.instruction.trim().length > 0)
      .map((step: Step): SavedStep => ({
        id: step.id,
        ...(changedMembershipIds.current.has(step.id) && variants.length > 0
          ? { includedVariantKeys: stepVariantKeys(variants, step.id) }
          : {}),
        instruction: step.instruction,
        ingredients: step.ingredients.map((usage: Usage): SavedUsage => ({
          ingredientPublicId: usage.ingredientPublicId,
          ingredientAliasPublicId: usage.ingredientAliasPublicId,
          textOverride: usage.textOverride,
          specialKind: usage.specialKind,
          amount: usage.amount.trim(),
          unitPublicId: usage.unitPublicId,
          note: usage.note,
          isOptional: usage.isOptional,
        })),
      }));
  }
  if (isLoading) return <p className="empty-state">{properties.text.loading}</p>;
  return (
    <section className="recipe-steps-editor" inert={isSaving || properties.isBusy}>
      <div className="recipe-steps-editor__heading">
        <h2>{properties.text.recipeEditor.steps}</h2>
        <button type="button" onClick={(): void => addStep()}>
          {properties.text.recipeEditor.addStep}
        </button>
      </div>
      {steps.map((step, stepIndex): JSX.Element => (
        <article className="recipe-step-editor" key={step.id}>
          <div className="recipe-step-editor__heading">
            <strong>
              {properties.text.dashboard.step} {stepIndex + 1}
            </strong>
            <div>
              <button
                type="button"
                className="recipe-step-editor__action button--secondary"
                disabled={stepIndex === 0}
                onClick={(): void => moveStep(stepIndex, -1)}
                aria-label={properties.text.recipeEditor.moveStepUp}
              >
                <AdminIcon name="moveUp" />
              </button>
              <button
                type="button"
                className="recipe-step-editor__action button--secondary"
                disabled={stepIndex === steps.length - 1}
                onClick={(): void => moveStep(stepIndex, 1)}
                aria-label={properties.text.recipeEditor.moveStepDown}
              >
                <AdminIcon name="moveDown" />
              </button>
              <button
                type="button"
                className="recipe-step-editor__action button--secondary"
                onClick={(): void =>
                  setSteps(steps.filter((_step, index): boolean => index !== stepIndex))
                }
                aria-label={properties.text.recipeEditor.deleteStep}
                title={properties.text.recipeEditor.deleteStep}
              >
                <AdminIcon name="delete" />
              </button>
            </div>
          </div>
          <div className="recipe-step-editor__ingredients">
            <fieldset className="recipe-step-editor__variants">
              <legend>{properties.text.recipeEditor.variants}</legend>
              {variants.map((variant) => (
                <div className="recipe-step-variant" key={variant.variantKey}>
                  <label className="recipe-editor__check">
                    <input
                      type="checkbox"
                      disabled={isSaving || properties.isBusy}
                      checked={effectiveState(variant, step.id)}
                      onChange={(): void => void toggleVariant(variant, step.id)}
                    />
                    <span>{variant.name}</span>
                    <span className="recipe-step-variant__state">
                      {effectiveState(variant, step.id)
                        ? properties.text.recipeEditor.variantIncluded
                        : properties.text.recipeEditor.variantNotIncluded}
                    </span>
                  </label>
                </div>
              ))}
            </fieldset>
            <strong>{properties.text.dashboard.ingredients}</strong>
            {step.ingredients.map((usage, usageIndex): JSX.Element => (
              <div className="recipe-usage-editor" key={`${step.id}-${usageIndex}`}>
                <input
                  value={usage.amount}
                  onChange={(event): void =>
                    updateUsage(stepIndex, usageIndex, { amount: event.currentTarget.value })
                  }
                  onBlur={(event): void =>
                    updateUsage(stepIndex, usageIndex, {
                      amount: event.currentTarget.value.trim(),
                    })
                  }
                  aria-label={properties.text.recipeEditor.amount}
                  placeholder={properties.text.recipeEditor.amount}
                />
                <select
                  value={usage.unitPublicId}
                  onChange={(event): void =>
                    updateUsage(stepIndex, usageIndex, {
                      unitPublicId: event.currentTarget.value,
                    })
                  }
                >
                  <option value="">{properties.text.recipeEditor.noUnit}</option>
                  {units.map((unit): JSX.Element => (
                    <option value={unit.publicId} key={unit.publicId}>
                      {localizedUnitSymbol(properties.text, unit.translations, unit.symbol)}
                    </option>
                  ))}
                </select>
                <div className="recipe-usage-editor__ingredient">
                  {usage.specialKind.length === 0 ? (
                    <label className="recipe-editor__check">
                      <input
                        type="checkbox"
                        checked={usage.isFreeTextMode}
                        onChange={(event): void =>
                          updateUsage(stepIndex, usageIndex, {
                            ingredientPublicId: '',
                            ingredientAliasPublicId: '',
                            ingredientName: '',
                            textOverride: '',
                            specialKind: '',
                            isFreeTextMode: event.currentTarget.checked,
                          })
                        }
                      />
                      {properties.text.recipeEditor.freeTextIngredient}
                    </label>
                  ) : null}
                  {usage.isFreeTextMode ? (
                    <input
                      value={usage.textOverride}
                      onChange={(event): void =>
                        updateUsage(stepIndex, usageIndex, {
                          textOverride: event.currentTarget.value,
                        })
                      }
                      placeholder={properties.text.recipeEditor.ingredientName}
                      aria-label={properties.text.recipeEditor.ingredientName}
                    />
                  ) : (
                    <IngredientPicker
                      tenantSlug={properties.tenantSlug}
                      ingredientPublicId={usage.ingredientPublicId}
                      ingredientAliasPublicId={usage.ingredientAliasPublicId}
                      ingredientName={usage.ingredientName}
                      specialKind={usage.specialKind}
                      text={properties.text}
                      onChange={(patch): void =>
                        updateUsage(stepIndex, usageIndex, {
                          ...patch,
                          isFreeTextMode: false,
                        })
                      }
                    />
                  )}
                </div>
                <input
                  value={usage.note}
                  onChange={(event): void =>
                    updateUsage(stepIndex, usageIndex, { note: event.currentTarget.value })
                  }
                  placeholder={properties.text.recipeEditor.note}
                  aria-label={properties.text.recipeEditor.note}
                />
                <label className="recipe-editor__check">
                  <input
                    type="checkbox"
                    checked={usage.isOptional}
                    onChange={(event): void =>
                      updateUsage(stepIndex, usageIndex, {
                        isOptional: event.currentTarget.checked,
                      })
                    }
                  />
                  {properties.text.dashboard.optional}
                </label>
                <div className="recipe-usage-editor__actions">
                  <button
                    type="button"
                    className="recipe-usage-editor__action button--secondary"
                    disabled={usageIndex === 0}
                    onClick={(): void => moveUsage(stepIndex, usageIndex, -1)}
                    aria-label={properties.text.recipeEditor.moveIngredientUp}
                    title={properties.text.recipeEditor.moveIngredientUp}
                  >
                    <AdminIcon name="moveUp" />
                  </button>
                  <button
                    type="button"
                    className="recipe-usage-editor__action button--secondary"
                    disabled={usageIndex === step.ingredients.length - 1}
                    onClick={(): void => moveUsage(stepIndex, usageIndex, 1)}
                    aria-label={properties.text.recipeEditor.moveIngredientDown}
                    title={properties.text.recipeEditor.moveIngredientDown}
                  >
                    <AdminIcon name="moveDown" />
                  </button>
                  <button
                    type="button"
                    className="recipe-usage-editor__action button--secondary"
                    onClick={(): void =>
                      updateStep(stepIndex, {
                        ingredients: step.ingredients.filter(
                          (_usage, index): boolean => index !== usageIndex,
                        ),
                      })
                    }
                    aria-label={properties.text.recipeEditor.deleteIngredient}
                    title={properties.text.recipeEditor.deleteIngredient}
                  >
                    <AdminIcon name="delete" />
                  </button>
                </div>
              </div>
            ))}
            <button
              type="button"
              className="recipe-step-editor__add-ingredient button--secondary"
              onClick={(): void =>
                updateStep(stepIndex, { ingredients: [...step.ingredients, emptyUsage] })
              }
            >
              {properties.text.recipeEditor.addIngredient}
            </button>
          </div>
          <div className="recipe-step-editor__instruction">
            <textarea
              ref={(element: HTMLTextAreaElement | null): void => {
                if (element === null) instructionRefs.current.delete(step.id);
                else instructionRefs.current.set(step.id, element);
              }}
              value={step.instruction}
              onChange={(event: ChangeEvent<HTMLTextAreaElement>): void =>
                updateInstruction(
                  stepIndex,
                  event.currentTarget.value,
                  event.currentTarget.selectionStart,
                )
              }
              onClick={(event: MouseEvent<HTMLTextAreaElement>): void =>
                setRecipeLinkSelection(
                  recipeLinkSelectionAt(
                    event.currentTarget.value,
                    event.currentTarget.selectionStart,
                    stepIndex,
                  ),
                )
              }
              aria-label={properties.text.recipeEditor.stepInstruction}
            />
            {recipeLinkSelection?.stepIndex === stepIndex ? (
              <RecipeLinkPicker
                tenantSlug={properties.tenantSlug}
                initialSearch={recipeLinkSelection.search}
                text={properties.text}
                onSelect={insertRecipeLink}
              />
            ) : null}
          </div>
          <button
            type="button"
            className="recipe-step-editor__add-step button--secondary"
            onClick={(): void => addStep(stepIndex)}
          >
            <AdminIcon name="add" />
            {properties.text.recipeEditor.insertStepAfter}
          </button>
        </article>
      ))}
      {message.length > 0 ? (
        <p className="message" role="status">
          {message}
        </p>
      ) : null}
      {errorMessage.length > 0 ? (
        <MessageDialog
          kind="error"
          text={properties.text.dialog}
          message={errorMessage}
          onClose={(): void => setErrorMessage('')}
        />
      ) : null}
      {properties.actionsContainer === null
        ? null
        : createPortal(
            <RecipeEditorSaveButton
              disabled={isSaving || properties.isBusy}
              onClick={(): void => void save()}
              label={
                isSaving
                  ? properties.text.recipeEditor.saving
                  : properties.text.recipeEditor.saveSteps
              }
            />,
            properties.actionsContainer,
          )}
    </section>
  );
}

function recipeLinkSelectionAt(
  instruction: string,
  cursor: number,
  stepIndex: number,
): RecipeLinkSelection | null {
  const beforeCursor: string = instruction.slice(0, cursor);
  const marker: number = beforeCursor.lastIndexOf('@');
  if (marker === -1 || /\s/.test(beforeCursor.slice(marker + 1))) return null;
  return { stepIndex, start: marker, end: cursor, search: beforeCursor.slice(marker + 1) };
}

function move<T>(items: T[], index: number, direction: number): T[] {
  const target: number = index + direction;
  if (target < 0 || target >= items.length) return items;
  const next: T[] = [...items];
  const item: T = next[index]!;
  next[index] = next[target]!;
  next[target] = item;
  return next;
}
