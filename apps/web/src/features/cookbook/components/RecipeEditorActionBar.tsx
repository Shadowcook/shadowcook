import { useEffect, useState } from 'react';
import type { JSX, ReactNode, ReactPortal } from 'react';
import { createPortal } from 'react-dom';

interface RecipeEditorActionBarProperties {
  children: ReactNode;
  label: string;
  status: ReactNode;
}

export default function RecipeEditorActionBar(
  properties: RecipeEditorActionBarProperties,
): ReactPortal | null {
  const [mount, setMount] = useState<HTMLElement | null>(null);

  useEffect((): void => {
    setMount(document.getElementById('recipe-editor-action-bar-mount'));
  }, []);

  if (mount === null) return null;

  const actionBar: JSX.Element = (
    <div className="recipe-editor-action-bar" role="group" aria-label={properties.label}>
      <div className="recipe-editor-action-bar__controls">{properties.children}</div>
      {properties.status}
    </div>
  );
  return createPortal(actionBar, mount);
}
