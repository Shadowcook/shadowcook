import { faMagnifyingGlass, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useState } from 'react';
import type { ChangeEvent, JSX } from 'react';
import type { Translation } from '../../../i18n';
import { subscribeToCookbookLocation } from '../browser/cookbook-location';
import {
  cookbookSearchLocation,
  cookbookSearchMaxLength,
  globalRecipeSearchLocation,
  globalRecipeSearchPath,
} from '../model/cookbook-search';
import type { CookbookSearchContext, CookbookSearchLocation } from '../model/cookbook-search';
import './cookbook-search.css';

interface CookbookSearchProperties {
  cookbook?: CookbookSearchContext;
  globalSearch?: CookbookSearchLocation;
  text: Translation['dashboard'];
}

type SearchScope = 'current' | 'all';

export default function CookbookSearch({
  cookbook,
  globalSearch,
  text,
}: CookbookSearchProperties): JSX.Element {
  const tenantSlug: string | undefined = cookbook?.tenantSlug;
  const [scope, setScope] = useState<SearchScope>(cookbook === undefined ? 'all' : 'current');
  const [location, setLocation] = useState<CookbookSearchLocation>(
    cookbook?.initialLocation ?? globalSearch ?? globalRecipeSearchLocation(new URLSearchParams()),
  );
  const { action, diet, filter } = location;
  const searchAction: string = scope === 'all' ? globalRecipeSearchPath : action;
  const clearHref: string = diet === '' ? action : `${action}?diet=${diet}`;

  useEffect((): (() => void) | undefined => {
    if (tenantSlug === undefined) return undefined;
    function updateLocation(): void {
      if (tenantSlug !== undefined)
        setLocation(cookbookSearchLocation(new URL(window.location.href), tenantSlug));
    }
    updateLocation();
    return subscribeToCookbookLocation(updateLocation);
  }, [tenantSlug]);

  return (
    <form className="head-bar__search" role="search" action={searchAction} method="get">
      <select
        aria-label={text.searchScope}
        value={scope}
        onChange={(event: ChangeEvent<HTMLSelectElement>): void =>
          setScope(event.currentTarget.value === 'all' ? 'all' : 'current')
        }
      >
        <option value="all">{text.allCookbooks}</option>
        {cookbook === undefined ? null : <option value="current">{cookbook.cookbookName}</option>}
      </select>
      <input
        key={`${action}:${filter}`}
        type="search"
        name="recipeFilter"
        aria-label={text.filterRecipes}
        placeholder={text.filterRecipes}
        defaultValue={filter}
        maxLength={cookbookSearchMaxLength}
      />
      {diet === '' ? null : <input type="hidden" name="diet" value={diet} />}
      <button
        type="submit"
        className="head-bar__icon-button"
        aria-label={text.submitSearch}
        title={text.submitSearch}
      >
        <FontAwesomeIcon icon={faMagnifyingGlass} aria-hidden="true" />
      </button>
      {filter === '' ? null : (
        <a
          className="head-bar__icon-button"
          href={clearHref}
          aria-label={text.clearSearch}
          title={text.clearSearch}
        >
          <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
        </a>
      )}
    </form>
  );
}
