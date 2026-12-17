import { useEffect, useId, useState } from 'react';
import type { ChangeEvent, JSX, KeyboardEvent, MouseEvent } from 'react';
import { request } from '../../../lib/api/client';
import type { RecipeImportTranslation } from './translations';
import type { ImportRecipeOption } from './types';

interface Properties {
  tenantSlug: string;
  title: string;
  selected: ImportRecipeOption | null;
  text: RecipeImportTranslation;
  onSelect: (recipe: ImportRecipeOption) => void;
}

interface SearchResult {
  key: string;
  recipes: ImportRecipeOption[];
  failed: boolean;
}

export default function ImportTargetSearch(properties: Properties): JSX.Element {
  const { text, selected, title, tenantSlug }: Properties = properties;
  const id: string = useId();
  const [open, setOpen] = useState<boolean>(false);
  const [query, setQuery] = useState<string>('');
  const [active, setActive] = useState<number>(-1);
  const [result, setResult] = useState<SearchResult | null>(null);
  const term: string = query.trim();
  const suggesting: boolean = term === '';
  const searchTerm: string = (suggesting ? title.trim() : term).slice(0, 240);
  const params: string = new URLSearchParams({
    [suggesting ? 'title' : 'search']: searchTerm,
  }).toString();
  const path: string = `/cookbook/tenants/${encodeURIComponent(tenantSlug)}/recipe-imports/targets?${params}`;
  const current: SearchResult | null = result?.key === path ? result : null;
  const recipes: ImportRecipeOption[] = current?.recipes ?? [];
  const selectedLabel: string = selected === null ? '' : `${selected.title} (/${selected.slug})`;
  const activeRecipe: ImportRecipeOption | undefined = recipes[active];

  useEffect((): (() => void) | undefined => {
    if (!open || searchTerm.length === 0) return undefined;
    const controller: AbortController = new AbortController();
    const timeout: number = window.setTimeout(
      (): void => {
        void request<{ recipes: ImportRecipeOption[] }>(path, { signal: controller.signal })
          .then((response: { recipes: ImportRecipeOption[] }): void => {
            if (!controller.signal.aborted)
              setResult({ key: path, recipes: response.recipes, failed: false });
          })
          .catch((): void => {
            if (!controller.signal.aborted) setResult({ key: path, recipes: [], failed: true });
          });
      },
      suggesting ? 0 : 200,
    );
    return (): void => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [open, path, searchTerm, suggesting]);

  useEffect((): void => {
    if (open && activeRecipe !== undefined)
      document
        .getElementById(`${id}-option-${activeRecipe.publicId}`)
        ?.scrollIntoView({ block: 'nearest' });
  }, [open, activeRecipe, id]);

  function close(): void {
    setOpen(false);
    setQuery('');
    setActive(-1);
    setResult(null);
  }

  function select(recipe: ImportRecipeOption): void {
    properties.onSelect(recipe);
    close();
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (recipes.length === 0) return;
      setActive(
        event.key === 'ArrowDown'
          ? Math.min(active + 1, recipes.length - 1)
          : active < 0
            ? recipes.length - 1
            : Math.max(active - 1, 0),
      );
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      if (activeRecipe !== undefined) select(activeRecipe);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  return (
    <div className="recipe-import__target-search">
      <label htmlFor={id}>{text.destination.target}</label>
      <input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? `${id}-listbox` : undefined}
        aria-activedescendant={
          open && activeRecipe !== undefined ? `${id}-option-${activeRecipe.publicId}` : undefined
        }
        value={open ? query : selectedLabel}
        placeholder={selectedLabel || text.destination.searchPlaceholder}
        autoComplete="off"
        maxLength={240}
        onFocus={(): void => setOpen(true)}
        onClick={(): void => setOpen(true)}
        onBlur={close}
        onKeyDown={keyDown}
        onChange={(event: ChangeEvent<HTMLInputElement>): void => {
          setQuery(event.currentTarget.value);
          setActive(-1);
          setOpen(true);
        }}
      />
      {open ? (
        <div className="recipe-import__options recipe-import__target-options">
          {suggesting && recipes.length > 0 ? (
            <div className="recipe-import__option-heading">{text.destination.suggestions}</div>
          ) : null}
          <div role="listbox" id={`${id}-listbox`} aria-label={text.destination.target}>
            {recipes.map((recipe: ImportRecipeOption, index: number): JSX.Element => (
              <div
                key={recipe.publicId}
                id={`${id}-option-${recipe.publicId}`}
                role="option"
                aria-selected={recipe.publicId === selected?.publicId}
                className={`recipe-import__option${active === index ? ' recipe-import__option--active' : ''}`}
                onMouseDown={(event: MouseEvent<HTMLDivElement>): void => event.preventDefault()}
                onMouseEnter={(): void => setActive(index)}
                onClick={(): void => select(recipe)}
              >
                <strong>{recipe.title}</strong>
                <span>/{recipe.slug}</span>
              </div>
            ))}
          </div>
          {recipes.length === 0 ? (
            <p className="recipe-import__option-status" role="status">
              {searchTerm.length === 0
                ? text.destination.searchPlaceholder
                : current === null
                  ? text.searching
                  : current.failed
                    ? text.destination.searchFailed
                    : suggesting
                      ? text.destination.noSuggestions
                      : text.noMatches}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
