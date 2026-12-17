import assert from 'node:assert/strict';
import test from 'node:test';
import {
  recipeMarkdownText,
  renderRecipeMarkdown,
} from '../../src/features/cookbook/model/recipe-markdown.ts';
import { formatRecipeMarkdown } from '../../src/features/cookbook/model/recipe-markdown-format.ts';
import type { RecipeLink } from '../../src/features/cookbook/model/types.ts';

test('recipe Markdown renders paragraphs, line breaks, emphasis, links and lists', () => {
  const source: string =
    '**Mix** well.\nServe warm.\n\n- Add *salt*\n- [See note](https://example.test)';
  const html: string = renderRecipeMarkdown(source);
  assert.match(html, /<strong>Mix<\/strong> well\.<br>/);
  assert.match(html, /<ul>\s*<li>Add <em>salt<\/em><\/li>/);
  assert.match(html, /<a href="https:\/\/example\.test">See note<\/a>/);
  assert.equal(recipeMarkdownText(source), 'Mix well.\nServe warm.\nAdd salt\nSee note');
});

test('recipe Markdown escapes HTML and avoids unsafe links and image requests', () => {
  const html: string = renderRecipeMarkdown(
    '<script>test</script>\n\n[bad](javascript:alert%281%29) ![<alt>](https://example.test/image.png)',
  );
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;alt&gt;/);
  assert.doesNotMatch(html, /<script|<a\b|<img\b|image\.png/);
});

test('recipe references render safely in formatted text without nesting links', () => {
  const link: RecipeLink = {
    public_id: 'cf69a0c9-b593-44e1-b74c-66077de1d61c',
    title: 'Sauce <mild>',
    slug: 'sauce',
  };
  const reference: string = `{recipe:${link.public_id}}`;
  const html: string = renderRecipeMarkdown(
    `**${reference}** [${reference}](https://example.test) \`${reference}\``,
    [link],
    'test kitchen',
  );
  assert.match(
    html,
    /<strong><a href="\/test%20kitchen\/recipes\/sauce">Sauce &lt;mild&gt;<\/a><\/strong>/,
  );
  assert.match(html, /<a href="https:\/\/example\.test">\{recipe:/);
  assert.match(html, /<code>\{recipe:/);
  assert.match(renderRecipeMarkdown(reference, [link]), /Sauce &lt;mild&gt;/);
});

test('renders only the supported paired inline formatting tags without attributes', (): void => {
  const source: string = '<u>**Salt**</u>, H<sub>2</sub>O, and 2<sup>3</sup>';
  assert.equal(
    renderRecipeMarkdown(source),
    '<p><u><strong>Salt</strong></u>, H<sub>2</sub>O, and 2<sup>3</sup></p>\n',
  );
  assert.equal(recipeMarkdownText(source), 'Salt, H2O, and 23');

  const literal: string = '<u onclick="alert(1)">text</u> `<sub>code</sub>` <sup>unclosed';
  assert.doesNotMatch(renderRecipeMarkdown(literal), /<u\b|<sub>|<sup>/);
  assert.match(renderRecipeMarkdown(literal), /&lt;sup&gt;unclosed/);
});

test('formatting wraps selected text and places the caret inside empty markup', (): void => {
  assert.deepEqual(formatRecipeMarkdown('Add salt.', { start: 4, end: 8 }, 'bold'), {
    value: 'Add **salt**.',
    start: 6,
    end: 10,
  });
  assert.deepEqual(formatRecipeMarkdown('H', { start: 1, end: 1 }, 'subscript'), {
    value: 'H<sub></sub>',
    start: 6,
    end: 6,
  });
});

test('headings replace the current line prefix and preserve the cursor', (): void => {
  assert.deepEqual(formatRecipeMarkdown('Mix.\n## Sauce', { start: 13, end: 13 }, 'heading3'), {
    value: 'Mix.\n### Sauce',
    start: 14,
    end: 14,
  });
});
