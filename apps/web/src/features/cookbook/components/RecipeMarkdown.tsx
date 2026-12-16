import type { JSX } from 'react';
import { renderRecipeMarkdown } from '../model/recipe-markdown';
import type { RecipeLink } from '../model/types';
import './recipe-markdown.css';

interface Properties {
  source: string;
  className?: string;
  recipeLinks?: readonly RecipeLink[];
  tenantSlug?: string;
}

export default function RecipeMarkdown({
  source,
  className = '',
  recipeLinks,
  tenantSlug,
}: Properties): JSX.Element {
  return (
    <div
      className={`recipe-markdown ${className}`.trim()}
      dangerouslySetInnerHTML={{ __html: renderRecipeMarkdown(source, recipeLinks, tenantSlug) }}
    />
  );
}
