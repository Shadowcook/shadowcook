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
