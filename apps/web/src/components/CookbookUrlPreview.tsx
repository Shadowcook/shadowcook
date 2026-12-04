import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { Translation } from '../i18n';
import { request } from '../lib/api/client';
import { cookbookSlugBase, isValidCookbookName } from '../lib/cookbook-name';

interface SlugPreview {
  slug: string;
  available: boolean;
  blocked: boolean;
}

interface PreviewResult {
  name: string;
  attempt: number;
  preview: SlugPreview | null;
}

export function useCookbookUrlPreview(
  cookbookName: string,
  attempt: number = 0,
): SlugPreview | null | undefined {
  const [result, setResult] = useState<PreviewResult | null>(null);
  const normalizedName: string = cookbookName.trim();
  const validCookbookName: boolean = isValidCookbookName(normalizedName);

  useEffect((): (() => void) | void => {
    if (!validCookbookName) return;
    const controller: AbortController = new AbortController();
    const timeoutId: number = window.setTimeout((): void => {
      void request<SlugPreview>(
        `/account/cookbook-slug-preview?cookbookName=${encodeURIComponent(normalizedName)}`,
        { signal: controller.signal },
      )
        .then((preview: SlugPreview): void => {
          if (!controller.signal.aborted) setResult({ name: normalizedName, attempt, preview });
        })
        .catch((): void => {
          if (!controller.signal.aborted)
            setResult({ name: normalizedName, attempt, preview: null });
        });
    }, 200);
    return (): void => {
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [normalizedName, validCookbookName, attempt]);

  return result?.name === normalizedName && result.attempt === attempt ? result.preview : undefined;
}

export default function CookbookUrlPreview({
  cookbookName,
  text,
}: {
  cookbookName: string;
  text: Translation;
}): JSX.Element {
  const preview: SlugPreview | null | undefined = useCookbookUrlPreview(cookbookName);
  return (
    <CookbookSlugPreview
      slug={cookbookSlugBase(cookbookName)}
      validName={isValidCookbookName(cookbookName)}
      collision={preview?.available === false && !preview.blocked}
      blocked={preview?.blocked}
      text={text}
    />
  );
}

export function CookbookSlugPreview({
  slug,
  validName,
  collision,
  blocked = false,
  text,
}: {
  slug: string;
  validName: boolean;
  collision: boolean;
  blocked?: boolean;
  text: Translation;
}): JSX.Element {
  const url: string =
    validName && slug ? `${window.location.origin}/${encodeURIComponent(slug)}` : '';
  return (
    <output className="cookbook-url-preview" aria-live="polite">
      <span>{text.cookbookUrlPreview.label}</span>
      {validName ? (
        <code title={url || undefined}>{url || '\u00a0'}</code>
      ) : (
        <small>{text.cookbookUrlPreview.invalidName}</small>
      )}
      {blocked ? <small>{text.registration.cookbookBlocked}</small> : null}
      {collision ? <small>{text.cookbookUrlPreview.collision}</small> : null}
    </output>
  );
}
