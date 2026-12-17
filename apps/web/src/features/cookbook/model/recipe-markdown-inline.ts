import type { MarkdownIt, StateInline, Token } from 'markdown-it';

function markInlineFormat(state: StateInline, silent: boolean): boolean {
  if (state.src[state.pos] !== '<') return false;
  const match: RegExpExecArray | null = /^<(\/?)(u|sub|sup)>/.exec(
    state.src.slice(state.pos, Math.min(state.pos + 6, state.posMax)),
  );
  if (match === null) return false;
  if (!silent) {
    const token: Token = state.push('recipe_format_marker', match[2]!, 0);
    token.content = match[0];
  }
  state.pos += match[0].length;
  return true;
}

export function addRecipeInlineFormats(markdown: MarkdownIt): void {
  markdown.inline.ruler.before('autolink', 'recipe_format_marker', markInlineFormat);
  markdown.core.ruler.after('inline', 'recipe_inline_formats', (state): void => {
    for (const token of state.tokens) {
      const openMarkers: Token[] = [];
      for (const child of token.children ?? []) {
        if (child.type !== 'recipe_format_marker') continue;
        child.type = 'text';
        if (!child.content.startsWith('</')) {
          openMarkers.push(child);
          continue;
        }
        const opening: Token | undefined = openMarkers.at(-1);
        if (opening?.tag !== child.tag || opening.level !== child.level) continue;
        openMarkers.pop();
        opening.type = 'recipe_format_open';
        opening.nesting = 1;
        child.type = 'recipe_format_close';
        child.nesting = -1;
      }
    }
  });
}
