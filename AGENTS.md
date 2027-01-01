# AGENTS.md

Repository-specific guidance for coding agents working on Editable.

`README.md` is the user-facing manual and source of truth for setup, customization, and usage patterns. `INTEGRATION.md` covers running Editable inside larger systems: backends, hosting several sites, custom sign-in, and pages of your own. Consult only the relevant sections when working on those areas; keep agent-specific guidance here.

`README.md` is also served as the manual at `editable.website/manual`, for people building sites. Editable itself configures no Markdown pages. Never link to `.md` files from the README, and leave out what `INTEGRATION.md` covers, such as backends, custom sign-in, and hosting several sites; a test converts it and fails on links it cannot render.

## Principles

Editable is minimalistic by design: less, but better.

- **Correctness first, optimization later.** Build on solid foundations: deterministic behavior, explicit data, and no guessing. Add optimizations as a separate, optional layer, and only once the foundation is right.
- **Keep the code small.** Every line is maintained forever. Client-side code matters most, because it is loaded for every page. A performance optimization that adds noticeable code for a small gain is not justified.
- **Remove code where it is justified.** Eliminate redundancy, dead code, and needless abstraction when the result is clearly simpler and still correct. Do not shrink code at the expense of clarity or correctness.
- **Avoid growth at all costs.** Prefer extending an existing mechanism over adding a new one. Before adding code, check whether the problem can be solved with less, and say so when a change grows the codebase noticeably.
- **Write idiomatic code.** Sites are built by adapting Editable, and its patterns get copied and repeated. Use the most idiomatic Svelte, SvelteKit, and Svedit patterns, so that what gets copied is worth copying.

## Important constraints

- Files using Svelte runes (`$state`, `$derived`, `$effect`, etc.) must use the `.svelte.js` or `.svelte.ts` extension.
- Use sentence case for documentation headings and comments. Names keep their capitals everywhere, including mid-heading: Editable, Svedit, and titles of works such as The Editable Manual. Generic references stay lowercase, even when they point at a named thing: "see the manual", "buy a license".
- Read the site's origin, base path, and languages through `site` from `#app/server_site.js` on the server and `#app/client_site.js` in the browser, never from `ORIGIN` or `LANGUAGES` directly: a host serving several sites sets them per request. Documents reach the browser with internal links already under the base, so components render `node.href` as is. Links the browser makes up itself, such as asset URLs and navigation targets, go through `resolve_href(href, site)` from `#app/document_links.js`; absolute URLs use `absolute_page_url(path, site)`. Stored links never include the base.
- Use `backend` and the asset helpers from `#app/services.js` only inside functions: they go to the current request's site backend. Every backend implements the asynchronous `Backend` interface in `src/lib/server/backend.ts`; the built-in SQLite backend lives in `src/lib/server/backends/`. Each backend function is atomic, so writes that belong together go into one call, such as `save_documents`; there are no transactions. Await every backend call. In app code, SQL exists only in the SQLite backend (`src/lib/server/backends/sqlite_backend.ts`), in the Durable Object's backend and dump next to it, in migrations, and in the database snapshot (`src/lib/server/db_snapshot.ts`); the `scripts/` work on the SQLite file directly. Migrations live in a folder per backend, such as `src/app/migrations/sqlite`, and each backend runs its folder as one chain, in id order and as one transaction. A migration changes documents with the content helpers and everything else with the backend's storage, spread next to them, such as `db`; create one with `pnpm migration:create <name>`. Editable computes what it stores: the asset references a document uses are rebuilt into the `asset_refs` collection on every write, and link references into `document_refs`.

## Code style

- Use tabs for indentation throughout the project, including code snippets in documentation and design system examples. Preserve spaces only where the file format requires them.
- Use `snake_case` for project-defined JavaScript and TypeScript identifiers. Keep web platform and Svelte APIs in their native `camelCase` form.
- Prefer Tailwind classes and minimize custom CSS. For CSS custom properties, use Tailwind's arbitrary-value utilities, such as `text-(--editing)` and `border-(--editing)`, where applicable.
- Stick with Tailwind's default theme values when one matches: use `leading-tight` rather than `leading-[1.25]`. Reach for an arbitrary value only when no default fits.

- Prefix project-defined CSS classes with `ew-`, including component, state, and other custom utility classes such as `ew-bg-checkerboard`. Design-system utilities that extend Tailwind's scales are named like Tailwind utilities, without the prefix: typography such as `display-2` and `body-lg`, and block spacing such as `pt-block-compact`. Standard Tailwind classes and classes required by third-party libraries retain their original names.

## Commits

- The person who makes a commit is its author. Do not sign commits or pull requests with an agent name: no `Co-Authored-By` trailers, "Generated with" lines, or other agent attribution in commit messages or pull request descriptions.
- Never push to `main` directly; changes go through pull requests. Create branches with `git switch --no-track -c <branch> origin/main` and push them with `git push -u origin <branch>`, so `main` never receives changes by accident.

## UI verification

- The user manually verifies UI changes. Do not use a browser, screenshots, or computer-use tools to verify the UI unless the user explicitly asks.
- Use appropriate code checks, such as formatting, linting, and Svelte diagnostics, without starting a browser-based verification workflow.

## Design system

- Inline formatting styles (emphasis, strong, strikethrough, link, code, and highlight) are mutually exclusive. Never nest them or apply multiple styles to the same text.

- Consult the [design system source](src/routes/design-system/+page.svelte) before styling UI. With the development server running, the user can open [the design system in a browser](http://localhost:5173/design-system) to inspect typography, spacing, buttons, and editor pills, and inspect the source for their recipes. Shared tokens and typography utilities live in `src/app.css`. Follow the UI verification rules above for agent browser use.
- Keep the design system focused on reusable primitives, such as typography, spacing, colors, controls, and cards. Higher-level compositions and behavior belong in application code and components: for example, document the reusable Card primitive in the design system, while galleries and carousels compose it in application components.
- Keep reference examples as explicit HTML, SVG, and Tailwind classes. Repetition is intentional; application components own behavior and may adapt the recipes when their interaction requires it.
- Update existing primitive examples when component changes affect those primitives. Do not automatically add examples for every new component or layout. If unsure whether a new example belongs in the design system, ask the user before adding it.

## Architecture

Svedit is a Svelte 5 rich content editor built around a graph-based document model.

- `Session` owns document state, transactions, and history; `Transaction` performs atomic changes.
- Documents are graphs of nodes with properties and references.
- Within a document, nodes (including image, video, mark, and annotation nodes) have exactly one owning `node` field, `node_array` entry, mark range, or annotation range. Do not reference the same node from multiple fields, array entries, or ranges; copy it with a fresh id instead. Image/video edits and same-type file replacement preserve the owned node's id; changing type or pasting a copied node creates a new id.
- Navigation, footer, and the site banner are shared as separate documents referenced by pages; their child nodes still follow the single-owner rule. Multiple image/video nodes may use the same asset `src`.
- Each text mark or annotation range owns its attachment node. Splitting or duplicating a range must create an independent attachment node for the additional occurrence, so editing a link in one place cannot change another.
- Selection supports text, node, and property selections and maps between the model and the DOM.
- `Svedit.svelte` manages the editor and selection; `NodeArrayProperty.svelte` renders node sequences; `TextProperty.svelte` renders editable text with marks and annotations.

## Viewing, editing, and static builds

One build serves visitors, editors, and the published site. `App.svelte` shows visitors the page with `Viewer.svelte`, and loads `Editor.svelte` only for whoever is signed in, starts a new page, or asks to log in, and for pages of a route's own (`PageShell`), so signing in there keeps their state. Every visitor downloads what the viewer imports, so never import `document_config.ts` or the editor's modules from node components; the components of each node type are in `node_components.ts`.

`scripts/publish-site.js` requests every page from the built server as a visitor and writes the files that changed. Its requests carry `platform.static_origin`, which no request from outside can: such a request is rendered for the published site, with that origin. It runs in two places, so it uses only what both have, and no dev dependencies. On a server, `scripts/render-static.js` writes to a folder (`pnpm build:static`, which builds first) or, with `--s3`, to the public bucket; the Publish button runs it in a process of its own (`src/app/server_publisher.ts`), which never knows the bucket for backups. On Cloudflare, `server_publisher.cloudflare.ts` replaces that file, and the Durable Object writes to the R2 bucket bound as `PUBLISHED`, in one alarm per step, since each alarm has limits of its own. Cloudflare may restart the object at any time, so a publish that was cut off starts again by itself, up to ten times. Rendered files wait on disk or in the object's storage, never in memory, which a large site would fill. What it writes and deletes is decided in `scripts/publish-plan.js`, from a list kept in the bucket; the list names every file before it is touched, and what was written after every step, so the next publish repairs an interrupted one and continues where it stopped. The finished list carries an id of the content, build, and languages it was made from. `plan_rendering` in `src/app/server_publish.ts` renders only edited pages when that id matches the last publish and nothing but the content of pages changed since; in every other case it renders all of them, so when in doubt, return all. After changing any of this, run `pnpm test:publish`, which builds the site and publishes a new one to a bucket in memory, and `pnpm test:cloudflare`, which does the same with media in Cloudflare's runtime; `pnpm test` covers only the plan.

- Node components support viewing and editing at once. Branch on `svedit.editable`.
- `Viewer.svelte` provides only the part of the app context that viewing needs, and its session has no commands. Use anything else only while editing.

## Cloudflare Workers

`pnpm build:cloudflare` builds the same server for Cloudflare in `build-cloudflare`, with `scripts/cloudflare-adapter.js`. One Durable Object runs the whole site (`scripts/cloudflare-worker.js`), and `vite.config.ts` only swaps `server_backend.ts` and `server_publisher.ts` for their `.cloudflare.ts` versions. Its backend shares `sqlite_records` and the SQLite migrations, so migrations use nothing of `db` but `exec` and `prepare`, and queries bind at most 100 parameters. There is no file system, and no process to spawn. A restarted object may find its modules still loaded, so never keep its storage in a module. Only `/assets/` goes through Cloudflare's cache, which ignores cookies: keep it off for `default` in `wrangler.jsonc`. `pnpm data:push` and `data:pull` reach it through `/_data` (`durable_object_transfer.ts`), which exists only while `DATA_TOKEN` is set; `scripts/data.sh` treats it as one more driver.

## Scrollable editor layouts

- Give wrappers that scroll editable node arrays `relative` positioning, as in `Nav.svelte`. Svedit's absolutely positioned node gaps and markers need a containing block that moves with the scrolling content. Keep the `Node` elements themselves static.
- Put horizontal gutters inside the scroll container so the first and last node gaps have space outside the content. Match `scroll-padding` to those gutters so snapped cards retain their alignment.
- Put carousel gutters on a track wrapper around `NodeArrayProperty`, not on the node array itself. Padding after the final node can trigger Svedit's trailing-gap fill/clamp calculations and place the marker over earlier cards.
- Do not add `tabindex` to scroll wrappers in editing mode: taking focus from Svedit's canvas prevents it from processing text selections. A focusable scroll region is appropriate in viewing mode.

## Schema changes

When adding a property to a node type, update both:

1. `document_schema` in `src/app/document_schema.ts`
2. `inserters` in `src/app/document_config.ts`

## Default site

New sites are seeded from the EDF files in `src/app/default_site`: `banner.edf`, `nav.edf`, and `footer.edf`, plus one page per file named by its slug, with `index.edf` the home page. The demo site is edited in the browser and written back with `pnpm content export-default` (see "Demo content" in the README), so keep the files in the export's format: only root ids, no values equal to their defaults, and no uploaded media. `src/app/default_site.test.ts` fails when a schema change breaks the files or the export no longer reproduces them; update the files in the same change.

## Svelte documentation tools

For Svelte or SvelteKit questions, use the Svelte MCP documentation tools:

1. Call `list-sections` first.
2. Use its `use_cases` information to identify all relevant sections.
3. Retrieve those sections with `get-documentation`.
4. When writing Svelte code, run `svelte-autofixer` and address all reported issues or suggestions before delivery.
