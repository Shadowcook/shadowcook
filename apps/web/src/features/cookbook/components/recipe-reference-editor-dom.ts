import { recipeReferencePattern } from '../model/recipe-references';

const referenceSelector: string = '[data-recipe-reference]';

export function recipeReferenceSpan(reference: string, title: string): HTMLSpanElement {
  const span: HTMLSpanElement = document.createElement('span');
  span.contentEditable = 'false';
  span.dataset.recipeReference = reference;
  span.textContent = title;
  return span;
}

export function renderRecipeReferenceText(
  value: string,
  titleFor: (id: string) => string,
): DocumentFragment {
  const fragment: DocumentFragment = document.createDocumentFragment();
  let offset: number = 0;
  for (const match of value.matchAll(recipeReferencePattern)) {
    fragment.append(value.slice(offset, match.index));
    fragment.append(recipeReferenceSpan(match[0], titleFor(match[1]!.toLowerCase())));
    offset = match.index + match[0].length;
  }
  fragment.append(value.slice(offset));
  return fragment;
}

export function readRecipeReferenceText(container: Node): string {
  let value: string = '';
  let previousWasBlock: boolean = false;
  for (const node of container.childNodes) {
    if (node.nodeName === 'BR' && node === container.lastChild) break;
    const element: HTMLElement | null = node instanceof HTMLElement ? node : null;
    const isBlock: boolean = element?.tagName === 'DIV' || element?.tagName === 'P';
    if ((isBlock || previousWasBlock) && node !== container.firstChild && !value.endsWith('\n')) {
      value += '\n';
    } else if (previousWasBlock && isBlock) {
      // An empty browser-generated line still separates its neighboring blocks.
      value += '\n';
    }
    value +=
      element?.dataset.recipeReference ??
      (node.nodeName === 'BR'
        ? '\n'
        : element === null
          ? (node.textContent ?? '')
          : readRecipeReferenceText(node));
    previousWasBlock = isBlock;
  }
  return value;
}

export function insertRecipeReferenceMarkup(html: string): void {
  // Browser editing commands keep the insertion in the native undo history.
  document.execCommand('insertHTML', false, html);
  const caret: Selection | null = window.getSelection();
  const inserted: Element | null =
    caret?.anchorNode?.parentElement?.closest(referenceSelector) ?? null;
  if (caret === null || inserted === null) return;
  const afterReference: Range = new Range();
  afterReference.setStartAfter(inserted);
  afterReference.collapse(true);
  caret.removeAllRanges();
  caret.addRange(afterReference);
}

export function deleteAdjacentRecipeReference(editor: HTMLElement, backwards: boolean): boolean {
  const caret: Selection | null = window.getSelection();
  const anchor: Node | null = caret?.anchorNode ?? null;
  if (caret === null || anchor === null || !caret.isCollapsed || !editor.contains(anchor)) {
    return false;
  }

  const anchorElement: Element | null = anchor instanceof Element ? anchor : anchor.parentElement;
  const reference: Element | undefined =
    anchorElement?.closest(referenceSelector) ??
    Array.from(editor.querySelectorAll(referenceSelector)).find((candidate: Element): boolean => {
      const gap: Range = caret.getRangeAt(0).cloneRange();
      if (backwards) gap.setStartAfter(candidate);
      else gap.setEndBefore(candidate);
      // Setting the opposite endpoint collapses the range for a reference on the wrong side.
      if (gap.comparePoint(anchor, caret.anchorOffset) !== 0 || gap.toString() !== '') return false;
      return gap.cloneContents().querySelector(`br, div, p, ${referenceSelector}`) === null;
    });
  if (reference === undefined) return false;

  const target: Range = new Range();
  target.selectNode(reference);
  caret.removeAllRanges();
  caret.addRange(target);
  // Use native deletion so Undo restores the whole reference.
  if (!document.execCommand('delete')) target.deleteContents();
  return true;
}

export function recipeReferenceSelection(
  editor: HTMLDivElement,
  range: Range,
): {
  start: number;
  end: number;
} {
  const prefix: Range = document.createRange();
  prefix.selectNodeContents(editor);
  function offsetAt(node: Node, offset: number): number {
    prefix.setEnd(node, offset);
    const contents: DocumentFragment = prefix.cloneContents();
    // A selected trailing line break belongs to the prefix, not to the editor's placeholder.
    if (contents.lastChild?.nodeName === 'BR') contents.append(document.createTextNode(''));
    return readRecipeReferenceText(contents).length;
  }
  return {
    start: offsetAt(range.startContainer, range.startOffset),
    end: offsetAt(range.endContainer, range.endOffset),
  };
}

export function selectRecipeReferenceText(
  editor: HTMLDivElement,
  start: number,
  end: number,
): void {
  const range: Range = document.createRange();
  function setBoundary(offset: number, isStart: boolean): void {
    let remaining: number = offset;
    for (const [index, node] of Array.from(editor.childNodes).entries()) {
      if (node instanceof Text) {
        if (remaining <= node.length) {
          if (isStart) range.setStart(node, remaining);
          else range.setEnd(node, remaining);
          return;
        }
        remaining -= node.length;
      } else if (node instanceof HTMLElement && node.dataset.recipeReference !== undefined) {
        const length: number = node.dataset.recipeReference.length;
        if (remaining <= length) {
          const boundary: number =
            remaining === 0 || (isStart && remaining < length) ? index : index + 1;
          if (isStart) range.setStart(editor, boundary);
          else range.setEnd(editor, boundary);
          return;
        }
        remaining -= length;
      }
    }
    if (isStart) range.setStart(editor, editor.childNodes.length);
    else range.setEnd(editor, editor.childNodes.length);
  }
  setBoundary(start, true);
  setBoundary(end, false);
  const selection: Selection | null = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
