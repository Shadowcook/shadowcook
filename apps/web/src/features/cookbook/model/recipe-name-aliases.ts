export const recipeNameAliasLimit: number = 20;

export interface RecipeNameAliasesForm {
  names: string[];
  input: string;
  editingName: string | null;
}

type NameAliasIssue =
  'nameAliasRequired' | 'nameAliasDuplicate' | 'nameAliasInvalid' | 'nameAliasLimitReached';

export type RecipeNameAliasesResult =
  { names: string[]; issue: null } | { names: null; issue: NameAliasIssue };

export function recipeNameAliasesForm(names: string[] = []): RecipeNameAliasesForm {
  return { names, input: '', editingName: null };
}

export function resolveRecipeNameAliases(form: RecipeNameAliasesForm): RecipeNameAliasesResult {
  const name: string = form.input.trim();
  if (name.length === 0) {
    return form.editingName === null
      ? { names: form.names, issue: null }
      : { names: null, issue: 'nameAliasRequired' };
  }

  if ([...name].length > 240 || /[\r\n\0]/.test(name))
    return { names: null, issue: 'nameAliasInvalid' };
  if (name !== form.editingName && form.names.includes(name))
    return { names: null, issue: 'nameAliasDuplicate' };

  if (form.editingName !== null) {
    return {
      names: form.names.map((existing: string): string =>
        existing === form.editingName ? name : existing,
      ),
      issue: null,
    };
  }
  if (form.names.length >= recipeNameAliasLimit)
    return { names: null, issue: 'nameAliasLimitReached' };

  return { names: [...form.names, name], issue: null };
}
