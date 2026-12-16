import type { Token } from 'markdown-it';
import type { ContentText } from 'pdfmake/interfaces';
import { recipePdfReferenceText, type RecipePdfLinkContext } from './recipe-pdf-links.ts';
import type { RecipeLink } from './types.ts';

export interface RecipePdfMarkdownContext {
  links: ReadonlyMap<string, RecipeLink>;
  recipeLinks?: RecipePdfLinkContext;
  sourceUrl?: string;
}

type InlineStyle = Omit<ContentText, 'text'>;

const linkStyle: InlineStyle = { color: '#5b6242', decoration: 'underline' };

export function recipePdfMarkdownInline(
  tokens: Token[],
  context: RecipePdfMarkdownContext,
): ContentText[] {
  const runs: ContentText[] = [];
  const styles: InlineStyle[] = [];
  let style: InlineStyle = {};
  let insideLink: boolean = false;
  for (const token of tokens) {
    if (token.nesting === 1) {
      styles.push(style);
      style = { ...style, ...inlineStyle(token, context.sourceUrl) };
      if (token.type === 'link_open') insideLink = true;
      continue;
    }
    if (token.nesting === -1) {
      style = styles.pop() ?? {};
      if (token.type === 'link_close') insideLink = false;
      continue;
    }

    switch (token.type) {
      case 'text':
        if (insideLink) {
          runs.push({ ...style, text: token.content });
        } else {
          for (const part of recipePdfReferenceText(
            token.content,
            context.links,
            context.recipeLinks,
          )) {
            runs.push({ ...style, ...part });
          }
        }
        break;
      case 'softbreak':
      case 'hardbreak':
        runs.push({ text: '\n' });
        break;
      case 'code_inline':
        runs.push({ ...style, background: '#f4eee6', text: token.content });
        break;
      case 'image':
        runs.push({
          ...style,
          text: imageAltText(token.children ?? []),
        });
        break;
    }
  }
  return runs;
}

function inlineStyle(token: Token, sourceUrl?: string): InlineStyle {
  switch (token.tag) {
    case 'strong':
      return { bold: true };
    case 'em':
      return { italics: true };
    case 'u':
      return { decoration: 'underline' };
    case 's':
      return { decoration: 'lineThrough' };
    case 'sub':
      return { sub: true, sup: false };
    case 'sup':
      return { sup: true, sub: false };
    case 'a': {
      const href: string | number | null = token.attrGet('href');
      if (typeof href !== 'string') return {};
      try {
        const target: URL = new URL(href, sourceUrl);
        if (['https:', 'http:', 'mailto:', 'tel:', 'ftp:'].includes(target.protocol)) {
          return { ...linkStyle, link: target.href };
        }
      } catch {
        // Relative links need a source URL to resolve in a standalone PDF.
      }
      return {};
    }
    default:
      return {};
  }
}

function imageAltText(tokens: Token[]): string {
  return tokens
    .map((token: Token): string => {
      if (token.type === 'image') return imageAltText(token.children ?? []);
      if (token.type === 'text' || token.type === 'code_inline') return token.content;
      return token.type === 'softbreak' || token.type === 'hardbreak' ? '\n' : '';
    })
    .join('');
}
