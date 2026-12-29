# Integrating Editable

The [manual](README.md) covers building and running an Editable site. This guide is for running Editable as part of something larger: keeping a site somewhere other than its SQLite database, adding pages of your own, bringing your own sign-in, or serving several sites from one Node process. All of it is experimental, and its interfaces may change between releases.

## Backends

Store a site wherever you want: in SQLite, or in a system of your own, kept in your fork without conflicts when you merge Editable's releases.

Editable reaches its data in three layers:

- **The API** is what Editable does: save a document, load a page, upload an asset, sign in. It lives in `src/app`, such as `server_documents.ts` and `server_translations.ts`, and validates content, works out what each document links to and which assets it uses, and rewrites links when a page moves. It is the same for every site and reaches the current one's backend as `backend` from `#app/services.js`.
- **The backend** stores what the API hands it. It implements the `Backend` interface in `src/lib/server/backend.ts`: one function for each thing the API reads or writes, each write atomic.
- **The storage** is whatever a backend is built on, such as a SQLite handle or a folder. Each backend defines its own, exposes it as `backend.storage`, and hands it, or a transaction over it, to its migrations.

Saving a page, for example, ends in one call that the backend carries out all at once:

```ts
const versions = await backend.save_documents({
	expect: {
		documents: { [page_id]: page_version, [nav_id]: nav_version },
		translations: [{ document_id: page_id, language: 'de', version: de_version }]
	},
	documents: [{ document_id: page_id, type: 'page', data, created_at, updated_at }],
	document_refs: [{ document_id: page_id, target_ids }],
	asset_refs: [{ document_id: page_id, asset_ids }],
	translations: { delete: [{ document_id: page_id, language: 'de' }] }
});
```

Editable comes with one backend, `sqlite_backend`: records in `data/db.sqlite3` and asset files in `data/assets`, which deployments, backups, Litestream, and the `pnpm data:*` commands work with. The deployment's own backend comes from `create_backend` in `src/app/create_backend.ts`; a host serving several sites passes one per site (see [Hosting several sites](#hosting-several-sites)).

The Cloudflare build (`pnpm build:cloudflare`) swaps `src/app/server_backend.ts`, so the default `create_backend` returns `durable_object_backend` there: the same records and migrations in a Durable Object's SQLite database, with asset files as rows next to them. A backend of your own from `create_backend` is used as it is.

### The backend interface

`src/lib/server/backend.ts` defines the interface and its record types. All functions are asynchronous:

| Records                   | Functions                                                                                                                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Documents                 | `get_document`, `list_documents`, `list_versions`, `save_documents` (documents and everything that changes with them), `delete_page`                                                                     |
| Page URLs                 | `resolve_slug`, `get_active_slug`, `list_slugs`                                                                                                                                                          |
| References                | `list_document_refs`, `list_asset_refs`                                                                                                                                                                  |
| Translations and settings | `list_translations`, `save_translations`, `get_setting`, `list_settings`                                                                                                                                 |
| Sign-in and MCP (private) | `get` and `save` for sessions, the login throttle, and OAuth grants and tokens; `delete_session`, `list_oauth_grants`, `take_oauth_token`, `extend_oauth_grant`, `revoke_oauth_grants`, `delete_expired` |
| Assets                    | `write_asset`, `read_asset`, `asset_size`, `delete_asset`, `touch_asset`, `list_assets`                                                                                                                  |
| Migrations                | `applied_migrations`, `migrate`                                                                                                                                                                          |
| Lifecycle                 | `close`                                                                                                                                                                                                  |

A backend keeps these promises:

- **Each write is atomic** and none interleave: with SQLite or Postgres, one transaction per call. A backend over stores that cannot commit together comes as close as they allow; see [Writing to two stores](#writing-to-two-stores).
- **Versions catch concurrent edits.** Each write gives a document or translation a new `version`, such as a random token or a Git blob hash. A save checks its `expect` versions first, of documents and of the translations it changes, `null` meaning the record must not exist, and otherwise throws a `ConflictError` and writes nothing; the editor then asks to reload. `save_documents` returns the new version of each document it wrote, so the editor continues from exactly what it saved.
- **Private records stay private, and per site.** Sessions, the login throttle, and OAuth records let people in; see [Keep each site's private records apart](#keep-each-sites-private-records-apart).
- **Expired entries go without a scan:** `delete_expired(now)` removes them in one step, such as one `DELETE … WHERE expires_at <= $1` per table.
- **Assets are opaque.** Which ones are unused, and when they may go, is the API's decision.
- **A migration run is one step.** `migrate(work)` runs an upgrade completely or not at all. While `work` runs, the backend's other functions take part in it: their reads see what the run has written so far, and their writes commit or roll back with it. Editable relies on both at the end of a run, when it reads the documents the run changed and saves them again with new versions and references.
- **Migrations meet every past layout.** A site that is behind runs old migrations before newer ones change how documents are stored, so the `read_documents` and `write_documents` a backend hands a run work with every way it has stored documents.
- **The migration record exists from the start.** `applied_migrations` is called on fresh storage, and a first migration cannot record itself where nothing exists yet, so the backend sets up the record itself, as the SQLite backend creates its `_migrations` table when it opens.

The SQLite backend is synchronous inside, so each call runs to its end before the next.

### Keep a backend in your fork

Merging an Editable release never touches a backend of your own:

- **It lives in files of your own,** such as `src/app/backends/git_backend.ts`, with its migrations in a folder named after it, `src/app/migrations/git`. Editable ships nothing in `src/app/backends`.
- **One file wires it up:** return it from `create_backend` in `src/app/create_backend.ts`, which Editable keeps to that one function.
- **Interface changes arrive as type errors,** which `pnpm check` names, not as merge conflicts.
- **Editable's backend tests run against it,** including those that later releases add:

```ts
import { test_backend } from '#lib/server/backends/backend_tests.js';
import { apply_migrations } from '#app/migrations.js';
import { git_backend } from './git_backend.js';

test_backend('git', async () => {
	const backend = git_backend(await test_storage());
	await apply_migrations(backend);
	return backend;
});
```

- **Its migrations are its own.** Your backend runs only the migrations in its folder, and Editable's, in `src/app/migrations/sqlite`, never run on it. Create one with `pnpm migration:create <name> --backend git`.
- **Its chain starts with today's shape.** Its first migration creates its storage as Editable needs it now, dated when you write it, so none of SQLite's earlier migrations apply. A new site runs it and then gets the default site; a site copied in from SQLite arrives in today's shape already. From then on, you port each release's migrations.

### Merge an Editable release

The contract between Editable and your backend is the `Backend` interface and its tests. Editable's migrations are in SQLite's folder and never run on your backend, so you port the ones your backend needs. After merging a release:

1. **Run `pnpm check`.** A changed interface shows up as type errors in your backend. Implement what they name.
2. **Run your backend tests.** New promises arrive as new tests in `test_backend`, such as a version check on a save. Make them pass.
3. **Port the release's migrations.** For each new SQLite migration, create one of yours dated right after it, so your chain keeps Editable's order: `pnpm migration:create site-banner --backend git --after 20261009T120000000Z_editable_site_banner`. Content changes copy over as they are, because the helpers are the same on every backend. For a change to SQLite's records, such as a new column for document versions, write what your storage needs; where it already has it, such as a Git blob hash for a version, leave that part out. When your version of a migration builds on one of your own migrations, date it now instead. Nothing checks that you ported everything: a content change you miss leaves your sites in the old shape.
4. **Try the upgrade on a copy of a real site.** `test_backend` starts every test with an empty backend, so only real data shows whether step 3 works.

### Write your own backend

As an example, a backend that keeps a site's records by who may see them:

- **Content in Git.** Documents, translations, slugs, and settings are committed to a Git repository, versioned and reviewable on any Git host, and as public as the repository: a site's content is what it publishes anyway.
- **Private records in Postgres.** Sessions, the login throttle, and OAuth grants and tokens let people in, so they never go into the repository. The references Editable computes stay there too.
- **Uploads in a bucket,** any S3-compatible one.

The same shape fits any public document store next to a private database. A sketch, with the small helpers left out:

```ts
import type { Backend } from '#lib/server/backend.js';

export type GitStorage = { git: GitRepository; sql: Sql; bucket: Bucket };

export function git_backend(storage: GitStorage): Backend {
	return {
		name: 'git',
		storage,
		// Content: one file per record, such as documents/<id>.edf; its version is the blob hash.
		// Reads go through the step open in this call, if any, so they see its writes.
		get_document: (document_id) => read_document(current(storage), document_id),
		save_documents: (save) =>
			atomically(storage, async (tx) => {
				await assert_versions(tx, save.expect);
				const versions: Record<string, string> = {};
				for (const record of save.documents ?? [])
					versions[record.document_id] = tx.files.put(
						`documents/${record.document_id}.edf`,
						to_edf(record)
					);
				// …references in Postgres, translations, slugs, and settings
				return versions;
			}),
		// Private, never in the repository: one Postgres table each
		get_session: async (session_id) =>
			(await current(storage).sql`SELECT * FROM sessions WHERE session_id = ${session_id}`)[0] ??
			null,
		// Assets: objects in the bucket
		write_asset: (asset_id, data, variant) => put_object(storage, asset_id, variant, data),
		// Migrations: a record that exists from the start, and one run as one step
		applied_migrations: async () => {
			await storage.sql`CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY)`;
			return (await storage.sql`SELECT id FROM _migrations ORDER BY id`).map((row) => row.id);
		},
		migrate: (work) =>
			atomically(storage, (tx) =>
				work({
					storage: tx,
					read_documents: () => read_documents(tx),
					write_documents: (records) => write_documents(tx, records),
					record_migration: (id) => tx.sql`INSERT INTO _migrations (id) VALUES (${id})`
				})
			)
		// …
	};
}
```

How a backend meets the interface is its own business: a real one would cache reads from the Git host, or keep a working copy and write changes back after each save. A host serving many sites creates one per site, with its owner's credentials.

#### Writing to two stores

No transaction spans Postgres and a Git repository, and a pushed commit can only be reverted. `atomically` comes close to all or nothing by making Postgres the anchor and committing to the repository last: the SQL runs in one Postgres transaction, file changes are collected, they become one commit that moves the branch only if it still points where it did when the work began, and Postgres commits after that.

```ts
import { AsyncLocalStorage } from 'node:async_hooks';

const open_step = new AsyncLocalStorage<GitTransaction>();

/** The step open in this call, such as a migration run, or else the storage. */
const current = (storage: GitStorage) => open_step.getStore() ?? storage;

async function atomically<T>(storage: GitStorage, work: (tx: GitTransaction) => Promise<T>) {
	// A call made during a step, such as Editable's saves in a migration run, joins it.
	const open = open_step.getStore();
	if (open) return work(open);
	const parent = await storage.git.head();
	// sql.begin commits when the callback resolves and rolls back when it throws.
	return storage.sql.begin(async (sql) => {
		const files = collected_files(storage.git, parent);
		const tx = { ...storage, sql, files };
		const result = await open_step.run(tx, () => work(tx));
		if (files.changes.length)
			await storage.git
				.commit({ parent, changes: files.changes, message: 'Save from Editable' })
				.catch((error) => {
					throw is_not_fast_forward(error) ? new ConflictError('The repository changed.') : error;
				});
		return result;
	});
}
```

| Fails at                                    | Afterwards                                                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| The work, or the commit                     | Postgres rolls back and the branch did not move: nothing changed                                                                      |
| The Postgres commit, after the branch moved | The repository has the commit, Postgres does not; a migration run happens again on the next start, a save with the editor's next save |

Idempotent changes make the last row harmless, such as writing a file with its final content or `ADD COLUMN IF NOT EXISTS`. A migration run is one step of `atomically` too, so one migration can change both stores at once:

```ts
export default {
	async up({ sql, files }: MigrationContext<GitTransaction>) {
		await sql`ALTER TABLE document_refs ADD COLUMN IF NOT EXISTS path TEXT`;
		for (const path of await files.list('pages/'))
			files.move(path, path.replace(/^pages\//, 'documents/'));
	}
} satisfies Migration;
```

Because it changes where documents live, the backend's `read_documents` looks in both folders: on a site that is behind, the migrations before this one still find documents in `pages/`.

The `pnpm data:*` commands, backups, and Litestream work on `sqlite_backend`'s data folder; a backend of your own brings its own backups.

## Pages of your own

Add pages that are not content, such as a shop's checkout or a list of orders, inside the site's banner, nav, and footer.

Such a page is an ordinary SvelteKit route that renders its content in `PageShell`, from `src/app/components/PageShell.svelte`. Its load returns only the route's own data:

```ts
// src/routes/orders/+page.server.ts
import { require_user } from '#app/server_auth.js';
import type { PageServerLoad } from './$types';

// Your own data, read however your app keeps it.
export const load: PageServerLoad = async (event) => ({
	orders: await orders_of(require_user(event))
});
```

```svelte
<!-- src/routes/orders/+page.svelte -->
<script lang="ts">
	import PageShell from '#app/components/PageShell.svelte';
	import Orders from '#app/components/Orders.svelte';

	let { data } = $props();
</script>

<PageShell title="Your orders" description="Everything you ordered, and where it is.">
	<Orders orders={data.orders} />
</PageShell>
```

- **`PageShell` is a page whose body is yours.** It renders everything a content page has around its body: the banner, the sticky nav, the footer, the toolbar for people signed in, and the login drawer. Its children take the body's place, inside `<main>`.
- **The shell comes with every request.** The root layout builds it from the site's shared banner, nav, and footer, already in the visitor's language, so the route loads nothing for it. The error page and the design system are built this way too.
- **`title` and `description`** become the page's `<title>` and its description in search results and link previews.
- **`require_user(event)`** from `src/app/server_auth.ts` returns the signed-in user, and sends anyone else to `/login`, which returns to the page afterwards. A page anyone may see leaves it out and reads `locals.user`.
- **⌘ E leaves the page alone;** there is nothing for the editor to edit.
- **Forms work.** The page's content sits inside the editor's canvas, which leaves the typing of inputs, textareas, and selects there to them.
- **Inside your content,** `get_app_context()` from `src/app/app_context.ts` gives App's state, such as `app.auth_dialog_open = true` to open the login drawer, and `page.data` holds `user` and `is_editor`. Style it with the [design system](README.md#styling)'s recipes.
- **It needs the server.** Publishing as a static site does not support such pages.
- **Reserve its path:** add the route's first path segment, such as `orders`, to `RESERVED_ROUTE_SLUGS` in `src/app/config.ts`, or a page could take its URL. `pnpm test` fails until you do, also for a route inside a route group.

A route group gives many such pages the shell at once: a `src/routes/(app)/+layout.svelte` that renders `PageShell` around its children, with each page's title from its load, keeps the pages themselves to their content.

## Sign-in

Let people sign in with an account they already have, such as GitHub or your company's single sign-on, instead of the admin password.

On every request Editable asks the site's `auth` who is signed in and whether they may edit, and puts the answers on `event.locals.user` and `event.locals.is_editor`. Everything that changes the website checks `require_editor(locals)`, including asset uploads and the consent page for MCP clients: it answers 401 to someone signed out and 403 to someone who may not edit. Editable's own auth, `password_auth` in `src/app/server_auth.ts`, checks `ADMIN_PASSWORD`, keeps sliding sessions in the site's backend, and throttles failed attempts.

People sign in with ⌘ E on any page, or at `/login`, which shows the same dialog and then returns to `redirect_to`, a path on the site, such as `/login?redirect_to=/about`.

### The auth interface

An auth is three functions and an optional fourth, typed as `Auth` in `src/app/server_auth.ts`:

| Function                     | Does                                                                                                                                                                                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_user(event)`            | Returns the signed-in user, or `null`. It runs on every request, so read a cookie rather than call a provider.                                                                                                                                                                                  |
| `log_in(event, credentials)` | Receives what the login dialog sends to the `log_in` command in `src/app/api.remote.ts`. It starts a session and returns `{ ok: true }`, returns `{ ok: true, redirect }` to continue at a provider, or returns `{ ok: false, code, message }`. `event.url` is the page the login started from. |
| `log_out(event)`             | Ends the session. When an editor logs out, Editable also ends every MCP connection.                                                                                                                                                                                                             |
| `is_editor(user)`            | Optional: whether a signed-in user may edit the website, for an app whose users are not all editors. Without it, everyone signed in may edit.                                                                                                                                                   |

The user is an object of your own shape: the admin password signs in `{ username: 'admin', name: 'Admin' }`, and a GitHub sign-in might use `{ login, name }`. It reaches the browser as page data, so keep tokens and other secrets out of it.

Deciding who may edit is part of your auth. A site whose only accounts are editors returns a user just for them. An app with other accounts as well returns every signed-in user from `get_user` and tells editors apart with `is_editor`; see [An app whose accounts are not all editors](#an-app-whose-accounts-are-not-all-editors).

### Plug it in

The deployment's own site gets its auth from `create_auth` in `src/app/create_auth.ts`, which returns `password_auth` until you return your own:

```ts
import type { Auth } from './server_auth.js';
import { github_auth } from './github_auth.js';

export function create_auth(): Auth {
	return github_auth;
}
```

Editable keeps that file to this one function, so changing it never conflicts with a release. A host serving several sites sets an auth per site instead (see [Hosting several sites](#hosting-several-sites)).

### Example: sign in with GitHub

A sketch, with the small helpers left out: `sign` and `verify` protect the session cookie with a secret, and `github_user` exchanges the authorization code for the GitHub account. Register an OAuth app on GitHub with the callback URL `https://your-site.example.com/auth/callback`, and set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`, and `EDITORS`, the GitHub accounts allowed to edit, in the environment. Declare them in `variables` in `src/env.ts`: `$app/env/private` exports only declared variables.

```ts
// src/app/github_auth.ts
import { GITHUB_CLIENT_ID } from '$app/env/private';
import type { Auth } from '#app/server_auth.js';
import { site } from '#app/server_site.js';
import { absolute_page_url } from '#app/seo.js';
import { clear_session_cookie, session_cookie_name, set_session_cookie } from '#lib/server/auth.js';

// ew_github_session, named after the site's base like Editable's own, so sites sharing an origin stay apart.
export const github_cookie = () => session_cookie_name('github', site.base);

export const github_auth: Auth = {
	get_user: ({ cookies }) => verify(cookies.get(github_cookie())),

	log_in: ({ cookies, url }) => {
		const state = crypto.randomUUID();
		set_session_cookie(
			cookies,
			'ew_github_state',
			JSON.stringify({ state, return_to: url.pathname }),
			10 * 60
		);
		const authorize = new URL('https://github.com/login/oauth/authorize');
		authorize.searchParams.set('client_id', GITHUB_CLIENT_ID);
		authorize.searchParams.set('redirect_uri', absolute_page_url('/auth/callback', site));
		authorize.searchParams.set('state', state);
		return { ok: true, redirect: authorize.href };
	},

	log_out: ({ cookies }) => clear_session_cookie(cookies, github_cookie())
};
```

GitHub sends the browser back to a route of your own, which checks the state, allows only the listed accounts, and starts the session:

```ts
// src/routes/auth/callback/+server.ts
import { error, redirect } from '@sveltejs/kit';
import { EDITORS } from '$app/env/private';
import { clear_session_cookie, set_session_cookie } from '#lib/server/auth.js';
import { github_cookie } from '#app/github_auth.js';

export const GET = async ({ url, cookies }) => {
	const saved = JSON.parse(cookies.get('ew_github_state') ?? 'null');
	if (!saved || url.searchParams.get('state') !== saved.state)
		error(400, 'The sign-in expired. Try again.');
	clear_session_cookie(cookies, 'ew_github_state');

	const { login, name } = await github_user(url.searchParams.get('code') ?? '');
	if (!EDITORS.split(',').includes(login)) error(403, 'This account may not edit the site.');

	// Cookies from set_session_cookie are only sent to the server, and only over HTTPS in production.
	set_session_cookie(cookies, github_cookie(), sign({ login, name }));
	// A path on this site only: browsers read //example.com and /\example.com as another site.
	redirect(303, /^\/(?![/\\])/.test(saved.return_to) ? saved.return_to : '/');
};
```

Add `auth` to `RESERVED_ROUTE_SLUGS` in `src/app/config.ts`, so no page can take the callback's path; `oauth` is already Editable's, for MCP clients.

Editable's login dialog asks for the password and ignores a redirect. Set your own component as `auth_dialog` in `system_components` in `src/app/document_config.ts`; it opens in the same drawer and receives `onedit_for_fun`, for editing without saving, and `onlogin_success`, to call after signing in on the page (see `AuthDialogProps` in `src/app/components/AuthDialog.svelte`):

```svelte
<!-- src/app/components/GitHubSignIn.svelte -->
<script lang="ts">
	async function sign_in() {
		const { log_in } = await import('#app/api.remote.js');
		const result = await log_in({});
		if (result.ok && result.redirect) location.href = result.redirect;
	}
</script>

<button type="button" onclick={sign_in}>Sign in with GitHub</button>
```

```ts
system_components: {
	overlays: Overlays,
	auth_dialog: GitHubSignIn
},
```

Style the button with the design system's primary button recipe. A dialog that asks for something first, such as a username for a company's sign-on, sends it in the object passed to the `log_in` command, and the auth's `log_in` receives it as `credentials`.

### An app whose accounts are not all editors

Editable can be the website of an app with accounts of its own, such as a shop where customers log in to see their orders and a few staff also edit the website. The app owns its accounts; Editable only learns who is signed in and whether they may edit.

- **Accounts and sessions are the app's.** Its tables live in the site's database through a migration of its own (`pnpm migration:create <name>`), prefixed so they cannot collide with Editable's, such as `app_accounts`. Backups and restores then cover them. Its code reaches the database through the backend's storage, `(await get_backend()).storage`, which ties the app to the SQLite backend. It stores passwords salted and hashed, such as with `scrypt` from `node:crypto`, and compares them in constant time.
- **The auth returns every signed-in account** from `get_user`, and `is_editor` decides who may edit. The app's own pages use `locals.user` freely; Editable's checks only ever look at `locals.is_editor`.
- **Its login dialog only logs people in.** ⌘ E and the gesture at the bottom of a phone screen do nothing for someone signed in who may not edit, so they never learn the site is editable; the dialog shows to visitors who are signed out, and at `/login`. Keep its wording about logging in, not editing, if your users should not hear of it either.
- **Its pages call `require_user(event)`,** which returns the signed-in account and sends anyone else to `/login` and back. Its own API endpoints, where a redirect would be wrong, check `locals.user` and answer 401. A page of its own that signs people in, such as a sign-up, sends them on with `redirect_target(url)` from `#lib/server/auth.js`, the check `/login` uses.
- **The toolbar shows to everyone signed in.** Its menu holds Logout, labeled Page actions for editors and Account for everyone else. Two slots in `system_components` add the app's own: `toolbar_items` renders buttons next to Editable's, receiving the toolbar's `button_class`, and `menu_items` renders entries at the top of the menu, receiving `item_class` and `close` (see `ToolbarItemsProps` and `MenuItemsProps` in `src/app/components/Toolbar.svelte`).
- **Its pages sit inside the site's banner, nav, and footer** with `PageShell` (see [Pages of your own](#pages-of-your-own)).
- **`pnpm data:push` replaces the live database,** with the accounts and what they reported. Once people use the app, edit the live site instead of pushing.

### Before you ship it

- **Only editors may edit.** Anyone `is_editor` allows, or anyone `get_user` returns when there is no `is_editor`, may change every page, the shared navigation, and the assets.
- **Sessions are yours.** Editable's `sessions` records belong to the admin password; your auth keeps its own sessions, in a signed cookie as above or in a store of your own.
- **Cookies are scoped to the site's base,** as Editable's own are, when several sites share an origin.
- **Throttle the passwords you check.** Editable's login throttle takes a key: `get_login_lockout_seconds`, `register_failed_login`, and `reset_login_throttle` from `#lib/server/auth.js` count failures per account under keys of your own, such as `app:<username>`, apart from the admin password's. Keys are kept until reset, so throttle unknown usernames under one shared key. A provider such as GitHub does it for you.
- **MCP clients follow your sign-in.** Their consent page shows your login dialog and asks whoever is signed in, and an editor signing out ends their connections.
- **MCP connections belong to no account.** Only editors approve them, but a connection lasts until it goes unused for 30 days or an editor disconnects all apps, even if the editor who approved it loses their rights in between. An app that withdraws someone's editing rights calls `revoke_all_grants()` from `src/app/server_oauth.ts` to end every connection at once.

## Hosting several sites

A deployment normally serves one site, configured by `ORIGIN` and `LANGUAGES`. A hosting service that serves several sites from one process can set the site per request instead: in its own `handle` hook, running before Editable's, it sets `event.locals.site`:

```ts
event.locals.site = {
	origin: 'https://host.example',
	base: '/alice',
	languages: [],
	main_language: 'en',
	backend,
	auth
};
```

- `origin` is the public origin, used for canonical URLs, the sitemap, and the canonical host redirect.
- `base` is the path the site is served under, or `''` at the root. Stored links never include it: `/about` stays `/about` in the database, reaches the browser as `/alice/about` the way language prefixes do, and is stored without it again, so a site can move to another path or its own domain without changing content. Components render `node.href` as is; asset URLs and the editor's own navigation go through `resolve_href(href, site)`.
- `languages` lists the site's languages for translations, the main language first, or none.
- `main_language` is the language the site is written in, which its pages declare, such as `de`.
- `backend` is where the site's records and asset files go (see [Backends](#backends)), such as a data folder's from `backend_for(dir)` in `src/app/server_backend.ts`. Run `migrate` from `src/app/migrations.ts` on it first, which also seeds a new site. Editable caches nothing between requests; opening, caching, and closing backends is up to the host. Asset cleanup deletes files no record refers to, so a host sharing asset files between sites gives each a `delete_asset` that keeps them.
- `auth` decides who is signed in and how, in place of the admin password (see [Sign-in](#sign-in)).

Requests for `/alice/...` must reach Editable's routes, either through a proxy that strips the base or through a `reroute` hook that maps `/alice/about` to `/about`. When no site is set, Editable uses its own from the environment and opens its backend from `create_backend` on first use, so single-site deployments need no changes. Backups and the `pnpm data:*` commands work on `DATA_DIR` and are not used for host-provided backends.

Commands sent by the editor carry the page's path, so `event.url` is the page URL and the host can read the site from it. Queries do not, so for them a path-based host can only find the site through the `Referer` header; a host that gives each site its own hostname has no such gap. Routes the host adds, such as a registration page, need adding to `RESERVED_ROUTE_SLUGS` in `src/app/config.ts`, or a page of the root site could take their path.

Each site is its own MCP server and OAuth authorization server at its origin and base, with its approvals in its own backend. For a site under a path, the discovery documents are expected at the host root with the site's path inserted, as in `/.well-known/oauth-authorization-server/alice` and `/.well-known/oauth-protected-resource/alice/mcp`, so the host's `reroute` maps those to Editable's discovery routes as well.

### Keep each site's private records apart

Each site's backend must only see its own records, above all the private ones: Editable finds a session by its cookie and an MCP token by its hash, so a table two sites share would let one site's session or token into the other, and failed sign-ins on one would lock out the other. A data folder per site, through `backend_for(dir)`, keeps them apart by construction. A host that keeps every site's private records in one shared database creates each site's backend with the site's id, and that backend puts a `site_id` column into every private table's key and every query, `delete_expired` included.
