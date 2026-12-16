import type { JSX } from 'react';

import type { RecipeLink } from '../model/types';
import { recipeReferencePattern } from '../model/recipe-references';

interface RecipeInstructionProperties {
  instruction: string;
  recipeLinks: RecipeLink[];
  tenantSlug?: string;
}

export default function RecipeInstruction(properties: RecipeInstructionProperties): JSX.Element {
  const linksById: Map<string, RecipeLink> = new Map(
    properties.recipeLinks.map((link: RecipeLink): [string, RecipeLink] => [
      link.public_id.toLowerCase(),
      link,
    ]),
  );
  const parts: JSX.Element[] = [];
  let cursor: number = 0;
  for (const match of properties.instruction.matchAll(recipeReferencePattern)) {
    if (match.index > cursor)
      parts.push(<span key={cursor}>{properties.instruction.slice(cursor, match.index)}</span>);
    const reference: RecipeLink | undefined = linksById.get(match[1]!.toLowerCase());
    if (reference === undefined) {
      parts.push(<span key={match.index}>{match[0]}</span>);
    } else if (properties.tenantSlug === undefined) {
      parts.push(<span key={match.index}>{reference.title}</span>);
    } else {
      parts.push(
        <a
          key={match.index}
          href={`/${encodeURIComponent(properties.tenantSlug)}/recipes/${encodeURIComponent(reference.slug)}`}
        >
          {reference.title}
        </a>,
      );
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < properties.instruction.length)
    parts.push(<span key={cursor}>{properties.instruction.slice(cursor)}</span>);
  return <>{parts}</>;
}
