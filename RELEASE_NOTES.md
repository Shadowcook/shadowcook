# Shadowcook v2 Release Notes

## v2.3.0 – 2026-12-17

### Recipe search

- Search from the header across the current cookbook or all cookbooks. The category view also has a live filter for recipes in that category. Search works with the diet filter, and cross-cookbook results show each recipe's cookbook and link directly to the recipe. Results respect recipe visibility and access permissions.
- Authors can add up to 20 alternate names per recipe. Searches match those names as well as the main title. Alternate names are also included in revision history, AI recipe reads, and cookbook exports.

### Recipe editor, reading, and PDF export

- The editor keeps actions such as saving and publishing in a toolbar that stays visible while scrolling. If the cookbook has no categories, the editor explains how to add one and lets authors save the recipe as a draft in the meantime.
- Reorder preparation steps and move ingredients within or between steps using drag handles. The handles also open a destination picker for keyboard or tap input.
- Recipe descriptions and preparation instructions support Markdown, with formatting controls in the editor. Insert links to other recipes with `@` search. The editor displays references by recipe title when available. PDF exports preserve Markdown formatting, including lists and tables, and include clickable links.
- Signed-in readers can add private Sticky Notes to a published recipe's description and individual steps. Notes support Markdown and eight colors. Description notes persist across revisions and variants. All notes are excluded from recipe exports.

### Recipe JSON import

- The import wizard can create a recipe, replace the draft content of an existing recipe, or add one selected variant. Search for the destination recipe by title or URL slug. Updates and variant additions preserve the recipe URL and leave the published revision available until the draft is published.
- Variant imports can reuse matching steps or reference existing steps by stable key while adding new or changed steps. The recipe authoring skill and JSON schema document step references, and AI recipe reads expose the keys.

[Full comparison with v2.2.0](https://github.com/Shadowcook/shadowcook/compare/v2.2.0...v2.3.0)

## v2.2.0 – 2026-12-12

### Recipes and shopping lists

- The recipe editor accepts exact quantities, ranges, and free text in a single field. Both commas and periods work as decimal separators. Recipe views and PDFs format quantities using the UI locale.
- Shopping lists add the lower and upper bounds of quantity ranges and display free-text quantities. Recipe imports and cookbook exports carry the new quantity formats. The database migration and API schemas support both ranges and free text.
- Publishing saves pending changes to the title, summary, categories, and preparation steps. If saving fails, publication stops. The editor provides more specific feedback for invalid fields.
- Structured recipe data (JSON-LD) and canonical URLs follow the selected variant when users switch variants or navigate through browser history. The markup includes the absolute URL of the cover image when one is available.

### Registration and cookbook management

- The registration form shows localized field feedback and summarizes outstanding requirements. It preserves entered values when a submission fails.
- Cookbook URL previews distinguish addresses that are already in use from blocked addresses.

### Deployment

- The deployment archive includes a standalone tool for cloning production data into a test database. It includes a configuration template and uses temporary Docker containers to run the PostgreSQL clients and password helper. Operators can supply the shared test password through configuration for unattended runs.

[Full comparison with v2.1.0](https://github.com/Shadowcook/shadowcook/compare/v2.1.0...v2.2.0)

## v2.1.0 – 2026-11-16

### Accounts and cookbooks

- Registration has localized confirmation and welcome pages. Email verification can sign users in automatically in the browser where they registered. The verification email can greet recipients by first name.
- Cookbook owners can change the name and URL slug in account settings. The URL preview checks availability as they type. Cookbook managers can remove members other than the owner after confirming the action, while preserving their accounts and contributions.
- Signing out revokes the current browser session. The client retries once after a network error, timeout, or server error.
- The header keeps the sign-in and registration buttons visible on narrow screens. Random recipe selection works again for guests, and the landing page license link was corrected.

### Recipe pages

- Server-rendered recipe pages include canonical URLs and revised structured data with preparation notes. The initial page data focuses on the current recipe, reducing the amount sent to the browser. Dynamic recipe pages use a no-store cache policy so subsequent requests can read the latest published revision.

### Administration and moderation

- Administrators can require a cookbook owner to change both the name and URL slug. The cookbook stays hidden until the owner completes the change or the requirement is lifted. Administrators can lift deactivation and a mandatory rename independently.
- Administrators can inspect cookbooks, recipes, revisions, media, members, and reports in directly linkable views with search for collections. The system records purpose-bound access and administrative actions. Operators can configure audit retention.
- Administrators can restrict cookbooks and block individual recipes. The system attempts to notify owners by email when an administrator applies or lifts a restriction or permanently deletes content. Email templates are configurable, and internal reasons stay private.
- Reports show the current state of the reported content and link investigations to related actions. Administrators can record decisions, review the history, and send public notices with separate private notes.
- Cookbook ownership transfers and permanent deletions require confirmation. Before permanent deletion, administrators review the affected content. Account and role changes protect the last usable administrator, and an account's cookbook ownership must be resolved before deletion. Administrative email corrections require the recipient to confirm the new address through a link and revoke existing access when the address changes.

### Operations and error handling

- Localized error pages, offline notices, and request IDs make errors easier to identify and diagnose. The deployment archive includes a static outage page and an Apache example. Standalone English and German reverse-proxy error pages are available in the repository.
- On startup, the API validates recorded migration identifiers and checksums before applying pending migrations. Two migrations add the cookbook identity reset and administrative audit and moderation support.
- The `pnpm clone:db` command creates test copies of production data from a development checkout. It replaces profile and login data, sets a shared test password, disables copied email delivery, and replaces the target's `public` schema in a transaction. It also supports older source schemas.

[Full comparison with v2.0.0](https://github.com/Shadowcook/shadowcook/compare/717903416a73ad8d20b62c1488337dd27a49579b...v2.1.0)

## v2.0.0 – 2026-10-30

Initial release. [Release commit](https://github.com/Shadowcook/shadowcook/commit/717903416a73ad8d20b62c1488337dd27a49579b)
