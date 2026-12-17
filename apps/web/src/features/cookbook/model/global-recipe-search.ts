export interface GlobalRecipeMatch {
  public_id: string;
  slug: string;
  title: string;
  summary: string | null;
  image_url: string | null;
  cookbook_slug: string;
  cookbook_name: string;
}

export interface GlobalRecipeSearchResponse {
  recipes: GlobalRecipeMatch[];
  page: number;
  hasNextPage: boolean;
}
