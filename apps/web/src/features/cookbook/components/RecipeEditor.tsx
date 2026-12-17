import RecipeImageEditor from './RecipeImageEditor';
import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, JSX, RefObject, SubmitEvent } from 'react';
import { translations } from '../../../i18n';
import type { Locale, Translation } from '../../../i18n';
import { ApiRequestError, jsonRequest, request } from '../../../lib/api/client';
import type { Category, EditableRecipe } from '../model/types';
import AdminIcon from '../../../components/AdminIcon';
import MessageDialog from '../../../components/MessageDialog';
import RecipeCategorySelector from './RecipeCategorySelector';
import RecipeStepsEditor from './RecipeStepsEditor';
import RecipeReferenceEditor, { type RecipeFormattingTarget } from './RecipeReferenceEditor';
import RecipeMarkdownToolbar from './RecipeMarkdownToolbar';
import type { MarkdownFormat } from '../model/recipe-markdown-format';
import { useRecipeReferenceTitles } from './useRecipeReferenceTitles';
import type { RecipeStepsEditorHandle } from './RecipeStepsEditor';
import RecipeVariantsEditor from './RecipeVariantsEditor';
import RecipeShareDialog from './RecipeShareDialog';
import type { RecipeShareLink } from './RecipeShareDialog';
import RecipeRevisionHistory from './RecipeRevisionHistory';
import RecipeDraftDiscardButton from './RecipeDraftDiscardButton';
import RecipeEditorActionBar from './RecipeEditorActionBar';
import RecipeEditorSaveButton from './RecipeEditorSaveButton';
import RecipeSlugField from './RecipeSlugField';
import RecipeNameAliasesField from './RecipeNameAliasesField';
import { recipeNameAliasesForm, resolveRecipeNameAliases } from '../model/recipe-name-aliases';
import type { RecipeNameAliasesForm, RecipeNameAliasesResult } from '../model/recipe-name-aliases';
import RecipeMetadata from './RecipeMetadata';
import { recipeCreationCategoryId } from '../model/recipe-creation';
import { recipeRequestError } from '../model/recipe-request-error';
import { useRecipeSlugAvailability } from '../model/use-recipe-slug-availability';
import type { RecipeSlugStatus } from '../model/use-recipe-slug-availability';

type RecipeEditorTab = 'recipe' | 'steps' | 'variants' | 'revisions';

interface RecipeEditorProperties {
  locale: Locale;
  tenantSlug: string;
  recipePublicId: string | null;
  categories: Category[];
  canManageCategories: boolean;
  initialCategoryId?: string | null;
  onChanged: () => Promise<unknown>;
  onCreated: (publicId: string) => void;
  onDiscarded: () => void;
}

interface RecipeForm {
  title: string;
  summary: string;
  alternateNames: RecipeNameAliasesForm;
  slug: string;
  categoryPublicIds: string[];
  visibilityOverride: 'PRIVATE' | 'MEMBERS_ONLY' | 'PUBLIC' | null;
  discoverabilityOverride: 'DISCOVERABLE' | 'UNLISTED' | null;
  isFeatured: boolean;
}

interface RecipeDraftForm {
  title: string;
  summary: string;
  nameAliases: string[];
  categoryPublicIds: string[];
}

interface RecipeMetadataForm {
  slug: string;
  visibilityOverride: 'PRIVATE' | 'MEMBERS_ONLY' | 'PUBLIC' | null;
  discoverabilityOverride: 'DISCOVERABLE' | 'UNLISTED' | null;
  isFeatured: boolean;
}
const emptyForm: RecipeForm = {
  title: '',
  summary: '',
  alternateNames: recipeNameAliasesForm(),
  slug: '',
  categoryPublicIds: [],
  visibilityOverride: null,
  discoverabilityOverride: null,
  isFeatured: true,
};

export default function RecipeEditor(properties: RecipeEditorProperties): JSX.Element {
  const text: Translation = translations[properties.locale];
  const [editorCategories, setEditorCategories] = useState<Category[] | null>(null);
  const categories: Category[] = editorCategories ?? properties.categories;
  const hasNoCategories: boolean = editorCategories?.length === 0;
  const [form, setForm] = useState<RecipeForm>((): RecipeForm => {
    const categoryId: string | null =
      properties.recipePublicId === null
        ? recipeCreationCategoryId(properties.categories, properties.initialCategoryId ?? null)
        : null;
    return { ...emptyForm, categoryPublicIds: categoryId === null ? [] : [categoryId] };
  });
  const [recipe, setRecipe] = useState<EditableRecipe | null>(null);
  const [message, setMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [conflictingSlug, setConflictingSlug] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(properties.recipePublicId !== null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isSavingSteps, setIsSavingSteps] = useState<boolean>(false);
  const [hasPendingSteps, setHasPendingSteps] = useState<boolean>(false);
  const [stepsVersion, setStepsVersion] = useState<number>(0);
  const stepsEditor: RefObject<RecipeStepsEditorHandle | null> =
    useRef<RecipeStepsEditorHandle | null>(null);
  const [stepsActionsContainer, setStepsActionsContainer] = useState<HTMLDivElement | null>(null);
  const summaryReferenceTitles: ReturnType<typeof useRecipeReferenceTitles> =
    useRecipeReferenceTitles(properties.tenantSlug, [form.summary]);
  const draftFormId: string = useId();
  const publishHintId: string = useId();
  const [isSavingImage, setIsSavingImage] = useState<boolean>(false);
  const isBusy: boolean = isSaving || isSavingSteps || isSavingImage;
  const [tab, setTab] = useState<RecipeEditorTab>('recipe');
  const [formattingTarget, setFormattingTarget] = useState<RecipeFormattingTarget | null>(null);
  const [variantsVersion, setVariantsVersion] = useState<number>(0);
  const [shareLinks, setShareLinks] = useState<RecipeShareLink[]>([]);
  const [isShareDialogOpen, setIsShareDialogOpen] = useState<boolean>(false);
  const checkedSlugStatus: RecipeSlugStatus = useRecipeSlugAvailability(
    properties.tenantSlug,
    form.slug,
    recipe?.publicId ?? null,
    recipe?.slug ?? null,
  );
  const slugStatus: RecipeSlugStatus =
    conflictingSlug === form.slug ? 'conflict' : checkedSlugStatus;
  const slugBlocksSave: boolean =
    slugStatus === 'conflict' || slugStatus === 'invalid' || slugStatus === 'checking';
  const recipeCollection: string = `/cookbook/tenants/${encodeURIComponent(properties.tenantSlug)}/recipes`;
  const alternateNames: RecipeNameAliasesResult = resolveRecipeNameAliases(form.alternateNames);
  const needsDraftSave: boolean =
    recipe === null || draftFormChanged(form, recipe, alternateNames.names);
  const showsPublishAction: boolean = recipe !== null || properties.recipePublicId === null;
  const hasSelectedCategory: boolean =
    editorCategories === null
      ? form.categoryPublicIds.length > 0
      : editorCategories.some((category: Category): boolean =>
          form.categoryPublicIds.includes(category.public_id),
        );
  const publishHint: string = getPublishHint();
  const canPublish: boolean = showsPublishAction && publishHint.length === 0;

  function changeTab(nextTab: RecipeEditorTab): void {
    if (nextTab === tab) return;
    setFormattingTarget(null);
    setTab(nextTab);
  }

  function getPublishHint(): string {
    if (!showsPublishAction) return '';
    if (isBusy) return text.recipeEditor.publishBusy;
    if (!hasSelectedCategory) return text.recipeEditor.publishCategoryNotSelected;
    if (recipe === null) {
      if (slugStatus === 'conflict') return text.recipeEditor.publishSlugConflict;
      if (slugStatus === 'invalid') return text.recipeEditor.publishSlugInvalid;
      if (slugStatus === 'checking') return text.recipeEditor.publishSlugChecking;
    } else if (!recipe.isDraft && !needsDraftSave && !hasPendingSteps) {
      return text.recipeEditor.publishNoChanges;
    }
    return '';
  }

  function showError(error: unknown): void {
    setErrorMessage(recipeRequestError(error, text));
    if (error instanceof ApiRequestError && error.code === 'RECIPE_CONFLICT')
      setConflictingSlug(form.slug);
  }

  useEffect((): void => {
    if (properties.recipePublicId === null) return;
    void loadRecipe();
  }, [properties.recipePublicId, properties.tenantSlug]);

  useEffect((): (() => void) => {
    const controller: AbortController = new AbortController();
    void request<{ categories: Category[] }>(
      `/cookbook/tenants/${encodeURIComponent(properties.tenantSlug)}/editor-catalogue`,
      { signal: controller.signal },
    )
      .then((catalogue: { categories: Category[] }): void => {
        if (!controller.signal.aborted) setEditorCategories(catalogue.categories);
      })
      .catch((error: unknown): void => {
        if (!controller.signal.aborted) showError(error);
      });
    return (): void => controller.abort();
  }, [properties.tenantSlug, properties.recipePublicId]);

  async function loadRecipe(): Promise<boolean> {
    if (properties.recipePublicId === null) return false;
    setIsLoading(true);
    try {
      const loaded: EditableRecipe = await request<EditableRecipe>(
        `/cookbook/tenants/${encodeURIComponent(properties.tenantSlug)}/recipes/${properties.recipePublicId}/draft`,
      );
      setRecipe(loaded);
      setForm(formFromRecipe(loaded));
      if (loaded.hasPublishedRevision && loaded.canChangeVisibility)
        await loadShareLinks(loaded.publicId);
      return true;
    } catch (error: unknown) {
      showError(error);
      return false;
    } finally {
      setIsLoading(false);
    }
  }

  async function loadShareLinks(recipePublicId: string): Promise<void> {
    const response: { shareLinks: RecipeShareLink[] } = await request<{
      shareLinks: RecipeShareLink[];
    }>(
      `/cookbook/tenants/${encodeURIComponent(properties.tenantSlug)}/recipes/${recipePublicId}/share-links`,
    );
    setShareLinks(response.shareLinks);
  }

  function changeTitle(event: ChangeEvent<HTMLInputElement>): void {
    const title: string = event.currentTarget.value;
    setForm((current: RecipeForm): RecipeForm => ({
      ...current,
      title,
      slug: recipe === null ? slugFromTitle(title) : current.slug,
    }));
  }
  function toggleCategory(categoryId: string): void {
    setForm((current: RecipeForm): RecipeForm => ({
      ...current,
      categoryPublicIds: current.categoryPublicIds.includes(categoryId)
        ? current.categoryPublicIds.filter((id: string): boolean => id !== categoryId)
        : [...current.categoryPublicIds, categoryId],
    }));
  }
  function persistRecipeDraft(nameAliases: string[]): Promise<EditableRecipe> {
    const draft: RecipeDraftForm = recipeDraftForm(form, nameAliases);
    if (recipe === null)
      return request<EditableRecipe>(
        recipeCollection,
        jsonRequest({ ...draft, ...recipeMetadataForm(form) }),
      );
    return request<EditableRecipe>(`${recipeCollection}/${recipe.publicId}/draft`, {
      ...jsonRequest(draft),
      method: 'PATCH',
    });
  }

  async function saveRecipeDraft(shouldPublish: boolean): Promise<void> {
    if (isBusy || (recipe === null && (properties.recipePublicId !== null || slugBlocksSave)))
      return;
    if (shouldPublish && !canPublish) return;
    if (form.title.trim().length === 0 || (recipe === null && form.slug.length === 0)) {
      setErrorMessage(
        form.title.trim().length === 0
          ? text.recipeEditor.invalidRecipe
          : text.recipeEditor.invalidSlug,
      );
      return;
    }
    if (alternateNames.issue !== null) {
      changeTab('recipe');
      setErrorMessage(text.recipeEditor[alternateNames.issue]);
      return;
    }
    setMessage('');
    setIsSaving(true);
    let current: EditableRecipe | null = recipe;
    let changed: boolean = false;
    try {
      if (current === null || needsDraftSave || !shouldPublish) {
        current = await persistRecipeDraft(alternateNames.names);
        changed = true;
        if (recipe !== null) setRecipe(current);
      }

      if (shouldPublish) {
        if (hasPendingSteps) {
          await stepsEditor.current?.saveChanges();
          changed = true;
        }
        current = await request<EditableRecipe>(`${recipeCollection}/${current.publicId}/publish`, {
          method: 'POST',
        });
        changed = true;
        setRecipe(current);
        setForm({
          ...formFromRecipe(current),
          ...(recipe === null ? {} : recipeMetadataForm(form)),
        });
        setMessage(text.recipeEditor.published);
        if (current.canChangeVisibility) await loadShareLinks(current.publicId);
      } else {
        setRecipe(current);
        setForm(formFromRecipe(current));
        setMessage(text.recipeEditor.saved);
      }
    } catch (error: unknown) {
      showError(error);
    } finally {
      if (recipe === null && current !== null) {
        setRecipe(current);
        setForm(formFromRecipe(current));
        properties.onCreated(current.publicId);
      }
      setIsSaving(false);
      if (changed) await properties.onChanged();
    }
  }

  async function saveRecipeMetadata(): Promise<void> {
    if (recipe === null || isBusy) return;
    if (form.slug.length === 0 || slugStatus === 'invalid') {
      setErrorMessage(text.recipeEditor.invalidSlug);
      return;
    }
    if (slugBlocksSave) return;
    setMessage('');
    setIsSaving(true);
    try {
      const saved: EditableRecipe = await request<EditableRecipe>(
        `/cookbook/tenants/${encodeURIComponent(properties.tenantSlug)}/recipes/${recipe.publicId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(recipeMetadataForm(form)),
        },
      );
      setRecipe(saved);
      setForm((current: RecipeForm): RecipeForm => ({
        ...current,
        ...recipeMetadataForm(saved),
      }));
      setMessage(text.recipeEditor.metadataSaved);
      await properties.onChanged();
    } catch (error: unknown) {
      showError(error);
    } finally {
      setIsSaving(false);
    }
  }

  async function markDraftChanged(): Promise<void> {
    setRecipe((current: EditableRecipe | null): EditableRecipe | null =>
      current === null ? null : { ...current, isDraft: true },
    );
  }
  async function draftDiscarded(): Promise<void> {
    if (recipe === null) return;
    if (recipe.hasPublishedRevision) {
      const hasLoaded: boolean = await loadRecipe();
      if (hasLoaded) {
        setHasPendingSteps(false);
        setStepsVersion((version: number): number => version + 1);
        setMessage(text.recipeEditor.draftDiscarded);
      }
    } else {
      properties.onDiscarded();
    }
    await properties.onChanged();
  }
  async function createShareLink(
    name: string | null,
    expiresAt: string | null,
  ): Promise<string | null> {
    if (recipe === null || !recipe.hasPublishedRevision) return null;
    setIsSaving(true);
    try {
      const link: { path: string } = await request<{ path: string }>(
        `/cookbook/tenants/${encodeURIComponent(properties.tenantSlug)}/recipes/${recipe.publicId}/share-links`,
        jsonRequest({ name, expiresAt }),
      );
      await loadShareLinks(recipe.publicId);
      return link.path;
    } catch (error: unknown) {
      showError(error);
      return null;
    } finally {
      setIsSaving(false);
    }
  }
  async function copyShareLink(path: string): Promise<void> {
    await navigator.clipboard.writeText(`${window.location.origin}${path}`);
    setMessage(text.recipeEditor.shareCreated);
  }
  async function revokeShareLink(link: RecipeShareLink): Promise<void> {
    if (recipe === null) return;
    setIsSaving(true);
    try {
      await request<void>(
        `/cookbook/tenants/${encodeURIComponent(properties.tenantSlug)}/recipes/${recipe.publicId}/share-links/${link.id}`,
        { method: 'DELETE' },
      );
      setShareLinks((current: RecipeShareLink[]): RecipeShareLink[] =>
        current.filter((candidate: RecipeShareLink): boolean => candidate.id !== link.id),
      );
      setMessage(text.recipeEditor.shareRevoked);
    } catch (error: unknown) {
      showError(error);
    } finally {
      setIsSaving(false);
    }
  }
  if (isLoading)
    return (
      <section className="recipe-editor">
        <p className="empty-state">{text.loading}</p>
      </section>
    );
  return (
    <section className="recipe-editor">
      <p className="eyebrow">
        {recipe === null ? text.recipeEditor.create : text.recipeEditor.title}
      </p>
      <h1>{recipe?.title ?? text.recipeEditor.title}</h1>
      {recipe !== null && recipe.publishedVersion !== null ? (
        <p className="hint">
          {text.recipeEditor.version}: {recipe.publishedVersion}
        </p>
      ) : null}
      {recipe === null ? null : (
        <nav className="recipe-editor__tabs">
          <button
            type="button"
            className={tab === 'recipe' ? '' : 'button--secondary'}
            onClick={(): void => changeTab('recipe')}
          >
            {text.recipeEditor.recipe}
          </button>
          <button
            type="button"
            className={tab === 'steps' ? '' : 'button--secondary'}
            onClick={(): void => changeTab('steps')}
          >
            {text.recipeEditor.steps}
          </button>
          <button
            type="button"
            className={tab === 'variants' ? '' : 'button--secondary'}
            onClick={(): void => changeTab('variants')}
          >
            {text.recipeEditor.variants}
          </button>
          {recipe.hasPublishedRevision ? (
            <button
              type="button"
              className={tab === 'revisions' ? '' : 'button--secondary'}
              onClick={(): void => changeTab('revisions')}
            >
              {text.recipeEditor.revisions}
            </button>
          ) : null}
        </nav>
      )}
      <RecipeEditorActionBar
        label={text.recipeEditor.actionBarLabel}
        status={
          showsPublishAction ? (
            <p id={publishHintId} className="recipe-editor-action-bar__status hint" role="status">
              {publishHint}
            </p>
          ) : null
        }
      >
        <div className="recipe-editor-action-bar__primary">
          {tab === 'recipe' ? (
            <RecipeEditorSaveButton
              form={draftFormId}
              disabled={isBusy || (recipe === null && slugBlocksSave)}
              label={isSaving ? text.recipeEditor.saving : text.recipeEditor.saveDraft}
            />
          ) : null}
          <div ref={setStepsActionsContainer} hidden={tab !== 'steps'} />
          {showsPublishAction ? (
            <button
              type="button"
              disabled={!canPublish}
              aria-describedby={canPublish ? undefined : publishHintId}
              aria-busy={isSaving}
              onClick={(): void => void saveRecipeDraft(true)}
            >
              <span className="recipe-editor-action-bar__mobile-label">
                {text.recipeEditor.publish}
              </span>
              <span className="recipe-editor-action-bar__button-label">
                {isSaving ? text.recipeEditor.publishing : text.recipeEditor.publish}
              </span>
            </button>
          ) : null}
        </div>
        {tab === 'recipe' || tab === 'steps' ? (
          <RecipeMarkdownToolbar
            text={text.markdownFormat}
            disabled={isBusy || formattingTarget === null}
            onFormat={(format: MarkdownFormat): void => formattingTarget?.current?.format(format)}
          />
        ) : null}
        {recipe === null ? null : (
          <div className="recipe-editor-action-bar__secondary">
            {recipe.hasPublishedRevision ? (
              <a
                className="button--secondary recipe-editor-action-bar__back"
                href={`/${encodeURIComponent(properties.tenantSlug)}/recipes/${encodeURIComponent(recipe.slug)}`}
                aria-label={text.recipeEditor.backToRecipe}
                title={text.recipeEditor.backToRecipe}
              >
                <span className="recipe-editor-action-bar__button-icon">
                  <AdminIcon name="previous" />
                </span>
                <span className="recipe-editor-action-bar__button-label">
                  {text.recipeEditor.backToRecipe}
                </span>
              </a>
            ) : null}
            {recipe.isDraft ? (
              <RecipeDraftDiscardButton
                text={text}
                tenantSlug={properties.tenantSlug}
                recipe={recipe}
                compactOnMobile
                disabled={isBusy}
                onBusyChanged={setIsSaving}
                onDiscarded={draftDiscarded}
              />
            ) : null}
            {recipe.hasPublishedRevision && recipe.canChangeVisibility ? (
              <button
                type="button"
                className="button--secondary"
                disabled={isBusy}
                onClick={(): void => setIsShareDialogOpen(true)}
                aria-label={text.recipeEditor.share}
                title={text.recipeEditor.share}
              >
                <AdminIcon name="share" />
              </button>
            ) : null}
          </div>
        )}
      </RecipeEditorActionBar>
      {hasNoCategories ? (
        <div className="recipe-editor__category-warning" role="status">
          <h2>{text.recipeEditor.noCategoriesTitle}</h2>
          <p>
            {properties.canManageCategories
              ? text.recipeEditor.noCategoriesManage
              : text.recipeEditor.noCategoriesAsk}
          </p>
        </div>
      ) : null}
      {tab === 'recipe' && recipe !== null ? (
        <RecipeImageEditor
          text={text}
          tenantSlug={properties.tenantSlug}
          publicId={recipe.publicId}
          imageUrl={recipe.image_url ?? null}
          disabled={isBusy}
          onBusy={setIsSavingImage}
          onChanged={async (): Promise<void> => {
            setRecipe((current: EditableRecipe | null): EditableRecipe | null =>
              current === null ? null : { ...current, isDraft: true },
            );
            const updated: EditableRecipe = await request<EditableRecipe>(
              `/cookbook/tenants/${encodeURIComponent(properties.tenantSlug)}/recipes/${recipe.publicId}/draft`,
            );
            setRecipe(updated);
            await properties.onChanged();
          }}
        />
      ) : null}
      {tab === 'recipe' ? (
        <form
          id={draftFormId}
          inert={isSaving}
          onSubmit={(event: SubmitEvent<HTMLFormElement>): void => {
            event.preventDefault();
            void saveRecipeDraft(false);
          }}
        >
          <label>
            {text.recipeEditor.recipeTitle}
            <input value={form.title} onChange={changeTitle} maxLength={240} required autoFocus />
          </label>
          <div className="recipe-editor__summary">
            <span>{text.recipeEditor.summary}</span>
            <RecipeReferenceEditor
              setFormattingTarget={setFormattingTarget}
              tenantSlug={properties.tenantSlug}
              text={text}
              label={text.recipeEditor.summary}
              value={form.summary}
              titles={summaryReferenceTitles}
              onChange={(summary: string): void =>
                setForm((current: RecipeForm): RecipeForm => ({ ...current, summary }))
              }
              maxLength={2000}
            />
          </div>
          <RecipeNameAliasesField
            text={text}
            value={form.alternateNames}
            onChange={(alternateNames: RecipeNameAliasesForm): void =>
              setForm((current: RecipeForm): RecipeForm => ({ ...current, alternateNames }))
            }
          />
          {hasNoCategories ? null : (
            <fieldset>
              <legend>{text.recipeEditor.categories}</legend>
              <RecipeCategorySelector
                categories={categories}
                selectedCategoryIds={form.categoryPublicIds}
                text={text}
                onToggleCategory={toggleCategory}
              />
            </fieldset>
          )}
          {recipe === null ? null : (
            <RecipeMetadata
              recipe={{ createdAt: recipe.createdAt, updatedAt: recipe.updatedAt }}
              text={text}
            />
          )}
          <fieldset>
            <legend>{text.recipeEditor.metadata}</legend>
            <RecipeSlugField
              value={form.slug}
              status={slugStatus}
              text={text}
              onChange={(slug: string): void => {
                setConflictingSlug(null);
                setForm({ ...form, slug });
              }}
            />
            <label className="recipe-editor__check" title={text.recipeEditor.featuredHint}>
              <input
                type="checkbox"
                checked={form.isFeatured}
                onChange={(event: ChangeEvent<HTMLInputElement>): void =>
                  setForm({ ...form, isFeatured: event.currentTarget.checked })
                }
              />
              {text.recipeEditor.featured}
            </label>
            <label>
              {text.recipeEditor.visibility}
              <select
                value={form.visibilityOverride ?? 'INHERIT'}
                disabled={recipe === null || !recipe.canChangeVisibility}
                onChange={(event: ChangeEvent<HTMLSelectElement>): void =>
                  setForm({
                    ...form,
                    visibilityOverride:
                      event.currentTarget.value === 'INHERIT'
                        ? null
                        : (event.currentTarget.value as 'PRIVATE' | 'MEMBERS_ONLY' | 'PUBLIC'),
                  })
                }
              >
                <option value="INHERIT">{text.recipeEditor.inheritVisibility}</option>
                <option value="PRIVATE">{text.recipeEditor.private}</option>
                <option value="MEMBERS_ONLY">{text.recipeEditor.membersOnly}</option>
                <option value="PUBLIC">{text.recipeEditor.public}</option>
              </select>
            </label>
            <label>
              {text.recipeEditor.discoverability}
              <select
                value={form.discoverabilityOverride ?? 'INHERIT'}
                disabled={recipe === null || !recipe.canChangeVisibility}
                onChange={(event: ChangeEvent<HTMLSelectElement>): void =>
                  setForm({
                    ...form,
                    discoverabilityOverride:
                      event.currentTarget.value === 'INHERIT'
                        ? null
                        : (event.currentTarget.value as 'DISCOVERABLE' | 'UNLISTED'),
                  })
                }
              >
                <option value="INHERIT">{text.recipeEditor.inheritDiscoverability}</option>
                <option value="DISCOVERABLE">{text.recipeEditor.discoverable}</option>
                <option value="UNLISTED">{text.recipeEditor.unlisted}</option>
              </select>
            </label>
            {recipe === null ? null : (
              <button
                type="button"
                className="recipe-editor__save-button button--secondary"
                disabled={isBusy || slugBlocksSave}
                onClick={(): void => void saveRecipeMetadata()}
              >
                {isSaving ? text.recipeEditor.saving : text.recipeEditor.saveMetadata}
              </button>
            )}
          </fieldset>
        </form>
      ) : null}
      {recipe === null ? null : (
        <div hidden={tab !== 'steps'}>
          <RecipeStepsEditor
            key={`${recipe.publicId}:${stepsVersion}`}
            ref={stepsEditor}
            tenantSlug={properties.tenantSlug}
            recipePublicId={recipe.publicId}
            text={text}
            onDraftChanged={markDraftChanged}
            variantsVersion={variantsVersion}
            actionsContainer={stepsActionsContainer}
            setFormattingTarget={setFormattingTarget}
            isBusy={isSaving}
            onBusyChanged={setIsSavingSteps}
            onPendingChanges={setHasPendingSteps}
          />
        </div>
      )}
      {recipe === null || tab !== 'variants' ? null : (
        <RecipeVariantsEditor
          tenantSlug={properties.tenantSlug}
          recipePublicId={recipe.publicId}
          text={text}
          onDraftChanged={async (): Promise<void> => {
            setVariantsVersion((current: number): number => current + 1);
            await markDraftChanged();
          }}
        />
      )}
      {recipe === null || tab !== 'revisions' ? null : (
        <RecipeRevisionHistory
          tenantSlug={properties.tenantSlug}
          recipePublicId={recipe.publicId}
          text={text}
        />
      )}
      {recipe !== null && isShareDialogOpen ? (
        <RecipeShareDialog
          text={text}
          links={shareLinks}
          isSaving={isSaving}
          onClose={(): void => setIsShareDialogOpen(false)}
          onCreate={createShareLink}
          onCopy={copyShareLink}
          onRevoke={revokeShareLink}
        />
      ) : null}
      {message.length > 0 ? (
        <p className="message" role="status">
          {message}
        </p>
      ) : null}
      {errorMessage.length > 0 ? (
        <MessageDialog
          kind="error"
          text={text.dialog}
          message={errorMessage}
          onClose={(): void => setErrorMessage('')}
        />
      ) : null}
    </section>
  );
}
function formFromRecipe(recipe: EditableRecipe): RecipeForm {
  return {
    title: recipe.title,
    summary: recipe.summary ?? '',
    alternateNames: recipeNameAliasesForm(recipe.nameAliases),
    slug: recipe.slug,
    categoryPublicIds: recipe.categoryPublicIds,
    visibilityOverride: recipe.visibilityOverride,
    discoverabilityOverride: recipe.discoverabilityOverride,
    isFeatured: recipe.isFeatured,
  };
}

function recipeDraftForm(form: RecipeForm, nameAliases: string[]): RecipeDraftForm {
  return {
    title: form.title,
    summary: form.summary,
    nameAliases,
    categoryPublicIds: form.categoryPublicIds,
  };
}

function draftFormChanged(
  form: RecipeForm,
  recipe: EditableRecipe,
  aliases: string[] | null,
): boolean {
  return (
    aliases === null ||
    aliases.join('\n') !== recipe.nameAliases.join('\n') ||
    form.title.trim() !== recipe.title ||
    form.summary.trim() !== (recipe.summary ?? '') ||
    form.categoryPublicIds.length !== recipe.categoryPublicIds.length ||
    form.categoryPublicIds.some((id: string): boolean => !recipe.categoryPublicIds.includes(id))
  );
}

function recipeMetadataForm(form: RecipeMetadataForm): RecipeMetadataForm {
  return {
    slug: form.slug,
    visibilityOverride: form.visibilityOverride,
    discoverabilityOverride: form.discoverabilityOverride,
    isFeatured: form.isFeatured,
  };
}
function slugFromTitle(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}
