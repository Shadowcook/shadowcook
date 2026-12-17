import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { after, before, test } from 'node:test';
import {
  createServer,
  type Server,
  type RequestListener,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  CookbookResponse,
  Recipe,
  RecipeDetail,
} from '../../src/features/cookbook/model/types.ts';
import type { RecipeJsonLd } from '../../src/features/cookbook/model/recipe-structured-data.ts';
import { pdfRecipeFixture } from '../fixtures/pdf-recipe.ts';

const recipe: RecipeDetail = pdfRecipeFixture();
recipe.selectedVariant = 'original';
recipe.steps[1]!.ingredients[1]!.special_kind = 'WAIT';
recipe.steps[1]!.ingredients[1]!.note = '30-40 Minuten';
const alternateRecipe: RecipeDetail = {
  ...recipe,
  selectedVariant: 'ohne-zucker',
  image_url: '/api/cookbook/media/test-recipe-cover',
  steps: [
    {
      ...recipe.steps[0]!,
      instruction: 'Haferflocken einrühren.',
      ingredients: [{ ...recipe.steps[0]!.ingredients[0]!, ingredient_name: 'Haferflocken' }],
    },
  ],
};
const cookbook: CookbookResponse = {
  tenant: { public_id: 'family', display_name: 'Family recipes', frontpage_heading: null },
  categories: [
    { public_id: 'baking', parent_public_id: null, name: 'Baking', slug: 'baking', sort_order: 0 },
    { public_id: 'cakes', parent_public_id: 'baking', name: 'Cakes', slug: 'cakes', sort_order: 0 },
  ],
  recipes: [
    {
      public_id: recipe.public_id,
      slug: recipe.slug,
      title: recipe.title,
      summary: recipe.summary,
      diet: recipe.diet,
      variants: recipe.variants,
      category_public_ids: ['cakes'],
    },
  ],
  frontpage: { shuffleSeed: '', recipes: [], page: 1, pageSize: 4, totalPages: 0, totalRecipes: 0 },
  canManageCategories: false,
  canManageRecipes: false,
  canDeleteRecipes: false,
  canCreateRecipes: false,
  canManageUsers: false,
  canManageIngredients: false,
  canManageUnits: false,
  canManageServiceAccounts: false,
  canCreateAiContexts: false,
};
// A synthetic large cookbook, with no real account or recipe export data.
for (let index: number = 0; index < 100; index += 1) {
  cookbook.recipes.push({
    ...cookbook.recipes[0]!,
    public_id: `other-${index}`,
    slug: `other-${index}`,
    title: `Unrelated recipe ${index}`,
    summary: `Synthetic overview entry ${index}`,
  });
}
cookbook.frontpage.recipes = cookbook.recipes.slice(1, 5);
const uncategorizedRecipe: Recipe = {
  ...cookbook.recipes[0]!,
  public_id: 'uncategorized',
  slug: 'uncategorized',
  title: 'Uncategorized result',
  category_public_ids: [],
};
cookbook.recipes.push(uncategorizedRecipe);
const cookbookSearchTerm: string = 'Käse & Kräuter';
const requests: string[] = [];
let api: Server;
let web: Server;
let origin: string;
let recipeStatus: number = 200;
let sessionBehavior: 'normal' | 'unavailable' | 'malformed' | 'hanging' = 'normal';
const previousOrigin: string | undefined = process.env.SHADOWCOOK_API_ORIGIN;
const previousAutostart: string | undefined = process.env.ASTRO_NODE_AUTOSTART;

before(async (): Promise<void> => {
  api = createServer((request: IncomingMessage, response: ServerResponse): void => {
    const path: string = request.url ?? '';
    requests.push(path);
    response.setHeader('content-type', 'application/json');
    if (path === '/auth/session' && sessionBehavior !== 'normal') {
      if (sessionBehavior === 'hanging') return;
      response.statusCode = sessionBehavior === 'unavailable' ? 503 : 200;
      response.end('<html>Invalid session response</html>');
    } else if (path.startsWith('/cookbook?tenantSlug=unavailable')) {
      response.statusCode = 503;
      response.end('<html>Database details must stay private</html>');
    } else if (
      path === '/auth/session' &&
      (request.headers.cookie?.includes('session=test') ||
        request.headers.cookie?.includes('shadowcook_session=member'))
    ) {
      response.end(JSON.stringify({ email: 'member@example.test', displayName: 'Member' }));
    } else if (
      path === '/auth/session' &&
      request.headers.cookie?.includes('shadowcook_session=other')
    ) {
      response.end(JSON.stringify({ email: 'other@example.test', displayName: 'Other Member' }));
    } else if (path === '/auth/session') {
      response.statusCode = 401;
      response.end('{}');
    } else if (path.startsWith('/cookbook?tenantSlug=family')) {
      const query: URLSearchParams = new URL(path, 'http://example.test').searchParams;
      const filter: string | null = query.get('recipeFilter');
      const result: CookbookResponse =
        filter === null
          ? cookbook
          : {
              ...cookbook,
              recipes: filter === cookbookSearchTerm ? [uncategorizedRecipe] : [],
              frontpage: { ...cookbook.frontpage, recipes: [] },
            };
      response.end(JSON.stringify(result));
    } else if (path.startsWith('/cookbook/recipe-search?')) {
      const query: URLSearchParams = new URL(path, 'http://example.test').searchParams;
      response.end(
        JSON.stringify({
          recipes:
            query.get('recipeFilter') === cookbookSearchTerm
              ? [
                  {
                    ...cookbook.recipes[0]!,
                    cookbook_slug: 'family',
                    cookbook_name: 'Family recipes',
                  },
                  {
                    ...uncategorizedRecipe,
                    cookbook_slug: 'friends',
                    cookbook_name: 'Friends recipes',
                  },
                ]
              : [],
          page: Number(query.get('page') ?? '1'),
          hasNextPage: true,
        }),
      );
    } else if (path.startsWith(`/cookbook/recipes/${recipe.public_id}`)) {
      response.statusCode = recipeStatus;
      response.setHeader('x-request-id', 'recipe-read-support');
      if (recipeStatus === 429) response.setHeader('retry-after', '30');
      const variant: RecipeDetail = path.endsWith('?variant=ohne-zucker')
        ? alternateRecipe
        : recipe;
      response.end(JSON.stringify(recipeStatus === 200 ? variant : { code: 'REQUEST_FAILED' }));
    } else {
      response.statusCode = 404;
      response.end('{}');
    }
  });
  process.env.SHADOWCOOK_API_ORIGIN = await listen(api);
  process.env.ASTRO_NODE_AUTOSTART = 'disabled';
  const entry: { handler: RequestListener } = await import(
    new URL('../../dist/server/entry.mjs', import.meta.url).href
  );
  web = createServer(entry.handler);
  origin = await listen(web);
});
after(async (): Promise<void> => {
  await Promise.all([close(web), close(api)]);
  if (previousOrigin === undefined) delete process.env.SHADOWCOOK_API_ORIGIN;
  else process.env.SHADOWCOOK_API_ORIGIN = previousOrigin;
  if (previousAutostart === undefined) delete process.env.ASTRO_NODE_AUTOSTART;
  else process.env.ASTRO_NODE_AUTOSTART = previousAutostart;
});

test('root has localized server-rendered marketing and real recipe steps with and without a session', async (): Promise<void> => {
  for (const [locale, headline] of [
    ['en', 'Your recipes. Your cookbook. Your kitchen.'],
    ['de', 'Deine Rezepte. Dein Kochbuch. Deine Küche.'],
  ]) {
    for (const session of ['', '; session=test']) {
      requests.length = 0;
      const response: Response = await fetch(`${origin}/?tracking=example`, {
        headers: { cookie: `shadowcook_locale=${locale}${session}` },
      });
      const html: string = await response.text();
      assert.equal(response.status, 200);
      assert.ok(html.includes(headline));
      assert.match(html, /class="recipe-steps"/);
      assert.match(html, /Cook the pasta in salted water/);
      assert.match(html, /href="\/explore"/);
      assert.match(
        html,
        /<select[^>]*><option value="all" selected="">(?:All cookbooks|Alle Kochbücher)<\/option><\/select>/,
      );
      assert.match(html, /href="\/register"/);
      assert.doesNotMatch(html, /tenant-selection|tracking=example/);
      assert.equal(
        requests.some((path: string): boolean => path.startsWith('/cookbook')),
        false,
      );
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
    }
  }
});

test('Explore owns the existing selection and never fetches a cookbook named explore', async (): Promise<void> => {
  requests.length = 0;
  const response: Response = await fetch(`${origin}/explore`);
  const html: string = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /tenant-selection/);
  assert.doesNotMatch(html, /landing-hero/);
  assert.match(html, /aria-current="page"/);
  assert.equal(
    requests.some((path: string): boolean => path.startsWith('/cookbook?')),
    false,
  );
});

test('short cookbook, nested category, recipe and variant URLs retain server-rendered content on repeated requests', async (): Promise<void> => {
  for (const path of [
    '/family',
    '/family/baking/cakes',
    `/family/recipes/${recipe.slug}`,
    `/family/baking/cakes/recipes/${recipe.slug}/ohne-zucker`,
  ]) {
    for (let reload: number = 0; reload < 2; reload += 1) {
      const response: Response = await fetch(`${origin}${path}`);
      const html: string = await response.text();
      assert.equal(response.status, 200);
      assert.match(html, /Family recipes/);
      if (path === '/family/baking/cakes') {
        assert.match(html, /class="head-bar__search"/);
        assert.match(html, /Search this category|Diese Kategorie durchsuchen/);
      }
      if (path.includes('/recipes/')) {
        assert.match(html, /application\/ld\+json/);
        assert.match(html, /recipe-steps/);
        assert.ok(html.includes(recipe.title));
      }
    }
  }
});

test('a cookbook search from a category renders results outside that category', async (): Promise<void> => {
  requests.length = 0;
  const query: URLSearchParams = new URLSearchParams({
    recipeFilter: cookbookSearchTerm,
    diet: 'VEGAN',
  });
  const response: Response = await fetch(`${origin}/family/baking/cakes?${query}`, {
    headers: { cookie: 'shadowcook_locale=de' },
  });
  const html: string = await response.text();
  assert.equal(response.status, 200);
  const header: string =
    html.match(/<header class="head-bar head-bar--with-search">[\s\S]*?<\/header>/)?.[0] ?? '';
  assert.match(
    header,
    /<form class="head-bar__search" role="search" action="\/family\/baking\/cakes"/,
  );
  assert.match(
    header,
    /<select aria-label="Suchbereich"[^>]*><option value="all">Alle Kochbücher<\/option><option value="current" selected="">Family recipes/,
  );
  assert.match(header, /aria-label="Rezepte suchen"/);
  assert.match(
    header,
    /href="\/family\/baking\/cakes\?diet=VEGAN" aria-label="Suche zurücksetzen"/,
  );
  assert.match(html, /Suchergebnisse/);
  assert.doesNotMatch(html, /Diese Kategorie durchsuchen/);
  assert.match(html, /href="\/family\/recipes\/uncategorized"/);
  assert.doesNotMatch(html, /class="recipe-card__button" href="\/family\/baking\/cakes\/recipes/);

  const searchRequest: URL | undefined = requests
    .map((path: string): URL => new URL(path, 'http://example.test'))
    .find((url: URL): boolean => url.searchParams.has('recipeFilter'));
  assert.equal(searchRequest?.pathname, '/cookbook');
  assert.equal(searchRequest.searchParams.get('tenantSlug'), 'family');
  assert.equal(searchRequest.searchParams.get('recipeFilter'), cookbookSearchTerm);
  assert.equal(searchRequest.searchParams.get('diet'), 'VEGAN');
});

test('global recipe search uses only the all-cookbooks scope and links to the originating cookbooks', async (): Promise<void> => {
  requests.length = 0;
  const query: URLSearchParams = new URLSearchParams({
    recipeFilter: cookbookSearchTerm,
    diet: 'VEGAN',
    page: '2',
  });
  const response: Response = await fetch(`${origin}/explore/recipes?${query}`, {
    headers: { cookie: 'shadowcook_locale=de' },
  });
  const html: string = await response.text();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.match(html, /<form class="head-bar__search" role="search" action="\/explore\/recipes"/);
  assert.match(
    html,
    /<select aria-label="Suchbereich"><option value="all" selected="">Alle Kochbücher<\/option><\/select>/,
  );
  assert.ok(html.includes(`href="/family/recipes/${recipe.slug}"`));
  assert.match(html, /href="\/friends\/recipes\/uncategorized"/);
  assert.match(html, /Friends recipes/);
  assert.match(html, /rel="next"[^>]+page=3/);
  assert.ok(requests.includes(`/cookbook/recipe-search?${query}`));
});

test('system pages retain their routes without tenant lookups', async (): Promise<void> => {
  for (const path of [
    '/login',
    '/register',
    '/settings',
    '/admin',
    '/privacy-statement',
    '/imprint',
  ]) {
    requests.length = 0;
    const response: Response = await fetch(`${origin}${path}`, { redirect: 'manual' });
    assert.ok([200, 302].includes(response.status), path);
    assert.equal(
      requests.some((request: string): boolean => request.startsWith('/cookbook?')),
      false,
      path,
    );
  }
});

test('missing cookbooks and category paths return a useful server-rendered 404', async (): Promise<void> => {
  for (const path of [
    '/missing-cookbook',
    '/family/missing-category',
    '/family/baking/cakes/recipes/missing',
  ]) {
    const response: Response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 404, path);
    const html: string = await response.text();
    assertPageChrome(html);
    assert.match(html, /href="\/"/);
  }
});

async function listen(server: Server): Promise<string> {
  return new Promise<string>((resolve: (value: string) => void): void => {
    server.listen(0, '127.0.0.1', (): void => {
      const address: AddressInfo = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}
async function close(server: Server): Promise<void> {
  if (server === undefined) return;
  await new Promise<void>((resolve: () => void): void => {
    server.close((): void => resolve());
    server.closeAllConnections();
  });
}

test('temporary cookbook failures retain their status and never claim the resource is missing', async (): Promise<void> => {
  const response: Response = await fetch(`${origin}/unavailable`);
  const html: string = await response.text();
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assertPageChrome(html);
  assert.match(html, /Something burned in the kitchen/);
  assert.doesNotMatch(html, /Database details|<h1>Not on the menu/);
});
test('unknown reserved routes return 404 without becoming cookbook lookups', async (): Promise<void> => {
  requests.length = 0;
  const response: Response = await fetch(`${origin}/auth/not-a-page`);
  assert.equal(response.status, 404);
  assert.equal(
    requests.some((path: string): boolean => path.startsWith('/cookbook?')),
    false,
  );
});

test('recipe reads preserve authorization, missing-resource and server statuses', async (): Promise<void> => {
  try {
    for (const status of [401, 403, 404, 429, 500, 503]) {
      recipeStatus = status;
      const response: Response = await fetch(`${origin}/family/recipes/${recipe.slug}`);
      const html: string = await response.text();
      assert.equal(response.status, status);
      assertPageChrome(html);
      if (status !== 404) assert.match(html, /recipe-read-support/);
      if (status >= 500) assert.doesNotMatch(html, /<h1>Not on the menu/);
      if (status === 401) assert.match(html, /href="\/login\?next=/);
      if (status === 403) assert.match(html, /<h1>Access denied/);
    }
  } finally {
    recipeStatus = 200;
  }
});

function assertPageChrome(html: string): void {
  assert.match(html, /<header class="head-bar head-bar--with-search">/);
  assert.match(html, /class="head-bar__logo"/);
  assert.match(html, /href="\/explore"/);
  assert.match(html, /<footer class="build-footer">/);
  assert.match(html, /href="\/privacy-statement"/);
  assert.match(html, /href="\/imprint"/);
}

test('error pages retain the localized header, account menu and build footer', async (): Promise<void> => {
  for (const locale of ['en', 'de']) {
    const response: Response = await fetch(`${origin}/missing-cookbook`, {
      headers: { cookie: `shadowcook_locale=${locale}; session=test` },
    });
    const html: string = await response.text();
    assert.equal(response.status, 404);
    assertPageChrome(html);
    assert.match(html, /<strong>Member<\/strong>/);
    assert.ok(html.includes(`lang="${locale}"`));
  }
});

test('unavailable, malformed and hanging sessions do not prevent error page navigation', async (): Promise<void> => {
  try {
    for (const behavior of ['unavailable', 'malformed', 'hanging'] as const) {
      sessionBehavior = behavior;
      const response: Response = await fetch(`${origin}/unavailable`, {
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(response.status, 503);
      const html: string = await response.text();
      assertPageChrome(html);
      assert.match(html, /Something burned in the kitchen/);
      assert.doesNotMatch(html, /Invalid session response/);
    }
  } finally {
    sessionBehavior = 'normal';
  }
});

test('recipe SSR keeps WAIT in both UI and valid JSON-LD, and omits unrelated overview data', async (): Promise<void> => {
  const response: Response = await fetch(`${origin}/family/recipes/${recipe.slug}`);
  const html: string = await response.text();
  const match: RegExpMatchArray | null = html.match(
    /<script id="recipe-json-ld" type="application\/ld\+json">(.*?)<\/script>/s,
  );
  assert.ok(match);
  const data: RecipeJsonLd = JSON.parse(match[1]!);
  assert.equal(data.image, undefined);
  assert.equal(data.name, recipe.title);
  assert.match(data.recipeInstructions[1]!.text, /30-40 Minuten/);
  assert.doesNotMatch(data.recipeInstructions[0]!.text, /30-40/);
  assert.match(html, /recipe-ingredient-note[^>]*>.*?30-40 Minuten/);
  assert.doesNotMatch(html, /Unrelated recipe|Synthetic overview/);
  assert.match(html, /&quot;slug&quot;:\[0,&quot;cakes&quot;\]/);
});

test('variant deep links render their own recipe, canonical URL and absolute cover image', async (): Promise<void> => {
  const path: string = `/family/recipes/${recipe.slug}`;
  const response: Response = await fetch(
    `${origin}/family/baking/cakes/recipes/${recipe.slug}/ohne-zucker?tracking=example`,
  );
  const html: string = await response.text();
  const match: RegExpMatchArray | null = html.match(
    /<script id="recipe-json-ld" type="application\/ld\+json">(.*?)<\/script>/s,
  );
  assert.equal(response.status, 200);
  assert.ok(match);
  const data: RecipeJsonLd = JSON.parse(match[1]!);
  const canonical: URL = new URL(data.url);
  assert.equal(canonical.pathname, `${path}/ohne-zucker`);
  assert.equal(canonical.search, '');
  assert.equal(data['@type'], 'Recipe');
  assert.equal(data['@id'], canonical.href);
  assert.equal(data.name, `${recipe.title} (Ohne Zucker)`);
  assert.equal(data.image, `${canonical.origin}${alternateRecipe.image_url}`);
  assert.deepEqual(data.recipeIngredient, ['125.5 g Haferflocken gesiebt']);
  assert.deepEqual(data.recipeInstructions, [
    { '@type': 'HowToStep', position: 1, text: 'Haferflocken einrühren.' },
  ]);
  assert.ok(html.includes(`rel="canonical" href="${canonical}"`));
  assert.match(html, /class="recipe-detail__variant"[^>]*>[^<]*<select>/);
  assert.match(html, /<option value="original">Original<\/option>/);
  assert.match(html, /<option value="ohne-zucker" selected="">Ohne Zucker<\/option>/);
  assert.doesNotMatch(html, /<details[^>]*class="recipe-page__variants"/);
});

test('recipe response measurements with 101 synthetic recipes', async (): Promise<void> => {
  const response: Response = await fetch(`${origin}/family/recipes/${recipe.slug}`, {
    headers: { 'accept-encoding': 'gzip' },
  });
  const html: string = await response.text();
  console.info(
    JSON.stringify({
      audit: 'recipe-html',
      bytes: Buffer.byteLength(html),
      httpEncoding: response.headers.get('content-encoding'),
      gzipEstimateBytes: gzipSync(html).byteLength,
    }),
  );
});

test('alternating users and anonymous requests never reuse personalized recipe HTML', async (): Promise<void> => {
  for (const member of ['member', 'other', '', 'other', 'member', '']) {
    const response: Response = await fetch(`${origin}/family/recipes/${recipe.slug}`, {
      headers: member === '' ? {} : { cookie: `shadowcook_session=${member}` },
    });
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const html: string = await response.text();
    if (member === 'member') {
      assert.match(html, /member@example.test/);
      assert.doesNotMatch(html, /other@example.test/);
    } else if (member === 'other') {
      assert.match(html, /other@example.test/);
      assert.doesNotMatch(html, /member@example.test/);
    } else assert.doesNotMatch(html, /member@example.test|other@example.test|Other Member/);
  }
});

test('a newly available published revision is reflected on the next SSR read', async (): Promise<void> => {
  const original: string = recipe.steps[0]!.instruction;
  try {
    await fetch(`${origin}/family/recipes/${recipe.slug}`);
    recipe.steps[0]!.instruction = 'Freshly published synthetic instruction.';
    for (const cookie of ['', 'shadowcook_session=member', 'shadowcook_session=other']) {
      const response: Response = await fetch(`${origin}/family/recipes/${recipe.slug}`, {
        headers: { cookie },
      });
      const html: string = await response.text();
      assert.match(html, /Freshly published synthetic instruction/);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
    }
  } finally {
    recipe.steps[0]!.instruction = original;
  }
});

test(
  'browser hydrates the detail without loading the full cookbook overview',
  {
    skip: process.env.SHADOWCOOK_TEST_CHROME === undefined,
  },
  async (): Promise<void> => {
    const profile: string = await mkdtemp(join(tmpdir(), 'shadowcook-audit-chrome-'));
    const execute: (
      file: string,
      args: readonly string[],
      options: { timeout: number; maxBuffer: number },
    ) => Promise<{ stdout: string; stderr: string }> = promisify(execFile);
    requests.length = 0;
    try {
      const result: { stdout: string; stderr: string } = await execute(
        process.env.SHADOWCOOK_TEST_CHROME!,
        [
          '--headless',
          '--no-sandbox',
          '--disable-gpu',
          '--disable-dev-shm-usage',
          `--user-data-dir=${profile}`,
          '--dump-dom',
          '--virtual-time-budget=5000',
          `${origin}/family/baking/cakes/recipes/${recipe.slug}`,
        ],
        { timeout: 20000, maxBuffer: 2000000 },
      );
      const islands: string[] = result.stdout.match(/<astro-island[^>]*>/g) ?? [];
      assert.ok(islands.length >= 2);
      islands.forEach((island: string): void => assert.doesNotMatch(island, / ssr(?: |>|=)/));
      assert.match(result.stdout, /30-40 Minuten/);
      assert.match(result.stdout, /href="\/family\/baking\/cakes"/);
      assert.equal(
        requests.filter((path: string): boolean => path.startsWith('/cookbook?')).length,
        1,
      );
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  },
);

test('special notes cannot terminate the structured-data script', async (): Promise<void> => {
  const original: string | null = recipe.steps[1]!.ingredients[1]!.note;
  const note: string = '</script><script>syntheticUntrustedText()</script>';
  try {
    recipe.steps[1]!.ingredients[1]!.note = note;
    const response: Response = await fetch(`${origin}/family/recipes/${recipe.slug}`);
    const html: string = await response.text();
    const match: RegExpMatchArray | null = html.match(
      /<script id="recipe-json-ld" type="application\/ld\+json">(.*?)<\/script>/s,
    );
    assert.ok(match);
    const data: { recipeInstructions: Array<{ text: string }> } = JSON.parse(match[1]!);
    assert.ok(data.recipeInstructions[1]!.text.includes(note));
    assert.doesNotMatch(html, /<script>syntheticUntrustedText/);
  } finally {
    recipe.steps[1]!.ingredients[1]!.note = original;
  }
});
