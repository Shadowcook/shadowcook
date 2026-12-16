import { recipeMarkdownText } from '../model/recipe-markdown';
import { useEffect, useState } from 'react';
import type { ChangeEvent, JSX, MouseEvent } from 'react';
import type { Translation } from '../../../i18n';
import AiShareIcon from './AiShareIcon';
import BreadcrumbBar from './BreadcrumbBar';
import CategoryTree from './CategoryTree';
import MobileCategoryDrawer from './MobileCategoryDrawer';
import RecipeDetailView from './RecipeDetailView';
import RecipeDietIcon from './RecipeDietIcon';
import RecipeVariantLabels from './RecipeVariantLabels';
import RecipePagination from './RecipePagination';
import ReportButton from '../../reports/ReportButton';
import ContentActions from '../../../components/ContentActions';
import CopyLinkAction from '../../../components/CopyLinkAction';
import { useCategoryRecipeSearch } from '../browser/use-category-recipe-search';
import type { CategoryRecipeSearch } from '../browser/use-category-recipe-search';
import { cookbookSearchMaxLength } from '../model/cookbook-search';
import { cookbookPath } from '../model/routing';
import { cookbookManagementPath } from '../model/management-access';
import { recipeCreationPath } from '../model/recipe-creation';
import type { Category, CookbookResponse, Recipe, RecipeDetail } from '../model/types';
import { recipeDietFilter, type RecipeDiet } from '../model/recipe-metadata';

interface CookbookDashboardProperties {
  text: Translation;
  cookbook: CookbookResponse;
  selectedCategoryId: string | null;
  selectedRecipe: RecipeDetail | null;
  isRecipeLoading: boolean;
  recipeError: string;
  onEditRecipe: () => void;
  onShareRecipe: () => void;
  onShareRecipeWithAi: () => void;
  onShareCategoryWithAi: (categoryId: string) => void;
  onShareCookbookWithAi: () => void;
  onSelectVariant: (slug: string) => void;
  onSelectFrontpagePage: (page: number) => Promise<CookbookResponse>;
  recipeFilter: string;
  dietFilter: RecipeDiet | '';
  onDietFilterChange: (diet: RecipeDiet | '') => void;
  onCategoryNavigate: (event: MouseEvent<HTMLAnchorElement>, targetPath: string) => void;
  tenantSlug: string;
}

export default function CookbookDashboard(properties: CookbookDashboardProperties): JSX.Element {
  const {
    text,
    cookbook,
    selectedCategoryId,
    selectedRecipe,
    isRecipeLoading,
    recipeError,
    onEditRecipe,
    onShareRecipe,
    onShareRecipeWithAi,
    onShareCategoryWithAi,
    onShareCookbookWithAi,
    onSelectVariant,
    onSelectFrontpagePage,
    recipeFilter,
    dietFilter,
    onDietFilterChange,
    onCategoryNavigate,
    tenantSlug,
  } = properties;
  const [categoryPage, setCategoryPage] = useState<number>(1);
  const [categoryQuery, setCategoryQuery] = useState<string>('');
  const categoryNames: Map<string, string> = new Map(
    cookbook.categories.map((category: Category): [string, string] => [
      category.public_id,
      category.name,
    ]),
  );
  const isCookbookSearch: boolean = recipeFilter.length > 0;
  const isFeatured: boolean = selectedCategoryId === null && !isCookbookSearch && dietFilter === '';
  const categorySearchId: string | null =
    isCookbookSearch || selectedRecipe !== null ? null : selectedCategoryId;
  useEffect((): void => {
    setCategoryQuery('');
  }, [categorySearchId]);
  const categorySearch: CategoryRecipeSearch = useCategoryRecipeSearch(
    tenantSlug,
    categorySearchId,
    categoryQuery,
    dietFilter,
  );
  const recipes: Recipe[] =
    categorySearch.status === 'ready'
      ? categorySearch.recipes
      : isFeatured
        ? cookbook.frontpage.recipes
        : categorySearchId === null
          ? cookbook.recipes
          : cookbook.recipes.filter((recipe: Recipe): boolean =>
              recipe.category_public_ids.includes(categorySearchId),
            );
  const showRecipes: boolean =
    categorySearch.status === 'idle' || categorySearch.status === 'ready';
  const categoryPageSize: number = 100;
  const categoryTotalPages: number = Math.ceil(recipes.length / categoryPageSize);
  const visibleRecipes: Recipe[] = isFeatured
    ? recipes
    : recipes.slice((categoryPage - 1) * categoryPageSize, categoryPage * categoryPageSize);
  useEffect((): void => {
    setCategoryPage(1);
  }, [selectedCategoryId, recipeFilter, dietFilter, categoryQuery]);
  const cookbookName: string = cookbook.tenant?.display_name ?? text.dashboard.cookbook;
  const frontpageHeading: string = cookbook.tenant?.frontpage_heading ?? text.dashboard.greeting;
  const managementHref: string | null = cookbookManagementPath(cookbook, tenantSlug);
  return (
    <section className="dashboard">
      <header className="dashboard__header">
        <div>
          <p className="eyebrow dashboard__cookbook-name">{cookbookName}</p>
          <h1>{frontpageHeading}</h1>
        </div>
        <div className="content-actions-group">
          {managementHref !== null ? (
            <a className="button--secondary" href={managementHref}>
              {text.tenantNavigation.title}
            </a>
          ) : null}
          {cookbook.tenant?.public_id ? (
            <ContentActions label={`${text.reports.moreActions}: ${cookbookName}`}>
              <CopyLinkAction text={text} path={`/${encodeURIComponent(tenantSlug)}`} />
              <ReportButton
                text={text}
                targetType="COOKBOOK"
                targetPublicId={cookbook.tenant.public_id}
                targetName={cookbookName}
              />
            </ContentActions>
          ) : null}
        </div>
      </header>
      <BreadcrumbBar
        categories={cookbook.categories}
        selectedCategoryId={selectedCategoryId}
        selectedRecipe={selectedRecipe}
        cookbookName={cookbookName}
        text={text}
        tenantSlug={tenantSlug}
      />
      {selectedRecipe !== null ? (
        <RecipeDetailView
          text={text}
          recipe={selectedRecipe}
          backHref={cookbookPath(tenantSlug, cookbook.categories, selectedCategoryId, null)}
          onEdit={onEditRecipe}
          onShare={onShareRecipe}
          onShareWithAi={onShareRecipeWithAi}
          onSelectVariant={onSelectVariant}
          tenantSlug={tenantSlug}
        />
      ) : (
        <div className="cookbook-layout">
          <MobileCategoryDrawer
            categories={cookbook.categories}
            selectedCategoryId={selectedCategoryId}
            text={text}
            tenantSlug={tenantSlug}
            onCategoryNavigate={onCategoryNavigate}
          />
          <aside className="category-panel">
            <div className="category-panel__heading">
              <p className="eyebrow">{text.dashboard.categories}</p>
            </div>
            <a
              className={
                selectedCategoryId === null
                  ? 'category-button category-button--active'
                  : 'category-button'
              }
              href={cookbookPath(tenantSlug, cookbook.categories, null, null)}
              onClick={(event: MouseEvent<HTMLAnchorElement>): void =>
                onCategoryNavigate(event, cookbookPath(tenantSlug, cookbook.categories, null, null))
              }
            >
              {text.dashboard.featuredRecipes}
            </a>
            <CategoryTree
              categories={cookbook.categories}
              selectedCategoryId={selectedCategoryId}
              text={text}
              tenantSlug={tenantSlug}
              onCategoryNavigate={onCategoryNavigate}
            />
          </aside>
          <section className="recipes-panel">
            <div className="recipes-panel__heading">
              <p className="eyebrow">
                {isCookbookSearch || (selectedCategoryId === null && dietFilter !== '')
                  ? text.dashboard.searchResults
                  : text.dashboard.recipes}
              </p>
              {cookbook.canCreateRecipes ? (
                <a
                  className="button-link recipes-panel__create"
                  href={recipeCreationPath(
                    tenantSlug,
                    cookbook.categories,
                    isCookbookSearch ? null : selectedCategoryId,
                  )}
                >
                  {text.recipeEditor.create}
                </a>
              ) : null}
              <div className="recipes-panel__actions">
                {showRecipes ? (
                  <strong>{isFeatured ? cookbook.frontpage.totalRecipes : recipes.length}</strong>
                ) : null}
                {cookbook.canCreateAiContexts ? (
                  <button
                    type="button"
                    className="button--secondary"
                    onClick={(): void =>
                      selectedCategoryId === null
                        ? onShareCookbookWithAi()
                        : onShareCategoryWithAi(selectedCategoryId)
                    }
                    aria-label={text.recipeEditor.aiContext}
                    title={text.recipeEditor.aiContext}
                  >
                    <AiShareIcon label={text.recipeEditor.aiShareIcon} />
                  </button>
                ) : null}
              </div>
            </div>
            {recipeError.length > 0 ? (
              <p className="message" role="alert">
                {recipeError}
              </p>
            ) : null}
            {isRecipeLoading ? (
              <p className="empty-state" aria-live="polite">
                {text.loading}
              </p>
            ) : null}
            {categorySearchId === null ? null : (
              <label className="recipe-filter">
                <span>{text.dashboard.filterCategoryRecipes}</span>
                <input
                  type="search"
                  value={categoryQuery}
                  maxLength={cookbookSearchMaxLength}
                  onChange={(event: ChangeEvent<HTMLInputElement>): void =>
                    setCategoryQuery(event.currentTarget.value)
                  }
                />
              </label>
            )}
            <label className="recipe-filter">
              <span>{text.recipeMetadata.diet}</span>
              <select
                value={dietFilter}
                onChange={(event: ChangeEvent<HTMLSelectElement>): void =>
                  onDietFilterChange(recipeDietFilter(event.currentTarget.value))
                }
              >
                <option value="">{text.recipeMetadata.anyDiet}</option>
                {(['VEGAN', 'VEGETARIAN', 'OMNI'] as RecipeDiet[]).map(
                  (diet: RecipeDiet): JSX.Element => (
                    <option key={diet} value={diet}>
                      {text.recipeMetadata.diets[diet]}
                    </option>
                  ),
                )}
              </select>
            </label>
            {categorySearch.status === 'loading' ? (
              <p className="empty-state" role="status">
                {text.loading}
              </p>
            ) : null}
            {categorySearch.status === 'error' ? (
              <p className="message" role="alert">
                {text.errors.requestFailed}
              </p>
            ) : null}
            {showRecipes && visibleRecipes.length === 0 ? (
              <p className="empty-state">
                {isCookbookSearch || categorySearch.status === 'ready'
                  ? text.dashboard.noSearchResults
                  : text.dashboard.noRecipes}
              </p>
            ) : null}
            {showRecipes && visibleRecipes.length > 0 ? (
              <div className="recipe-grid">
                {visibleRecipes.map((recipe: Recipe): JSX.Element => (
                  <article className="recipe-card" key={recipe.public_id}>
                    <a
                      className="recipe-card__button"
                      href={cookbookPath(
                        tenantSlug,
                        cookbook.categories,
                        isCookbookSearch ? null : selectedCategoryId,
                        recipe,
                      )}
                    >
                      <div
                        className={`recipe-card__header${recipe.image_url ? ' recipe-card__header--with-image' : ''}`}
                      >
                        {recipe.image_url ? (
                          <img
                            className="recipe-card__image"
                            src={`${recipe.image_url}?size=thumbnail`}
                            alt=""
                            width={360}
                            height={240}
                            loading="lazy"
                          />
                        ) : null}
                        <div className="recipe-card__heading">
                          <h2>{recipe.title}</h2>
                          <RecipeDietIcon diet={recipe.diet} text={text} />
                        </div>
                      </div>
                      <RecipeVariantLabels variants={recipe.variants} text={text} />
                      {recipe.summary === null ? null : <p>{recipeMarkdownText(recipe.summary)}</p>}
                      <div className="recipe-card__categories">
                        {recipe.category_public_ids.length === 0 ? (
                          <span>{text.dashboard.uncategorized}</span>
                        ) : (
                          recipe.category_public_ids.map((categoryId: string): JSX.Element => (
                            <span key={categoryId}>
                              {categoryNames.get(categoryId) ?? text.dashboard.uncategorized}
                            </span>
                          ))
                        )}
                      </div>
                    </a>
                  </article>
                ))}
              </div>
            ) : null}
            {isFeatured && cookbook.frontpage.totalPages > 1 ? (
              <RecipePagination
                currentPage={cookbook.frontpage.page}
                totalPages={cookbook.frontpage.totalPages}
                text={text}
                onSelectPage={(page: number): void => {
                  void onSelectFrontpagePage(page);
                }}
              />
            ) : null}
            {showRecipes && !isFeatured && categoryTotalPages > 1 ? (
              <RecipePagination
                currentPage={categoryPage}
                totalPages={categoryTotalPages}
                text={text}
                onSelectPage={setCategoryPage}
              />
            ) : null}
          </section>
        </div>
      )}
    </section>
  );
}
