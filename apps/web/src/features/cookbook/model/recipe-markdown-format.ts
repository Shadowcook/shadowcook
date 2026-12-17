export type MarkdownFormat =
  'bold' | 'italic' | 'underline' | 'subscript' | 'superscript' | 'heading2' | 'heading3';

type InlineFormat = Exclude<MarkdownFormat, 'heading2' | 'heading3'>;

const inlineMarkers: Record<InlineFormat, readonly [string, string]> = {
  bold: ['**', '**'],
  italic: ['*', '*'],
  underline: ['<u>', '</u>'],
  subscript: ['<sub>', '</sub>'],
  superscript: ['<sup>', '</sup>'],
};

export interface MarkdownSelection {
  start: number;
  end: number;
}

export interface MarkdownEdit extends MarkdownSelection {
  value: string;
}

export function formatRecipeMarkdown(
  source: string,
  { start, end }: MarkdownSelection,
  format: MarkdownFormat,
): MarkdownEdit {
  if (format === 'heading2' || format === 'heading3') {
    const lineStart: number = start === 0 ? 0 : source.lastIndexOf('\n', start - 1) + 1;
    const prefix: string =
      /^(?: {0,3}#{1,6}(?:[ \t]+|(?=\n|$)))/.exec(source.slice(lineStart))?.[0] ?? '';
    const marker: string = format === 'heading2' ? '## ' : '### ';
    const contentStart: number = lineStart + prefix.length;
    return {
      value: source.slice(0, lineStart) + marker + source.slice(contentStart),
      start: lineStart + marker.length + Math.max(0, start - contentStart),
      end: lineStart + marker.length + Math.max(0, end - contentStart),
    };
  }

  const [open, close]: readonly [string, string] = inlineMarkers[format];
  const selection: string = source.slice(start, end);
  const paragraphs: string[] = selection.split(/(\n[ \t]*\n(?:[ \t]*\n)*)/);
  const formatted: string = paragraphs
    .map((paragraph: string, index: number): string =>
      index % 2 === 0
        ? paragraph.replace(/^(\s*)(\S[\s\S]*?)(\s*)$/, `$1${open}$2${close}$3`)
        : paragraph,
    )
    .join('');

  if (formatted === selection) {
    return {
      value: source.slice(0, end) + open + close + source.slice(end),
      start: end + open.length,
      end: end + open.length,
    };
  }

  const leadingSpace: number = selection.length - selection.trimStart().length;
  const trailingSpace: number = selection.length - selection.trimEnd().length;
  return {
    value: source.slice(0, start) + formatted + source.slice(end),
    start: start + leadingSpace + open.length,
    end: start + formatted.length - trailingSpace - close.length,
  };
}
