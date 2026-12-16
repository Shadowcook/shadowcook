import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type {
  ClipboardEvent,
  Dispatch,
  DragEvent,
  FocusEvent,
  JSX,
  KeyboardEvent,
  Ref,
  RefObject,
  SetStateAction,
} from 'react';
import type { Translation } from '../../../i18n';
import {
  formatRecipeMarkdown,
  type MarkdownEdit,
  type MarkdownFormat,
  type MarkdownSelection,
} from '../model/recipe-markdown-format';
import { recipeReferencePattern, type EditorRecipeReference } from '../model/recipe-references';
import RecipeLinkPicker from './RecipeLinkPicker';
import {
  deleteAdjacentRecipeReference,
  insertRecipeReferenceMarkup,
  readRecipeReferenceText,
  recipeReferenceSelection,
  recipeReferenceSpan,
  renderRecipeReferenceText,
  selectRecipeReferenceText,
} from './recipe-reference-editor-dom';

const recipeClipboardType: string = 'application/x-shadowcook-recipe-text';

interface RecipeFormattingHandle {
  format: (format: MarkdownFormat) => void;
}

export type RecipeFormattingTarget = RefObject<RecipeFormattingHandle | null>;
export type SetRecipeFormattingTarget = Dispatch<SetStateAction<RecipeFormattingTarget | null>>;

interface RecipeReferenceEditorProperties {
  editorRef?: Ref<HTMLDivElement>;
  setFormattingTarget: SetRecipeFormattingTarget;
  label: string;
  tenantSlug: string;
  text: Translation;
  value: string;
  titles: ReadonlyMap<string, string | null>;
  maxLength?: number;
  onChange: (value: string) => void;
}

interface LinkSelection {
  range: Range;
  search: string;
}

export default function RecipeReferenceEditor(
  properties: RecipeReferenceEditorProperties,
): JSX.Element {
  const editor = useRef<HTMLDivElement | null>(null);
  const formattingTarget: RecipeFormattingTarget = useRef<RecipeFormattingHandle | null>(null);
  const { setFormattingTarget } = properties;
  const savedRange = useRef<Range | null>(null);
  const localTitles = useRef<Map<string, string>>(new Map<string, string>());
  const [selection, setSelection] = useState<LinkSelection | null>(null);

  useImperativeHandle(formattingTarget, (): RecipeFormattingHandle => ({
    format: formatSelection,
  }));

  useEffect((): (() => void) => {
    return (): void => {
      setFormattingTarget((target: RecipeFormattingTarget | null): RecipeFormattingTarget | null =>
        target === formattingTarget ? null : target,
      );
    };
  }, [setFormattingTarget, formattingTarget]);

  function titleFor(id: string): string {
    return (
      properties.titles.get(id) ??
      localTitles.current.get(id) ??
      properties.text.recipeEditor.unavailableRecipeLink
    );
  }

  useLayoutEffect((): void => {
    const element: HTMLDivElement | null = editor.current;
    if (element === null) return;
    if (readRecipeReferenceText(element) !== properties.value) {
      element.replaceChildren(renderRecipeReferenceText(properties.value, titleFor));
    }
    for (const span of element.querySelectorAll<HTMLElement>('[data-recipe-reference]')) {
      const match: RegExpMatchArray | undefined = [
        ...(span.dataset.recipeReference ?? '').matchAll(recipeReferencePattern),
      ][0];
      if (match === undefined) continue;
      const title: string = titleFor(match[1]!.toLowerCase());
      if (span.textContent !== title) span.textContent = title;
    }
  });

  function selectLinkQuery(): void {
    const caret: Selection | null = window.getSelection();
    const node: Node | null = caret?.anchorNode ?? null;
    if (
      caret === null ||
      !caret.isCollapsed ||
      !(node instanceof Text) ||
      !editor.current?.contains(node) ||
      node.parentElement?.closest('[data-recipe-reference]')
    ) {
      setSelection(null);
      return;
    }
    const beforeCursor: string = node.data.slice(0, caret.anchorOffset);
    const match: RegExpMatchArray | null = /@([^\s@]*)$/.exec(beforeCursor);
    if (match === null) {
      setSelection(null);
      return;
    }
    const range: Range = new Range();
    range.setStart(node, match.index!);
    range.setEnd(node, caret.anchorOffset);
    setSelection({ range, search: match[1]! });
  }

  function updateValue(): boolean {
    const element: HTMLDivElement | null = editor.current;
    if (element === null) return false;
    const value: string = readRecipeReferenceText(element);
    if (properties.maxLength !== undefined && value.length > properties.maxLength) {
      element.replaceChildren(renderRecipeReferenceText(properties.value, titleFor));
      setSelection(null);
      return false;
    }
    properties.onChange(value);
    return true;
  }

  function insertRecipe(recipe: EditorRecipeReference): void {
    const element: HTMLDivElement | null = editor.current;
    if (
      selection === null ||
      element === null ||
      !element.contains(selection.range.commonAncestorContainer)
    )
      return;
    const reference: string = `{recipe:${recipe.publicId}}`;
    const newLength: number =
      readRecipeReferenceText(element).length -
      selection.range.toString().length +
      reference.length;
    if (properties.maxLength !== undefined && newLength > properties.maxLength) {
      setSelection(null);
      element.focus();
      return;
    }

    localTitles.current.set(recipe.publicId.toLowerCase(), recipe.title);
    const span: HTMLSpanElement = recipeReferenceSpan(reference, recipe.title);
    element.focus();
    const caret: Selection | null = window.getSelection();
    if (caret === null) return;
    caret.removeAllRanges();
    caret.addRange(selection.range);
    insertRecipeReferenceMarkup(span.outerHTML);
    setSelection(null);
    updateValue();
  }

  function formatSelection(format: MarkdownFormat): void {
    const element: HTMLDivElement | null = editor.current;
    const caret: Selection | null = window.getSelection();
    if (element === null || caret === null || element.closest('[hidden], [inert]')) return;
    const range: Range | null =
      caret.rangeCount > 0 && element.contains(caret.getRangeAt(0).commonAncestorContainer)
        ? caret.getRangeAt(0)
        : savedRange.current;
    const source: string = readRecipeReferenceText(element);
    const offsets: MarkdownSelection =
      range !== null && element.contains(range.commonAncestorContainer)
        ? recipeReferenceSelection(element, range)
        : { start: source.length, end: source.length };
    const edit: MarkdownEdit = formatRecipeMarkdown(source, offsets, format);
    element.focus();
    if (properties.maxLength !== undefined && edit.value.length > properties.maxLength) return;

    const markup: HTMLDivElement = document.createElement('div');
    markup.append(renderRecipeReferenceText(edit.value, titleFor));
    const contents: Range = document.createRange();
    contents.selectNodeContents(element);
    caret.removeAllRanges();
    caret.addRange(contents);
    // Use the browser editing command so the formatting remains undoable.
    document.execCommand('insertHTML', false, markup.innerHTML);
    if (readRecipeReferenceText(element) !== edit.value) {
      element.replaceChildren(...markup.childNodes);
    }
    selectRecipeReferenceText(element, edit.start, edit.end);
    savedRange.current = null;
    setSelection(null);
    properties.onChange(edit.value);
  }

  function copy(event: ClipboardEvent<HTMLDivElement>): void {
    const caret: Selection | null = window.getSelection();
    if (caret === null || caret.isCollapsed || caret.rangeCount === 0) return;
    const contents: DocumentFragment = caret.getRangeAt(0).cloneContents();
    if (contents.querySelector('[data-recipe-reference]') === null) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', caret.toString());
    event.clipboardData.setData(recipeClipboardType, readRecipeReferenceText(contents));
    if (event.type === 'cut') document.execCommand('delete');
  }

  function paste(event: ClipboardEvent<HTMLDivElement>): void {
    const value: string = (
      event.clipboardData.getData(recipeClipboardType) || event.clipboardData.getData('text/plain')
    ).replace(/\r\n?/g, '\n');
    event.preventDefault();
    if (value === '') return;
    if ([...value.matchAll(recipeReferencePattern)].length === 0) {
      document.execCommand('insertText', false, value);
      return;
    }
    const markup: HTMLDivElement = document.createElement('div');
    markup.append(renderRecipeReferenceText(value, titleFor));
    insertRecipeReferenceMarkup(markup.innerHTML);
  }

  function deleteReference(event: KeyboardEvent<HTMLDivElement>): void {
    if (
      (event.key !== 'Backspace' && event.key !== 'Delete') ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.nativeEvent.isComposing
    )
      return;
    if (deleteAdjacentRecipeReference(event.currentTarget, event.key === 'Backspace')) {
      event.preventDefault();
      setSelection(null);
      updateValue();
    }
  }

  return (
    <div
      className="recipe-reference-editor"
      onBlur={(event: FocusEvent<HTMLDivElement>): void => {
        if (!event.currentTarget.contains(event.relatedTarget)) setSelection(null);
      }}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>): void => {
        if (selection === null || event.key !== 'Escape') return;
        event.stopPropagation();
        setSelection(null);
        editor.current?.focus();
      }}
    >
      <div
        ref={(element: HTMLDivElement | null): void => {
          editor.current = element;
          if (typeof properties.editorRef === 'function') properties.editorRef(element);
          else if (properties.editorRef) properties.editorRef.current = element;
        }}
        className="recipe-reference-editor__input"
        contentEditable="true"
        role="textbox"
        aria-label={properties.label}
        aria-multiline="true"
        onInput={(): void => {
          if (updateValue()) selectLinkQuery();
        }}
        onFocus={(): void => setFormattingTarget(formattingTarget)}
        onBlur={(): void => {
          const caret: Selection | null = window.getSelection();
          const range: Range | undefined = caret?.rangeCount ? caret.getRangeAt(0) : undefined;
          savedRange.current =
            range !== undefined && editor.current?.contains(range.commonAncestorContainer)
              ? range.cloneRange()
              : null;
        }}
        onClick={selectLinkQuery}
        onKeyDown={deleteReference}
        onCopy={copy}
        onCut={copy}
        onPaste={paste}
        onDrop={(event: DragEvent<HTMLDivElement>): void => event.preventDefault()}
      />
      {selection === null ? null : (
        <RecipeLinkPicker
          tenantSlug={properties.tenantSlug}
          initialSearch={selection.search}
          text={properties.text}
          onSelect={insertRecipe}
        />
      )}
    </div>
  );
}
