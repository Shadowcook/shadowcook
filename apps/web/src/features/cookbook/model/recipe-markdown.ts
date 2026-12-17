import MarkdownIt, { type Env, type MarkdownIt as MarkdownParser, type Token } from 'markdown-it';
import { addRecipeInlineFormats } from './recipe-markdown-inline.ts';
import { recipeReferencePattern } from './recipe-references.ts';
import type { RecipeLink } from './types.ts';

const markdown: MarkdownParser = new MarkdownIt({ html: false, breaks: true, linkify: true });
addRecipeInlineFormats(markdown);
const escapeHtml: (value: string) => string = markdown.utils.escapeHtml;

interface RecipeMarkdownEnvironment extends Env {
  links: ReadonlyMap<string, RecipeLink>;
  tenantSlug?: string;
}

markdown.renderer.rules.image = (tokens, index, options, environment, renderer): string =>
  escapeHtml(renderer.renderInlineAsText(tokens[index]!.children ?? [], options, environment));

markdown.renderer.rules.recipe_reference_text = (tokens, index, _options, environment): string => {
  const { links, tenantSlug } = environment as RecipeMarkdownEnvironment;
  const source: string = tokens[index]!.content;
  let html: string = '';
  let offset: number = 0;
  for (const match of source.matchAll(recipeReferencePattern)) {
    const link: RecipeLink | undefined = links.get(match[1]!.toLowerCase());
    if (link === undefined) continue;
    html += escapeHtml(source.slice(offset, match.index));
    const title: string = escapeHtml(link.title);
    if (tenantSlug === undefined) {
      html += title;
    } else {
      const href: string = `/${encodeURIComponent(tenantSlug)}/recipes/${encodeURIComponent(link.slug)}`;
      html += `<a href="${escapeHtml(href)}">${title}</a>`;
    }
    offset = match.index + match[0].length;
  }
  return html + escapeHtml(source.slice(offset));
};

export function renderRecipeMarkdown(
  source: string,
  recipeLinks: readonly RecipeLink[] = [],
  tenantSlug?: string,
): string {
  const environment: RecipeMarkdownEnvironment = {
    links: new Map(
      recipeLinks.map((link: RecipeLink): [string, RecipeLink] => [
        link.public_id.toLowerCase(),
        link,
      ]),
    ),
    tenantSlug,
  };
  const tokens: Token[] = markdown.parse(source, environment);
  if (environment.links.size > 0) {
    for (const token of tokens) {
      let insideLink: boolean = false;
      for (const child of token.children ?? []) {
        if (child.type === 'link_open') insideLink = true;
        if (child.type === 'link_close') insideLink = false;
        if (child.type === 'text' && !insideLink) child.type = 'recipe_reference_text';
      }
    }
  }
  return markdown.renderer.render(tokens, markdown.options, environment);
}

export function parseRecipeMarkdown(source: string): Token[] {
  return markdown.parse(source, {});
}

export function recipeMarkdownText(source: string): string {
  const text: string = parseRecipeMarkdown(source).map(markdownTokenText).join('').trim();
  // Preserve the author's spacing when Markdown only changes whitespace.
  return source.replace(/\s+/g, '') === text.replace(/\s+/g, '') ? source : text;
}

function markdownTokenText(token: Token): string {
  switch (token.type) {
    case 'inline':
    case 'image':
      return (token.children ?? []).map(markdownTokenText).join('');
    case 'text':
    case 'code_inline':
      return token.content;
    case 'code_block':
    case 'fence':
      return token.content;
    case 'softbreak':
    case 'hardbreak':
    case 'paragraph_close':
    case 'heading_close':
    case 'tr_close':
    case 'hr':
      return '\n';
    case 'th_close':
    case 'td_close':
      return ' ';
    default:
      return '';
  }
}
