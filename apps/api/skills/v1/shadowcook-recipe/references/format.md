# Portable recipe format v1

The normative structural contract is [recipe.schema.json](../recipe.schema.json),
using JSON Schema Draft-07. This guide defines additional semantic constraints.
The document contains one recipe, ingredient and unit catalogues, and optional
references to other recipes. It does not contain accounts, credentials, publication
state, local database IDs, revision history or media binaries.

## Document-local references

Every ingredient, unit, step, entry, variant and recipe reference has a `key`.
Keys start with a lowercase ASCII letter, followed by lowercase letters, digits or
hyphens, up to 80 characters. Keys are unique within their entity collection;
entry keys are unique across every step of the recipe. They are independent of
existing Shadowcook UUIDs. Different entity collections may reuse the same key.

- `ingredients`: objects with `key`, authored `name`, optional `aliases` and `source`.
- `units`: objects with `key`, `name`, `symbol`, optional `conversion` and `source`.
- `recipe`: title, optional summary, category paths, metadata, diet and provenance,
  ordered steps and explicit variants.
- `recipeReferences`: optional objects with `key`, authored `title`, public HTTP(S)
  `url` and optional `source`.
- `$schema`: optional absolute URL of the schema resource, as supplied by the sharing
  manifest. It is metadata, not an instruction to fetch arbitrary external schemas.

Source catalogue names and authored text are retained. Category paths are suggestions,
for example `[["Main courses", "Soups"], ["Quick meals"]]`; their segments run from
root to leaf. They do not assert local category membership. An empty or omitted list
leaves category selection to an import review. Publication requires a category.

## Step entries

Each step has `key`, non-blank `instruction` and an `entries` array, which may be empty.
Keep instruction line breaks. Array order is the canonical step and entry order.
The optional `recipe.summary` and each step's `instruction` accept Markdown as
strings. Use JSON escapes for line breaks, with `\n\n` between paragraphs.
For example, `"instruction": "Fold gently.\n\n**Tip:** Keep the mixture cold."`
renders as two paragraphs. The reader supports emphasis, lists, links, headings,
and paired `<u>`, `<sub>`, and `<sup>` tags without attributes. It displays other
raw HTML and image alt text as text.

| `kind`       | Required fields besides `key` and `kind` | Optional fields                                                               |
| ------------ | ---------------------------------------- | ----------------------------------------------------------------------------- |
| `ingredient` | `ingredientKey`                          | `alias`, `amount`, `amountMax`, `amountText`, `unitKey`, `isOptional`, `note` |
| `text`       | `text`                                   | `amount`, `amountMax`, `amountText`, `unitKey`, `isOptional`, `note`          |
| `special`    | `specialKind`                            | `note`                                                                        |

`ingredientKey` must resolve to the document's ingredient catalogue. An `alias`
must occur in that ingredient's `aliases`; it retains the selected authored name.
`unitKey` must resolve to the unit catalogue. Omit unknown optional entry fields;
they do not accept `null`. Missing `isOptional` means false.

Use catalogue entries for real ingredients so shopping-list aggregation and
matching retain ingredient identity. Use `text` for prepared components or other
free-text entries. Use [special entries](icons.md) for action/information pictograms.
Special entries cannot contain an ingredient, text, amount, unit or optional flag.

Entries render in the left-hand technical column. Keep all entry text and notes
strictly technical and compact: ingredient or component names, quantities, units,
short preparation states ("finely chopped"), temperatures ("180 °C"), durations
("20 min", ">= 12 Stunden") and other concise parameters ("low heat"). Full sentences,
preparation prose, explanations, tips and warnings belong in the step's `instruction`.
Do not move prose into `text` entries or `NO_ICON`, `INFO` or `IMPORTANT` notes.
Special entries may contain only their icon with no note. Keep warnings complete
in the instruction; a dedicated warning step may have an empty `entries` array or
an `IMPORTANT` marker without a note. Include such a step in every affected variant.

### Step granularity: active work and passive phases

Separate active handling from a distinct passive phase that follows it. Examples
include resting a salted ingredient, chilling a dough, marinating meat, letting
bread proof and allowing a cooked preparation to cool. A passive phase deserves
its own step when it has a meaningful duration, environmental condition or
readiness requirement, even when the original recipe describes everything in a
single sentence.

- Put preparation ingredients in the step where they are introduced.
- In the later passive step, reference the prepared component using a `text` entry;
  do not introduce or count its original ingredients again.
- Put the time, temperature and other adjustable conditions in `WAIT`, `COOL` or
  another suitable technical entry. The instruction says what should rest, where,
  how it is covered or otherwise handled, and why when useful.
- Preserve genuinely related operations as one step; do not mechanically create a
  step for every cut, stir or transfer. A cooking process that needs monitoring or
  handling can remain a single coherent cooking phase. Separate waiting when its
  own duration or environment makes it an independent stage.
- On splitting a step, update **every variant's** `includedStepKeys` to include
  the new phase where appropriate, in global step order.

For example, separate "Hähnchen schneiden und salzen" from "Hähnchen gekühlt
ruhen lassen". The second step references `Gesalzenes Hähnchen` as `text` and has
`WAIT: 30 min` and `COOL: 4 °C`; it does not list the original Hähnchen and Salz
as newly consumed ingredients.

### Single source of truth for technical parameters

The left-hand entries are authoritative for every technical parameter represented
there. Never repeat the same parameter or its numeric value in the step's prose
`instruction`, in another instruction that refers to the same operation, or as a
second conflicting note. This applies to ingredient quantities and units,
durations, temperatures, dimensions, equipment settings and similar editable
values. Matching values are still duplication: they can diverge after an edit.

The left column specifies **what and how much**, along with settings and timing.
The prose explains **what to do and how**, describes sensory endpoints and the
reason for techniques, and states complete warnings. Refer to a value without
restating it ("bei der angegebenen Temperatur", "bis zum angegebenen Zeitpunkt")
only if that reference is helpful; natural, concise instructions are preferable.
Do not remove sensory cues or essential safety instructions merely to avoid a
number. If an essential technical parameter cannot be expressed meaningfully in
an entry, state it once in prose and do not add a duplicate entry.

**Correct:**

```json
{
  "key": "chill-chicken",
  "instruction": "Das gesalzene Hähnchen abdecken und im Kühlschrank ruhen lassen, damit das Salz einziehen kann.",
  "entries": [
    { "key": "chicken-prepared", "kind": "text", "text": "Gesalzenes Hähnchen" },
    { "key": "chicken-chill", "kind": "special", "specialKind": "COOL", "note": "4 °C" },
    { "key": "chicken-wait", "kind": "special", "specialKind": "WAIT", "note": "30 min" }
  ]
}
```

**Incorrect:** the same entries paired with the instruction "Das gesalzene
Hähnchen 30 Minuten bei 4 °C im Kühlschrank ruhen lassen." That duplicates both
technical values in the prose.

Likewise, `COOL` with note `">= 12 Stunden"` pairs with "Abgedeckt im
Kühlschrank durchziehen lassen.", **not** "Mindestens 12 Stunden gekühlt
durchziehen lassen." A sensible sensory goal ("bis die Oberfläche goldbraun ist")
does not duplicate a technical setting such as a burner level or cooking time.

Numeric amounts are non-negative decimal strings such as `"2"` and `"0.5"`, with
at most 12 integer digits and 12 fractional digits. Use a decimal point and omit
grouping separators, fraction syntax, unit suffixes and exponents. Avoid trailing
fractional zeroes. A range uses `"amount": "1.5", "amountMax": "2"` for its
inclusive bounds. The upper bound must be at least the lower bound. Keep the
chosen unit in `unitKey`. A qualitative amount such as `"amountText": "nach Geschmack"`
uses only the text field. An unknown quantity omits all three fields.
The quantity fields and `unitKey` are authoritative. An entry's `note` must not
contradict, repeat or weaken its structured quantity. Do not add a second amount
or range in the same unit, or use "approximately" / "ca." to make a supplied exact
amount approximate. For `amount: "12"`, `unitKey: "g"` and cocoa, the note
"ungesüßt" is valid; "ungesüßt, ca. 10–15 g" is not. Likewise, for `120 g`
ladyfingers, use "passend zugeschnitten", not "ca., passend zugeschnitten".
Compatible preparation details and clearly labelled approximate equivalents in
another unit, such as "ca. 4 Stück, Größe L" beside a fixed weight of egg yolk,
may supplement the structured quantity; the structured weight remains authoritative.
Avoid redundant equivalents when they are not needed: each additional value can
become outdated when editing the recipe.

## Units and matching

Unit names and symbols identify the authored unit; they do not prove equivalence.
If its definition is known, `conversion` includes all of `dimension`, `baseFactor`
and `baseOffset`. Factors and offsets are exact decimal strings with the same precision
limits as amounts; factors are positive and offsets may be negative.

| Dimension     | Base unit       |
| ------------- | --------------- |
| `MASS`        | gram            |
| `VOLUME`      | millilitre      |
| `COUNT`       | individual item |
| `TEMPERATURE` | degree Celsius  |

`baseAmount = amount × baseFactor + baseOffset`. Non-temperature offsets must be zero.
For example, a known US cup has volume factor `"236.5882365"` and offset `"0"`.
An unspecified cup or pinch has no conversion until its definition is established.
Do not infer mass from volume; ingredient-specific conversions are outside v1.
The importer will resolve each ingredient/unit key to a local entity and
offers existing matches or creation of a new entity. Known unit definitions must match
exactly; an unknown definition requires explicit selection. Unused catalogue declarations
do not create entries. This skill makes no catalogue writes.

## Variants

Every recipe has at least one variant. Each has `key`, authored `name`, URL `slug`,
`isDefault`, `isVisible` and non-empty `includedStepKeys`. Slugs are unique per recipe.
Exactly one variant is default; it is visible. Every included step key resolves to
one recipe step. Each list follows the recipe's global step order, with no duplicate
keys. There is no implicit inclusion, exclusion or inherited base variant.
Every step belongs to at least one variant. Shared steps are stored once.

### Existing steps in a variant import

Declare a referenced step in the same `recipe.steps` array as authored steps.
Give it a document-local `key` and list that key in
`recipe.variants[].includedStepKeys`.

```json
{
  "key": "prepare-base",
  "targetStep": {
    "recipePublicId": "e3bd70b2-9948-4c4f-ab37-b43b45643f95",
    "stepKey": "a24214ed-6ad2-4927-b387-eab834d5a1aa"
  }
}
```

Use the target recipe's public ID and the stable `step_key` found in the AI
reader's recipe, draft or revision response. The step row's `public_id` identifies that
particular revision row. Leave `instruction` and `entries` absent on a
reference. Shadowcook reads them from the current target draft, or from the
published revision when creating a draft. Referenced steps need no catalogue
mappings. Use each referenced step key once in the document and share that
declaration across variant lists when needed.

Documents with `targetStep` references require **Add a variant to an existing
recipe** and must point to a single target recipe. Keep the referenced steps in
their target order. The import rejects a missing step key, including a step that
was removed from the current draft. Author a full step object whenever the
new variant needs different instructions or entries.

## Recipe references

In an instruction, `{recipe:sauce}` refers to the document's `recipeReferences`
entry with key `sauce`. Every such token must resolve. Its URL is a known accessible
recipe deep link without access tokens; do not invent an ID or embed a private share
credential. Source Shadowcook UUID tokens must be converted to document-local references
when their target is known. If a private target has no safe link, describe the component
in plain text rather than leaking credentials or creating an unresolved reference.
These portable tokens require resolution during import; they are not existing
local recipe IDs and must not be posted directly to the current editor API.

## Metadata and provenance

Metadata fields match Shadowcook recipe content: `difficulty` (`EASY`, `MEDIUM`,
`DEMANDING`), integer `totalMinutes` and `activeMinutes`, total recipe `kcal`, positive
`servings`, and free-text `utensils`. Unknown fields are omitted or null. Active minutes
cannot exceed total minutes when both are supplied. Do not include calculated
`kcalPerServing` or system-maintained creation/publication timestamps.
Diet is `VEGAN`, `VEGETARIAN`, `OMNI`, or null/omitted for unclassified content.
Classify only when supported by the recipe's ingredients. Vegan and vegetarian labels
are rendered with leaf and egg icons; omnivorous and unclassified recipes have no diet icon.

An entity's optional `source` identifies its known source with `instanceUrl`,
`tenantPublicId` and `publicId`. UUIDs are source public IDs, never local database IDs.
Only an instance-owned unit may use a null `tenantPublicId`. `instanceUrl` is the
source instance's public HTTP(S) base URL without credentials, query or fragment.
Omit the entire source when it is unknown.

Optional `recipe.provenance` contains its recipe `source` and, when known,
`revisionPublicId` and `lineagePublicId`. Preserve known lineage when adapting/forking.
New recipes omit provenance. Document-local keys never become trusted global identity.
Origins in uploaded/generated documents are unverified claims; federation authentication
and access rights are separate. Federation mappings are scoped by receiving
cookbook and source instance/tenant/entity identity and reused across recipes.

## Semantic validation checklist

After schema validation, check:

1. Unique ingredient, unit, step, variant, recipe-reference and global entry keys;
   unique variant slugs.
2. All ingredient/unit/variant-step/recipe-token references resolve inside this document;
   selected ingredient aliases belong to the referenced ingredient.
3. Exactly one default variant, visible; included steps follow global step order;
   all steps occur in at least one variant.
4. Active duration does not exceed total duration when both are known.
5. Source URLs and recipe-reference URLs contain no credentials, query or fragment.
   No generated document contains AI-context access tokens or private sharing secrets.
6. Entry text and notes contain only compact technical data. Instructions contain
   all prose and complete warnings, including any dedicated warning steps.
7. Notes agree with structured quantities and do not repeat or weaken them with
   competing amounts, ranges or approximation qualifiers. Ranges have two ordered
   decimal bounds. Qualitative quantities use `amountText`.
8. Distinct passive phases have their own steps; steps that refer to prepared
   components use `text` entries without re-counting original ingredients.
9. Technical values represented in entries are not duplicated in any related prose
   instructions. Read the prose as if a technical value had been edited: it must
   still be correct without further changes.

The bundled validator checks structural rules and the mechanically verifiable
semantic constraints. It cannot authenticate provenance, establish whether an amount
is correct, detect natural-language contradictions between notes and structured
quantities, prove that an arbitrary text field contains no private information,
or automatically enforce step granularity and single-source-of-truth editorial rules.
These require a manual authoring review.

## Upload and draft import

Users can select a JSON file or paste JSON at `/{tenantSlug}/manage/recipes/import`.
The wizard shows a recipe overview, import action and editable details, then
catalogue assignment tables. Empty variant names use the UI locale's default
variant label. Each used ingredient and unit needs an explicit local selection.
The wizard can preselect unambiguous exact matches. Units with unknown source
definitions require a manual selection. New catalogue entries require the
corresponding ingredient or unit creation permission.

- **Create a new recipe** requires `recipe:create`. The user chooses a recipe URL
  slug and categories. Importing multiple variants requires `variant:create`.
- **Update an existing recipe** requires `recipe:update`. The user selects an active
  recipe in the same cookbook. The import replaces the draft's title, summary,
  categories, steps and variants. Supply the complete desired content. Variants with
  the same URL slug retain their local identity. The affected variants require the
  corresponding `variant:create`, `variant:update` or `variant:delete` permissions.
- **Add a variant to an existing recipe** requires `recipe:update` and
  `variant:create`. The user selects the target recipe and one source variant.
  Include all steps that variant needs. Shadowcook links the new non-default
  variant to existing steps using explicit `targetStep` references or matching
  instructions and ordered entries after catalogue mapping. New or changed steps are inserted in the selected variant's
  order. The target's existing variants keep their memberships and step order.
  The import rejects conflicting order between shared steps. The new variant's slug
  must be unique within the target recipe.

Updating or adding a variant keeps the target recipe's URL and published revision.
The target search suggests recipes based on the imported title. Search by title
or URL slug to choose another target. The wizard preselects the target for a
document with explicit step references and opens the saved draft after import.

`POST /cookbook/tenants/{tenantSlug}/recipe-imports/preview` accepts a `json`
string. `POST /cookbook/tenants/{tenantSlug}/recipe-imports` commits the
reviewed `json` string and the `ingredients` and `units` mapping arrays.
The import action is part of the HTTP request envelope. Apply the fields for the
selected action:

| Action      | Additional request fields                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| Create      | `slug` and `categoryPublicIds`                                                                                    |
| Update      | `target: { mode: "UPDATE", recipePublicId }` and `categoryPublicIds`                                              |
| Add variant | `target: { mode: "ADD_VARIANT", recipePublicId, variantKey }`, with `variantKey` taken from the portable document |

For variant imports, provide mappings only for ingredients and units used by the
selected variant's steps. These endpoints require ordinary cookbook permissions.
AI-context reader credentials grant read access to the shared context. Recipe
references are retained as authored title-and-URL text. Source identities remain
unverified claims.

The import limit is 1 MiB of UTF-8 recipe JSON, nesting depth 64, 500 ingredient
declarations, 200 unit declarations, 500 steps, 50 variants, 100 recipe references
and 5000 entries. Source identities within each catalogue must be unique.

Searchable assignment boxes keep
the permitted new-entry choice first, then the original ingredient's suggestions
above the currently filtered catalogue entries. Selecting a new entry clears and
disables the alias checkbox.

For an existing ingredient mapping, optional `addAsAlias: true` explicitly adds
that document ingredient's original `name` as an alias of the selected local ingredient.
It requires `ingredient:update` and commits together with the recipe; equivalent
existing aliases are reused. The option applies only to existing ingredient mappings,
not to unit mappings or new-entry creation. The preview exposes
`permissions.canAddIngredientAliases`. An empty catalogue search returns up to 25
existing entries. Authored preparation notes are not ingredient aliases.
