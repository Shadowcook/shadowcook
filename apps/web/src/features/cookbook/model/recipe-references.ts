export const recipeReferencePattern: RegExp =
  /\{recipe:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\}/gi;

export const recipeLookupBatchSize: number = 100;

export interface EditorRecipeReference {
  publicId: string;
  title: string;
}
