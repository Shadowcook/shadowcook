import type { Token } from 'markdown-it';
import type { Content, ContentText, TableCell } from 'pdfmake/interfaces';
import { parseRecipeMarkdown } from './recipe-markdown.ts';
import {
  recipePdfReferenceText,
  recipePdfSourceUrl,
  type RecipePdfLinkContext,
} from './recipe-pdf-links.ts';
import {
  recipePdfMarkdownInline,
  type RecipePdfMarkdownContext,
} from './recipe-pdf-markdown-inline.ts';
import type { RecipeDetail, RecipeLink } from './types.ts';

export function createRecipePdfMarkdownRenderer(
  recipe: RecipeDetail,
  linkContext?: RecipePdfLinkContext,
): (source: string) => Content[] {
  const context: RecipePdfMarkdownContext = {
    links: new Map(
      (recipe.recipe_links ?? []).map((link: RecipeLink): [string, RecipeLink] => [
        link.public_id.toLowerCase(),
        link,
      ]),
    ),
    recipeLinks: linkContext,
    sourceUrl: linkContext === undefined ? undefined : recipePdfSourceUrl(recipe, linkContext),
  };

  return (source: string): Content[] => {
    const tokens: Token[] = parseRecipeMarkdown(source);
    // Keep authored whitespace in plain paragraphs, including legacy instructions.
    if (tokens.length === 3 && tokens[0]?.type === 'paragraph_open') {
      const children: Token[] = tokens[1]?.children ?? [];
      if (children.every((token: Token): boolean => ['text', 'softbreak'].includes(token.type))) {
        const parsed: string = children.map((token: Token): string => token.content).join('');
        if (source.replace(/\s+/g, '') === parsed.replace(/\s+/g, '')) {
          const parts: ContentText[] = recipePdfReferenceText(
            source,
            context.links,
            context.recipeLinks,
          );
          return [
            {
              text: parts.length === 1 && parts[0]?.link === undefined ? parts[0]!.text : parts,
              preserveLeadingSpaces: true,
            },
          ];
        }
      }
    }
    return renderBlocks(tokens.values(), context);
  };
}

function renderBlocks(
  tokens: IterableIterator<Token>,
  context: RecipePdfMarkdownContext,
): Content[] {
  const blocks: Content[] = [];
  for (const token of tokens) {
    if (token.nesting === -1) break;
    switch (token.type) {
      case 'paragraph_open':
        blocks.push({
          stack: renderBlocks(tokens, context),
          margin: [0, 0, 0, token.hidden ? 2 : 5],
        });
        break;
      case 'heading_open':
        blocks.push({
          stack: renderBlocks(tokens, context),
          bold: true,
          fontSize: token.tag === 'h1' ? 16 : token.tag === 'h2' ? 14 : 12,
          margin: [0, 3, 0, 5],
        });
        break;
      case 'inline':
        blocks.push({ text: recipePdfMarkdownInline(token.children ?? [], context) });
        break;
      case 'blockquote_open':
        blocks.push({
          stack: renderBlocks(tokens, context),
          italics: true,
          color: '#685b52',
          margin: [10, 0, 0, 5],
        });
        break;
      case 'bullet_list_open':
        blocks.push({ ul: renderBlocks(tokens, context), margin: [0, 0, 0, 5] });
        break;
      case 'ordered_list_open':
        blocks.push({
          ol: renderBlocks(tokens, context),
          start: Number(token.attrGet('start') ?? 1),
          margin: [0, 0, 0, 5],
        });
        break;
      case 'list_item_open':
        blocks.push({ stack: renderBlocks(tokens, context) });
        break;
      case 'table_open':
        blocks.push(renderTable(tokens, context));
        break;
      case 'code_block':
      case 'fence':
        blocks.push({
          text: token.content.replace(/\n$/, ''),
          preserveLeadingSpaces: true,
          background: '#f4eee6',
          margin: [0, 0, 0, 5],
        });
        break;
      case 'hr':
        blocks.push({
          canvas: [{ type: 'line', x1: 0, x2: 36, y1: 0, y2: 0, lineColor: '#685b52' }],
          margin: [0, 4, 0, 7],
        });
        break;
    }
  }
  return blocks;
}

function renderTable(tokens: IterableIterator<Token>, context: RecipePdfMarkdownContext): Content {
  const body: TableCell[][] = [];
  let row: TableCell[] = [];
  for (const token of tokens) {
    if (token.type === 'table_close') break;
    if (token.type === 'tr_open') {
      row = [];
      body.push(row);
    }
    if (token.type === 'th_open' || token.type === 'td_open') {
      row.push({ stack: renderBlocks(tokens, context), bold: token.type === 'th_open' });
    }
  }
  return {
    table: { body, widths: body[0]!.map((): '*' => '*') },
    layout: 'lightHorizontalLines',
    margin: [0, 0, 0, 5],
  };
}
