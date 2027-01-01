# The Editable Manual

Editable lets you build and edit a Svelte website without adding a separate CMS. Editors work directly on the page, while the content model, components, layouts, and styling remain in the codebase you own. Use the included defaults and adapt the colors and fonts to deploy a beautiful site within minutes — or customize the entire layout and model your own content types. This manual explains how to build and run a site with Editable.

## Quickstart

From zero to a live-editable site in less than five minutes.

### Prerequisites

You need [Git](https://git-scm.com/downloads), [pnpm](https://pnpm.io/installation), and Node.js 26. Already have them? Skip to **Install**.

Starting from scratch? Install pnpm:

```sh
curl -fsSL https://get.pnpm.io/install.sh | sh -
```

If `pnpm` is not found, open a new terminal first. Then install Node.js 26:

```sh
pnpm runtime set node 26 -g
```

### Install

The `stable` branch is the latest tested release. `main` may contain unfinished changes.

```sh
git clone --branch stable https://github.com/michael/editable.git my-site
cd my-site
pnpm install
cp .env.example .env
```

Set an admin password and your site's language in `.env`:

```sh
ADMIN_PASSWORD='change-me'
LANGUAGES='en'
```

And run the development server:

```sh
pnpm dev
```

Open [http://localhost:5173](http://localhost:5173), press `⌘` or `Ctrl` + `E`, and log in with your `ADMIN_PASSWORD` to edit the site live. You can also log in at [/login](http://localhost:5173/login).

You can also use `Ctrl` + `Shift` + `E` to edit. In read mode, editors can create a new page with `Ctrl` + `Shift` + `N`.

## Make it yours

Your repository, your styles, your components.

### Your site is your repo

Each Editable site lives in its own checkout with its own git repository — one folder, one app, one deployment. You start from Editable as a template, own all the code from day one, and keep Editable connected as `upstream` so you can pull in improvements later (see [Upgrading](#upgrading)).

Make Editable the `upstream` remote, then rename your local release checkout to `main` for your own site:

```sh
git remote rename origin upstream
git branch -m main
```

Then create an empty private repository with your git host of choice and make it `origin` — your content is backed up by the [data scripts](#backup-sync--recovery), this backs up your code:

```sh
git remote add origin <url>
git push -u origin main
```

From here on, `git push` saves your work to your own repo. To bring in Editable updates, fetch and merge the latest release: `git fetch upstream && git merge upstream/stable`. The upstream `stable` branch always points at the latest release; active development happens on `upstream/main`, which your site does not need to follow.

### Styling

With the development server running, open the [design system](http://localhost:5173/design-system) in your browser to explore typography, spacing, buttons, and editor pills. Inspect its source in `src/routes/design-system/+page.svelte` for the corresponding markup and styles.

When customizing your Editable site, ideally update the design system first, then apply those changes to the actual site components. This gives you a concrete visual reference to work from and helps keep the site consistent, whether you build it with an agent or edit the code manually.

Adjust the colors and fonts directly in `src/app.css`. Colors come in color sets: set 1 is the page, and the color button in the editor toolbar switches a section, or a single block, to set 2 or 3. Each set assigns every color token, so everything inside it stays readable:

```css
/* src/app.css */

:root,
.ew-colorset-1 {
	/* Main page background color. */
	--background: oklch(100% 0 0);
	/* Main text and foreground color. */
	--foreground: oklch(40.5% 0 0);
	/* Subtle background for secondary surfaces and hover states. */
	--muted: oklch(97.9% 0 0);
	/* Color for borders, dividers, and other visual lines. */
	--stroke: oklch(88.5% 0 0);
	/* Text color for secondary or de-emphasized content. */
	--muted-foreground: oklch(55% 0.001 106);
	/* Accent for accented actions and highlights: your choice, such as the foreground or a brand color. */
	--accent: oklch(55.8% 0.185 282);
	/* Text color used on the accent color. */
	--accent-foreground: var(--background);

	/* Primary accent for active editing controls, carets, and selections. */
	--editing: oklch(55.8% 0.185 282);
	/* Low-opacity version of the editing accent for passive highlights. */
	--editing-muted: oklch(from var(--editing) l c h / 0.1);
	/* Foreground color for content displayed on the editing accent. */
	--editing-foreground: var(--background);
}

/* Color set 2: color set 1 with background and muted swapped, so muted boxes turn white. */
.ew-colorset-2 {
	--background: oklch(97.9% 0 0);
	--muted: oklch(100% 0 0);
	/* … and the other color tokens, as in color set 1 */
}

:root {
	/* Rounded corners for buttons and navigation items. */
	--button-border-radius: 3rem;
	/* Rounded corners for images. */
	--image-border-radius: 0rem;
}

/* Type scale — adjust any of these utilities to match your style. */
@utility display-1 {
	@apply font-sans text-5xl leading-[1.05] font-semibold tracking-tight text-balance sm:text-6xl;
}
```

You will likely want to customize more than that. For example, edit `src/app/components/Button.svelte` to create your own distinct button style. The files in `src/app` and `src/routes` are meant to be customized for your project. Changes to `src/app.css` may need a manual merge when you pull upstream updates, just like changes to those files.

### Site icon

Browser tabs can be light or dark, so prepare a site icon that works on both. An SVG can bring its own dark version:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
	<style>
		path { fill: #000 }
		@media (prefers-color-scheme: dark) {
			path { fill: #fff }
		}
	</style>
	<path d="M4 4h24v24H4z" />
</svg>
```

A PNG or WebP can't adapt, so give it a solid background or a color that shows on both.

If your page is dark, add `color-scheme: dark` to color set 1 in `src/app.css`. Scrollbars and other browser controls then turn dark too, and the editor previews the icon's dark version.

### Demo content

To reset your local database to the initial default site content (asks for confirmation and backs up your current database first; assets stay in place, and the fresh content appears on the next dev server start):

```sh
pnpm data:reset
```

New sites start with the content in `src/app/default_site`, one EDF file per document: `banner.edf`, `nav.edf`, and `footer.edf` are shared by every page, and each other file is a page named by its URL, with `index.edf` the home page. To make them your own, for example for a starter kit, edit your local site and export it:

```sh
pnpm content export-default
```

The export leaves out ids and values equal to their defaults, so `git diff` shows only what you changed. Uploaded images and videos are not included, so the default content can't use them yet.

## Primitives

Make Svelte components editable by composing a small set of primitives.

The schema defines what the content may contain; the primitives connect that content to the editor; your HTML and CSS decide how it looks.

The Hero from [Create a custom node type](#create-a-custom-node-type) already uses three of them. We'll take it apart, then extend it with composable buttons and editor-controlled media sizing.

Editable uses [Svedit](https://github.com/michael/svedit) as its editing engine. This chapter covers the Svedit primitives used to render content, but Svedit's separate API documentation is the reference for schemas, sessions, transactions, transforms, commands, marks, and annotations. Study that API to move beyond adapting Editable's existing patterns and build new editing behavior of your own.

### Everything starts with a path

Every registered node component receives `path`. It identifies the node being rendered, wherever that node happens to live in the document. Append a property name to address something inside it:

```js
path                           // the hero node
[...path, 'title']             // its title text
[...path, 'description']       // its description text
[...path, 'media']             // its image or video node
```

Pass those paths to primitives and use the same paths to read values when layout depends on content:

```svelte
<script lang="ts">
	import { get_svedit_context } from '#app/svedit_context.js';
	import type { DocumentPath } from 'svedit';
	import type { Nodes } from '#app/document_schema.js';

	const svedit = get_svedit_context();
	let { path }: { path: DocumentPath } = $props();
	let hero: Nodes['hero'] = $derived(svedit.session.get(path));
	let media = $derived(svedit.session.get([...path, 'media']));
</script>
```

The `Nodes['hero']` annotation types the node against the schema, so `hero.` autocompletes its properties and a misspelled property fails `pnpm check`.

`session.get` follows node references for you, so the last expression returns the media node rather than its stored id. Components do not need to know whether they are on a page, inside another block, or nested several arrays deep.

### Node: establish the editing boundary

`Node` wraps the output of a node component. It gives the rendered element its document identity and connects selection, visibility tracking, node-array marks and annotations, and editor positioning:

```svelte
<Node tag="section" class="ew-hero text-(--foreground)" {path}>
	<!-- The Hero's ordinary Svelte layout -->
</Node>
```

`path` is required. `tag` defaults to `div`; `class`, `style`, and other element attributes pass through to the rendered element. `Node` adds no visual layout of its own. If you need `position: relative` or `position: absolute`, put it on an element inside `Node`, because the node element itself stays statically positioned so editor overlays can anchor to it reliably.

Most block components have one outer `Node`. Mark components are the exception: they render inline content or wrap a range supplied by `TextProperty` or `NodeArrayProperty`.

### TextProperty: make text editable

The Hero's fixed text fields use `TextProperty`:

```svelte
<TextProperty tag="h1" class="display-1" path={[...path, 'title']} placeholder="Hero title" />

<TextProperty
	class="pt-4 body-xl text-(--muted-foreground)"
	path={[...path, 'description']}
	placeholder="Say what this page is about"
/>
```

`TextProperty` renders the current content and becomes directly editable when the editor is active. `path` is required. `tag` defaults to `div`; `class`, `style`, and other element attributes pass through, and `placeholder` appears while the field is empty.

The component controls presentation, but the schema controls the content rules. In the Hero schema, `allow_newlines` decides whether `Enter` is allowed and `mark_types` decides which inline formats are available; `annotation_types` can allow data-only ranges such as comments. The same `TextProperty` can therefore be a plain button label, a marked-up paragraph, or a heading without acquiring type-specific editing code.

### MediaProperty: render editable media

`MediaProperty` is Editable's project-level primitive for the `image` and `video` nodes in its schema. It makes the property selectable and renders the correct media component. Like `TextProperty`, it only needs a path:

```svelte
<MediaProperty path={[...path, 'media']} />
```

Media always fills the container, so the Hero layout owns its size and shape. For a fixed crop, give the wrapper an aspect ratio:

```svelte
<div
	class="overflow-hidden"
	style:aspect-ratio="16 / 9"
	style:border-radius="var(--image-border-radius)"
>
	<MediaProperty path={[...path, 'media']} />
</div>
```

For the uploaded media's natural shape, read its dimensions and use a placeholder ratio until something has been pasted:

```svelte
<script>
	let media = $derived(svedit.session.get([...path, 'media']));
</script>

<div
	class="overflow-hidden"
	style:aspect-ratio={media.width && media.height ? `${media.width} / ${media.height}` : '16 / 9'}
>
	<MediaProperty path={[...path, 'media']} />
</div>
```

The only props are the required `path` and an optional `class` on the outer element. Sizing, border radius, and placement remain the caller's responsibility.

### NodeArrayProperty: compose nodes inside nodes

The Hero currently has a fixed title, description, and media slot. Suppose it should also accept any number of calls to action. Add an array of existing `button` nodes to its schema:

```js
actions: {
	type: 'node_array',
	node_types: ['button'],
	default_node_type: 'button'
}
```

Initialize the new property in the Hero inserter:

```js
new_hero: {
	id: 'new_hero',
	type: 'hero',
	layout: 'side-by-side',
	title: { content: '', marks: [], annotations: [] },
	description: { content: '', marks: [], annotations: [] },
	media: 'hero_media',
	actions: { nodes: [], marks: [], annotations: [] }
}
```

Import `NodeArrayProperty` from `svedit` and place the array wherever the layout should show its buttons:

```svelte
<NodeArrayProperty class="flex flex-wrap gap-4" path={[...path, 'actions']} />
```

That one primitive renders each referenced node through `document_config.node_components`. The existing `Button.svelte` component still owns how a button looks; the Hero owns where the group sits. In edit mode the array also gets insertion points, selection, reordering, copy and paste, and an empty-state insertion point. The schema limits what may be inserted and identifies the default type.

`path` is required. `tag` defaults to `div`; `class`, `style`, and other element attributes pass through to the array container. Arrays may also carry marks and annotations, which `NodeArrayProperty` resolves and passes to their registered components.

Use a text property when the structure is fixed and only its words change. Use a node array when editors should be able to add, remove, reorder, or switch the types of the things inside.

### CustomProperty: build a new property UI

`CustomProperty` is the escape hatch for a property that is neither editable text nor an array of rendered nodes. It establishes a selectable property boundary and renders whatever visual representation you put inside:

```svelte
<CustomProperty path={[...path, 'media']}>
	<!-- Your representation of the property's current value -->
</CustomProperty>
```

`path` and a child snippet are required. `tag` defaults to `div`; `class`, `style`, and other attributes pass through. `CustomProperty` deliberately does not decide how the value changes—you pair it with your own controls, overlay, paste handler, or transaction logic.

`MediaProperty` is the concrete example in this project: it wraps `CustomProperty`, displays `Media.svelte`, and lets the shared editing overlays handle image and video replacement. Reach for `CustomProperty` when adding something similarly visual, such as a color swatch, map position, or product picker. Most content components only need the higher-level primitives above.

### SizableViewbox: let the editor shape media

`SizableViewbox` is an Editable helper rather than a Svedit core primitive. It wraps `MediaProperty` and gives the editor drag handles for maximum width and aspect ratio. To add it to the Hero, extend the schema with two presentation properties:

```js
media_max_width: { type: 'integer', default: 0 },
media_aspect_ratio: { type: 'number', default: 0 }
```

Import `SizableViewbox` from `./SizableViewbox.svelte`, then replace the fixed-ratio wrapper:

```svelte
<SizableViewbox {path} class="mx-auto">
	<MediaProperty path={[...path, 'media']} />
</SizableViewbox>
```

A value of `0` means unconstrained width or the media's natural aspect ratio. In edit mode, the left and right handles change width on a 4px grid and the bottom handle changes aspect ratio. Dragging back to the container width or close to the natural ratio resets the corresponding value to `0`. The viewbox uses `max-width` with `width: 100%`, so it does not overflow its parent.

The default property name is `media`. For another name, the helper derives the corresponding fields automatically:

```svelte
<SizableViewbox {path} media_property="logo" placeholder_aspect_ratio={1}>
	<MediaProperty path={[...path, 'logo']} />
</SizableViewbox>
```

That expects `logo_max_width` and `logo_aspect_ratio` on the containing node. `placeholder_aspect_ratio` defaults to `16 / 9`; `class` and `style` apply to the viewbox itself.

### The complete set

For ordinary content components, the vocabulary is small:

- `Node` identifies the node component's outer boundary.
- `TextProperty` renders and edits a schema `text` property.
- `NodeArrayProperty` renders and edits a schema `node_array` property.
- `CustomProperty` supplies a selectable boundary for a custom property UI.
- `MediaProperty` is Editable's ready-made `CustomProperty` for images and videos.
- `SizableViewbox` optionally adds editor-controlled sizing around media.

The first four come from `svedit`; the last two live in `src/app/components`. Components such as `ButtonGroup` and `SupportingMedia` are useful compositions of these pieces, not additional editing primitives. System components such as node gaps, carets, and selection markers are wired into the editor shell and normally do not appear in your content components.

## Content model

A small, typed vocabulary for Editable's pages and shared site content.

Editable's content model defines the nodes and properties available to pages and shared site content. Its schema lives in `src/app/document_schema.ts`; this section is the reference.

Documents are graphs of nodes stored by id. Each node has an `id`, a `type`, and type-specific properties. A few naming conventions hold throughout: `content` is the string payload of text properties, `body` holds authored nested content, `items` holds repeated structured children, and `label`/`title`/`description`/`meta` are text properties with semantic meaning.

Nodes have a single owner within their document: one node field, one entry in a node array, or one mark or annotation range. Reusing content means copying it with a fresh id, not referencing the same node twice. Navigation, footer, and the site banner are shared as whole documents, while their children retain this ownership rule. Image and video nodes can use the same asset file without sharing node identity. Ordinary media edits and same-type file replacement keep the node id; switching between image and video or pasting a copied node creates a new id. Splitting or duplicating formatted text must give each new mark or annotation occurrence an independent attachment node, so editing one link does not change another.

A **text property** value looks like this in a document. Marks and annotations reference separate nodes by id:

```js
{
	content: 'Editable text',
	marks: [],
	annotations: []
}
```

A **node array** value holds ordered child node ids. Marks and annotations can cover ranges of children; the page body uses a `section` mark for visual grouping:

```js
{
	nodes: ['node_id_1', 'node_id_2'],
	marks: [],
	annotations: []
}
```

### Node reference

Notation: `text` is an editable text value (allowed marks in the comment), `[a | b]` is a node array of those types, and a bare type name is a single node reference. Layout values are app-defined string ids. `href` is a string where empty means unlinked; `target` defaults to `'_self'`.

**Page and site chrome** — the document root plus the shared banner, navigation, and footer:

```ts
page {
	title: text          // single line, no marks; used for page metadata
	description: text    // no marks
	image: image         // preview image when the page is shared
	body: [prose | prose_grid | figure | captioned_figure | gallery | feature |
	       double_feature | titled_gallery | descriptive_gallery | listing |
	       descriptive_listing | tabs | accordion | code_block]
	                     // supports section marks for visual grouping
	banner: banner
	nav: nav
	footer: footer
}

banner { content: text }   // single line, all marks; hidden for visitors while empty

nav {
	start_items: [nav_media | nav_link | nav_button]    // usually logo first
	middle_items: [nav_link | nav_button | nav_media]   // usually page links
	end_items: [nav_link | nav_button | nav_media]      // usually calls to action
	favicon: image                                      // the site's icon, a square image
}

nav_link { href, target, label: text }
nav_button { layout: primary | primary-accent | secondary, href, target, label: text }   // type-switches with nav_link
nav_media { href, target, media: image | video }

footer {
	body: [rich content]   // see below
	footer_link_columns: [footer_link_column]
}
footer_link_column { items: [footer_link_category | footer_link] }
footer_link_category { title: text }
footer_link { href, target, label: text }
```

**Text blocks** — most bodies accept the same "rich content" family:

```ts
// rich content = paragraph_sm | paragraph | paragraph_lg | paragraph_xl |
//                heading_1_xl | heading_1 … heading_4 | eyebrow | list | supporting_media |
//                button_group

prose { layout: narrow-left | narrow-center | narrow-right | narrow-centered-text |
                wide-left | wide-centered-text, body: [rich content] }
prose_grid { layout: plain | plain-centered-text | outlined | outlined-centered-text | boxed |
                     boxed-centered-text | boxed-accent | boxed-accent-centered-text,
             items: [prose_grid_item] }
prose_grid_item { body: [rich content] }

// the paragraph and heading family share one shape:
paragraph, paragraph_sm, paragraph_lg, paragraph_xl,
heading_1_xl, heading_1 … heading_4, eyebrow {
	layout: regular | muted
	content: text      // marks: strong, emphasis, strikethrough, code, highlight, link
}

list { layout: square | check | decimal | lower-alpha, list_items: [list_item] }
list_item { content: text }                        // marks: strong, emphasis, strikethrough, code, highlight, link

code_block { layout: narrow-left | narrow-center | narrow-right | wide,
             language: plain | [language id], wrap_lines: boolean,
             content: text } // monospaced, preserves whitespace, no marks
```

Code blocks are placed with `layout`, like prose, and always keep their text left-aligned. Their `language` and `wrap_lines` are set in a popover above the block, which appears while the caret is in the block or the block is selected. `plain` (the default) leaves highlighting off. Long lines scroll sideways unless `wrap_lines` is on. A copy button sits beside the first line, in a column of its own, so it never covers code. Twinkleplop highlights selected languages in both view and edit mode. Language grammars load on demand, and the native range painter loads only when editing. View rendering awaits its grammar during server rendering and hydration; editing stays plain until the grammar loads. Editing uses native CSS highlight ranges without changing Svedit’s text DOM. Updates are batched to animation frames and pause during IME composition. Blocks exceeding 50,000 UTF-16 code units or 4,000 syntax ranges use plain text editing to keep highlighting work bounded; they still highlight in view mode. Highlighting resumes automatically when the block is shortened. Browsers without the CSS Custom Highlight API retain plain text editing. Supported language ids are listed in `src/app/code_languages.ts`. Markdown imports preserve supported fence languages and common aliases such as `js`, `ts`, and `sh`. Existing preformatted nodes migrate to plain code blocks.

**Media** — `image` and `video` share one shape and are interchangeable wherever media is allowed:

```ts
image, video {
	src: string              // asset id (blob URL before save)
	mime_type: string
	width: integer           // intrinsic pixels
	height: integer
	alt: string
	focal_point_x: number    // 0.5 = centered
	focal_point_y: number
	scale: number            // display scale inside the frame, 1 = fit
	object_fit: string       // CSS object-fit, default 'contain'
	show_controls: boolean   // video only, default false: loops silently
}

figure { layout: wide | narrow-left | narrow-center | narrow-right | flush | full-bleed,
         href, target, media: image | video }
captioned_figure { layout: caption-below | caption-right | caption-left, href, target, media: image | video, caption: text }   // caption marks: strong, emphasis, strikethrough, code, highlight, link
supporting_media {
	href, target
	media_max_width: integer      // 0 = no maximum
	media_aspect_ratio: number    // 0 = natural ratio
	media: image | video
}
```

**Collections and buttons**:

```ts
gallery { layout: mixed | alternating | portraits | squares-2-columns | squares-3-columns |
                  squares | landscapes | compact-landscapes | carousel-1-column,
          gallery_items: [gallery_item] }
gallery_item { href, target, media: image | video }

titled_gallery { layout: cards-3-columns | outlined-3-columns | cards-2-columns | outlined-2-columns | boxed-3-columns | boxed-2-columns | compact |
                         carousel-3-columns | carousel-2-columns | carousel-compact,
                 items: [titled_gallery_item] }
titled_gallery_item {
	href, target
	media: image | video
	title: text          // single line; marks: emphasis, highlight
}

descriptive_gallery { layout: cards-3-columns | outlined-3-columns | cards-2-columns | outlined-2-columns | boxed-3-columns | boxed-2-columns |
                              natural-3-columns | staggered | compact | carousel-3-columns | carousel-2-columns |
                              carousel-compact,
                      items: [descriptive_gallery_item] }
descriptive_gallery_item {
	href, target
	media: image | video
	title: text          // single line; marks: emphasis, highlight
	description: text    // marks: emphasis, highlight
}

listing { layout: narrow-left | narrow-center | narrow-right | full-width | two-columns,
          items: [listing_item] }
listing_item {
	href, target
	title: text          // single line; marks: emphasis, highlight
	meta: text           // single line, optional; marks: emphasis, highlight
}

descriptive_listing { layout: narrow-left | narrow-center | narrow-right | full-width | two-columns,
                      items: [descriptive_listing_item] }
descriptive_listing_item {
	href, target
	title: text          // single line; marks: emphasis, highlight
	description: text    // marks: emphasis, highlight
	meta: text           // single line, optional; marks: emphasis, highlight
}

tabs { items: [tab] }
tab {
	label: text          // single line
	body: [the page body's blocks, except tabs]
}

accordion { layout: narrow-left | narrow-center | narrow-right | full-width | two-columns,
            items: [accordion_item] }
accordion_item {
	title: text          // single line; marks: emphasis, highlight
	body: [rich content without headings or eyebrows]
}

feature { layout: image-right | image-left | outlined-image-right | outlined-image-left | boxed-image-right | boxed-image-left, href, target, media: image | video, body: [rich content] }
double_feature { layout: plain | outlined | boxed, start: double_feature_item, end: double_feature_item }
double_feature_item { href, target, media: image | video, body: [rich content] }

button_group { layout: tight | regular | loose, buttons: [button | media_button] }
button { layout: primary | primary-accent | secondary | link (each also -small), href, target, label: text }
media_button { layout: regular | small | tiny, href, target, media: image | video }   // e.g. social media icons
```

**Marks and annotations** — both attach a separate node to a half-open range using the same shape. For text, offsets address character positions; for node arrays, they address child-node positions. `start_offset` is included and `end_offset` is excluded:

```js
{
	start_offset: 0,
	end_offset: 5,
	node_id: 'strong_1'
}
```

Marks are part of the rendered content: formatting such as emphasis and links for text, or grouping such as sections for node arrays. They are mutually exclusive within a property, so marked ranges cannot overlap. Editable defines these mark types:

```ts
strong, emphasis, strikethrough, code, highlight   // no properties
link { href, target }                              // internal links use root-relative page URLs
section { colorset }                               // groups a range of page body blocks in a color set
```

Annotations are metadata layered over content, such as comments, review markers, or application-specific labels. They may overlap marks and other annotations. Svedit preserves and transforms their ranges, but does not render them in place; your application interprets them through CSS classes, component props, or overlay UI.

Editable does not enable an annotation type by default. To add one, define an annotation node and allow it on the relevant text or node-array property:

```js
comment: {
	kind: 'annotation',
	properties: {
		author: { type: 'string' },
		body: { type: 'string' }
	}
}

// On a text or node_array property:
annotation_types: ['comment']
```

Annotation nodes must not have registered rendering components. For node arrays, child components receive every covering annotation through their `annotations` prop, and `Node` adds classes such as `anno-comment`, `anno-comment-start`, and `anno-comment-end`. Text annotations remain data-only, so comments or other interactive annotations usually need an overlay. The [Svedit API](https://github.com/michael/svedit) documents selection state, annotation commands, transactions, and rendering integration in full.

## Media uploads

Add images and videos by pasting or dropping them.

They appear immediately from a local preview while processing runs in the browser. Compression uses background workers, with no server-side encoding or external service. Files are uploaded only when you save; temporary references become content-addressed asset ids (`{sha256}.{ext}`), and identical stored files are deduplicated.

### Images

Static raster images (JPEG, PNG, …) become WebP, capped at 4096px wide, with smaller responsive variants. Images are never upscaled. SVGs and animated GIFs are stored unchanged.

### Videos

Videos loop silently while they are in view, like an animated image, which suits short decorative clips. For a video people watch and listen to, such as a tutorial, select it and turn on **Show video controls** in the popover above it. It then waits behind a play button, and plays in place with sound and the browser's controls. Leave such a video unlinked, so clicks reach its controls.

Videos are optimized automatically. WebM stays WebM; other formats are converted to MP4 with H.264 video and AAC audio as needed. Every video gets a WebP poster.

- **Preserve useful originals.** Compatible MP4/WebM files are kept when bitrate estimates suggest they are already efficient, or a conversion saves no more than 25%. This is a heuristic, not a visual quality assessment. Efficient H.264 tracks in other containers can be repackaged without re-encoding the video.
- **Prefer quality at a reasonable size.** Re-encoded video uses up to 1440 pixels on the short side (2560×1440 landscape or 1440×2560 portrait), without upscaling, and at most 30 fps. Brief sample encodes help choose settings for longer clips. Quality and output size depend on the footage and browser encoders.
- **Enforce the size ceiling.** The default maximum is exactly 100 MB (100,000,000 bytes), including audio. When size constrains quality, encoding initially targets 95% of the limit and may lower resolution. Smaller successful outputs are accepted; only oversized results trigger another full encode from the original, at most twice. If none fits, processing fails.
- **Allow manual optimization.** Files ending in `_optimized.mp4` or `_optimized.webm` keep their original bytes at any resolution, but must still fit the size limit. `.optimized` and `-optimized` suffixes also work. Remove the suffix to allow automatic compression of an oversized export.

Configure the output limits in `src/app/config.ts`:

```js
export const MAX_VIDEO_RESOLUTION = 1440; // short-side cap for re-encoded video
export const MAX_VIDEO_FILESIZE = 100 * 1000 * 1000; // hard ceiling in bytes (100 MB)
```

Automatic processing accepts inputs up to 2 GiB (about 2.15 GB); transcoding requires a known duration and one video track. Browser codec support determines which files can be processed, and even unchanged videos need decoding support for their poster. Audio is preserved or converted; unsupported audio causes an error rather than being silently dropped. Compatible transparent WebM is kept unchanged within the size limit; oversized transparent video needs manual optimization.

### Other files

Uploads take images and videos only. To offer other downloads, such as a PDF or a zip, add the file to `static/` in your repo and link to its path, like `/downloads/price-list.pdf`. Turn on **Open in new tab** for such links: in the same tab, the site treats the path as a page and shows "Page not found".

## Create a custom node type

Define a node schema and wire it up with a custom component.

Editable's built-in types are just a starting set. This walkthrough adds a `hero` type — a title, a description, and an image, with two layouts — and it touches exactly three files: the schema, one new component, and the session registration.

### 1. Define the type in the schema

In `src/app/document_schema.ts`, add the node type definition. A hero is a `block` with a `layout` variant, two text properties, and a media reference:

```js
hero: {
	kind: 'block',
	properties: {
		layout: {
			type: 'string',
			values: ['side-by-side', 'stacked'],
			default: 'side-by-side'
		},
		title: {
			type: 'text',
			mark_types: STYLE_MARKS,
			allow_newlines: false
		},
		description: {
			type: 'text',
			mark_types: STYLE_MARKS,
			allow_newlines: true
		},
		media: {
			type: 'node',
			node_types: ['image', 'video'],
			default_node_type: 'image'
		}
	}
},
```

`STYLE_MARKS` allows every inline style except links — swap in `ALL_MARKS` if you want links in there too. Then allow the hero on pages by adding `'hero'` to the `body` node types of the `page` definition in the same file:

```js
body: {
	type: 'node_array',
	node_types: [
		'hero',
		'prose',
		// …the existing types
	],
	mark_types: ['section'],
	default_node_type: 'prose'
},
```

That's the whole data model. Documents containing heroes now validate, and every property is editable and undoable by default — you haven't written any editing code.

### 2. Write the component

Create `src/app/components/Hero.svelte`. It reads the node at `path`, renders each property through an editable primitive (`TextProperty` for text, `MediaProperty` for the image), and picks a snippet per layout:

```svelte
<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';
	import type { Nodes } from '#app/document_schema.js';
	import { get_svedit_context } from '#app/svedit_context.js';
	import MediaProperty from './MediaProperty.svelte';

	const svedit = get_svedit_context();
	let { path }: { path: DocumentPath } = $props();
	let node: Nodes['hero'] = $derived(svedit.session.get(path));
	let layout = $derived(node.layout || 'side-by-side');
</script>

{#snippet text()}
	<TextProperty tag="h1" class="display-1" path={[...path, 'title']} placeholder="Hero title" />
	<TextProperty
		class="pt-4 body-xl text-(--muted-foreground)"
		path={[...path, 'description']}
		placeholder="Say what this page is about"
	/>
{/snippet}

{#snippet media()}
	<div
		class="overflow-hidden"
		style:aspect-ratio="16 / 9"
		style:border-radius="var(--image-border-radius)"
	>
		<MediaProperty path={[...path, 'media']} />
	</div>
{/snippet}

<Node class="ew-hero text-(--foreground)" {path}>
	<div class="mx-auto max-w-7xl">
		{#if layout === 'side-by-side'}
			<div class="grid items-center gap-10 px-5 py-16 sm:px-7 md:grid-cols-2">
				<div>{@render text()}</div>
				{@render media()}
			</div>
		{:else}
			<div class="flex flex-col gap-10 px-5 py-16 text-center sm:px-7">
				<div class="mx-auto max-w-2xl">{@render text()}</div>
				{@render media()}
			</div>
		{/if}
	</div>
</Node>
```

There is no read-only twin to keep in sync: this one component is the live page **and** the editor. For fancier variants, `src/app/components/Feature.svelte` shows the same pattern with a rich `body` node array, reveal animations, and section-aware padding.

### 3. Register it in the session

In `src/app/node_components.ts`, import the component and add it to the list, so Svedit knows what to render:

```js
import Hero from './components/Hero.svelte';

// in node_components:
hero: Hero,
```

The `values` array declares the valid layout ids in cycling order and powers layout switching (toolbar and `Ctrl` + `Shift` + `←` / `→`). Then add an inserter to `src/app/document_config.ts` — the factory that builds a blank hero when one is inserted on a page:

```js
// in document_config.inserters:
hero: function (tr) {
	const new_hero_id = tr.build('new_hero', {
		hero_media: { id: 'hero_media', type: 'image', ...MEDIA_DEFAULTS },
		new_hero: {
			id: 'new_hero',
			type: 'hero',
			layout: 'side-by-side',
			title: { content: '', marks: [], annotations: [] },
			description: { content: '', marks: [], annotations: [] },
			media: 'hero_media'
		}
	});
	tr.insert_nodes([new_hero_id]);
},
```

### 4. Try it

Run `pnpm dev`, press `⌘` + `E` and log in. Select a top-level block on a page and cycle node types with `Ctrl` + `Shift` + `↑` / `↓` until it becomes a hero, or insert one fresh at a node gap. `Ctrl` + `Shift` + `←` / `→` flips between your two layouts, paste an image onto the media slot, and `⌘` + `S` saves — undo, selection, and copy/paste all work without any additional code, because they operate on the schema, not on your component.

From here it's just iteration: add calls to action, give editors control over the image size, add a third layout, or ask your AI assistant to do it — the three-file pattern above is all the context it needs. The [Primitives](#primitives) chapter makes those extensions while unpacking the primitives used inside the component.

## Deploy

Deploy your local site to a public URL in a few steps. Pick where it runs:

- [Fly.io](#deploy-to-flyio) is the recommended default, and the repository ships ready-made for it. A machine can suspend when idle (remove `swap_size_mb` and set `auto_stop_machines = "suspend"` in `fly.toml`) and wakes in well under a second, so a personal site costs next to nothing to run. TLS, anycast routing, and volume snapshots are included.
- [A VPS](#deploy-to-a-vps-experimental) has a fixed monthly price and no platform dependency, but runs, and bills, around the clock. One command sets up the server, including TLS.
- [Cloudflare Workers](#deploy-to-cloudflare-workers-experimental) needs no server and fits a small site into the free plan.

Any other platform that supports Docker works with the included `Dockerfile`; without Docker, all you need is Node.js.

Your local `.env` is for your computer. The settings of the live site belong to its platform:

- **Public settings**, such as the site's name, address, and languages, go into `fly.toml` or `wrangler.jsonc` and are committed with your code. Fill in only the file of the platform you use.
- **Passwords and keys** are stored as secrets on the platform, never in a file you commit.

On a VPS, both are in the `.env` on the server.

Visitors see your changes as soon as you save them. To decide yourself when changes go live, [publish as a static site](#publish-as-a-static-site-optional) afterwards.

### Deploy to Fly.io

For [Fly.io](https://fly.io), install [flyctl](https://fly.io/docs/flyctl/install/), then sign in (opens your browser; creates a free account if you don't have one):

```sh
fly auth login
```

Create the app. Pick a globally-unique name:

```sh
fly apps create my-site
```

Now pin that name in `fly.toml` — uncomment the `app` line and set it:

```toml
app = "my-site"
```

This is your checkout's deployment identity: every `fly` command and data script from here on reads its target from it, so nothing needs an app name on the command line anymore. `fly.toml` also holds the region and VM sizing — adjust `primary_region` to a [region near you](https://fly.io/docs/reference/regions/) and commit:

```sh
git commit -am "Deploy target: my-site" && git push
```

Pick a strong `ADMIN_PASSWORD` — it's the login to your live site — and set it as a secret:

```sh
fly secrets set ADMIN_PASSWORD='pick-a-strong-password'
```

Set your site's address and language in `fly.toml` under `[env]`:

```toml
ORIGIN = "https://my-site.fly.dev"
LANGUAGES = "de"
```

`ORIGIN` should exactly match the canonical URL you use in the browser, including the scheme and subdomain (for example, `https://example.com` and `https://www.example.com` are different origins), so generated canonical and social metadata stays correct. Update it whenever you switch to a custom domain.

Optionally set `ASSET_GRACE_PERIOD_DAYS` (default 7) there too: unreferenced asset files are kept this many days after losing their last reference, on disk and in the backup bucket. This is also how far back you can roll back a database without ending up with dead image references.

Deploy. The first deploy also creates the 1 GB `data` volume declared under `[mounts]` in `fly.toml`:

```sh
fly deploy
```

Watch it boot, and confirm the volume was created:

```sh
fly logs
fly volumes list
```

Then open your site and log in with the `ADMIN_PASSWORD` you set:

```sh
fly open
```

Because each checkout manages exactly one app (see [Your site is your repo](#your-site-is-your-repo)), the target always comes from `fly.toml` — there's no app name to get wrong. If you ever do need to address a different app (say, a staging copy), every `fly` command and data script accepts `-a <app>` as an explicit override. Give that app its own address first, with `fly secrets set ORIGIN="https://my-staging.fly.dev" -a my-staging`. The secret wins over `fly.toml`; without it, the copy would redirect to your live site.

#### Add a custom domain

First find the app's IP addresses:

```sh
fly ips list
```

Create an `A` record for the IPv4 address and an `AAAA` record for the IPv6 address at the DNS provider that is authoritative for your domain.

Then create a certificate, starting with the domain without `www`:

```sh
fly certs add example.com
fly certs show example.com
```

If you also want `www`, add a certificate for that hostname too:

```sh
fly certs add www.example.com
fly certs show www.example.com
```

For domains containing non-ASCII characters, such as `ä`, `ö`, `ü`, `ê`, or `è`, use the Punycode-encoded domain in these commands. Otherwise, `fly certs show` may not find the certificate. A search for “Punycode converter” will find tools that can convert the domain.

If Fly does not see your DNS changes, check which nameservers are authoritative for the domain. Add the records there, or change the domain's nameservers to the provider where you added them.

Finally, set `ORIGIN` in `fly.toml` to the custom domain, such as `https://example.com`, and deploy again. It must exactly match the URL you use in the browser, including the scheme and `www`:

```sh
fly deploy
```

If your site has `ORIGIN` as a secret from an earlier setup, change it there instead, with `fly secrets set`.

Without this step, the site may redirect to its `fly.dev` address and generate the wrong canonical and social metadata.

### Deploy to a VPS (experimental)

Editable runs on any amd64 host with Docker — a DigitalOcean droplet, a Hetzner or Nodion VPS. One command takes a fresh Ubuntu server to a running site with TLS.

**Docker has to be installed and running on your own machine**, because the image is built locally and streamed over ssh — check with `docker info` before you deploy. Docker on the _server_ is installed for you on the first run.

Create the server with your ssh key installed, point your domain's A record at its IP, then:

```sh
pnpm vps:deploy root@203.0.113.10 my-site.example.com
```

The first run provisions the server — Docker, [Caddy](https://caddyserver.com) as the TLS-terminating reverse proxy, swap on machines with less than 2 GB RAM — copies `LANGUAGES` from your local `.env` (it stops if that is unset), asks you for an admin password, builds the Docker image locally, streams it over ssh, and starts the site. The server never needs access to your git repository or the memory to run a build. Your content lives in `/data` on the server — the same path Fly.io mounts and the same path inside the container; deploys replace the container and never touch that folder.

After the first deploy, add one line to your **local** `.env` — this is your checkout's deployment identity, playing the role `fly.toml` plays for Fly.io. Everything else (container name, data path) is read from the server:

```sh
DEPLOY_HOST="root@203.0.113.10"            # who you ssh in as
```

With `DEPLOY_HOST` set, no command needs the server address anymore. Ship an update — build, stream, replace the container, health-check:

```sh
pnpm vps:deploy
```

See what's running and what you can roll back to — each image tag is a git commit, and the last three are kept on the server (a deploy from a working tree with uncommitted changes is tagged `<sha>-dirty` to keep experiments distinguishable from committed states):

```sh
pnpm vps:status

# → Running: editable:939761c (Up 5 minutes) — https://my-site.example.com
#
# Images on the server (newest first):
#   939761c   2026-07-20 21:35   Add env var management  ← running
#   502dcdf   2026-07-20 20:43   Harden deploy script
```

Follow the app's logs, the way `fly logs` does (Ctrl-C to stop):

```sh
pnpm vps:logs
pnpm vps:logs --tail 500        # more history before following
pnpm vps:logs --no-follow       # print and exit
```

Roll back a bad deploy by starting a previous image:

```sh
pnpm vps:deploy --tag <sha>
```

And every `pnpm data:*` command ([Backup, sync & recovery](#backup-sync--recovery)) targets the VPS too (`fly.toml` is ignored; remove or comment `DEPLOY_HOST` to target Fly.io again). Pull, push, backups, restores, point-in-time recovery — the whole toolbox behaves the same, including disaster recovery from the backup bucket on a fresh volume.

The server keeps its own `.env` (the equivalent of `fly secrets`) — inspect and change it with the `env` command:

```sh
pnpm vps:env                            # show it (secrets masked)
pnpm vps:env set BUCKET_NAME=my-backup AWS_REGION=auto
pnpm vps:env set ADMIN_PASSWORD      # no value = prompted, kept out of shell history
pnpm vps:env unset BUCKET_NAME
```

`set` and `unset` restart the app and refresh the Caddy config, so the change takes effect immediately — no deploy needed, including for `ORIGIN` and `ALIAS_DOMAINS`. For [automated backups](#automated-backups-optional), the `BUCKET_*` / `AWS_*` secrets belong in the server's `.env` — the first deploy copies them from your local `.env` if present; after that, changes are explicit via `vps:env`.

#### Extra domains (www, aliases)

`ORIGIN` is the one canonical address of your site. Any other domain pointing at the server — `www.`, a second hostname — needs to be named so Caddy can get a certificate for it:

```sh
pnpm vps:env set ALIAS_DOMAINS="www.my-site.example.com,alias.example.com"
```

Caddy then terminates TLS for all of them and the app redirects each to `ORIGIN`, so visitors and search engines end up on one address and you don't get a separate login per domain. Point each name's DNS at the server **before** setting it — Caddy verifies every name when it requests the certificate.

**Doing it by hand instead:** the script is optional — `docker-compose.yml` runs on any docker host. Clone your site on the server, `cp .env.example .env` and set `ADMIN_PASSWORD`, `ORIGIN="https://my-site.example.com"`, and `LANGUAGES`, then `docker compose up -d --build`. The app listens on `127.0.0.1:3000`; put a reverse proxy with TLS in front (with Caddy that's the whole config: `my-site.example.com { reverse_proxy 127.0.0.1:3000 }`). Ship updates with `git pull && docker compose up -d --build`. For the data commands, a hand-managed setup has nothing to auto-discover, so set the explicit keys alongside `DEPLOY_HOST` in your local `.env`: `RESTART_CMD="docker restart editable"`, `REMOTE_EXEC="docker exec editable"`, and `HOST_DATA_DIR` pointing at the `./data` bind mount as an absolute path (without the script, the container keeps the default name `editable`).

### Deploy to Cloudflare Workers (experimental)

Run your site on [Cloudflare Workers](https://workers.cloudflare.com), without a server. The whole site, content and uploads, lives in one [Durable Object](https://developers.cloudflare.com/durable-objects/), which has a SQLite database of its own and sleeps while nobody visits.

You work on your site as always, with `pnpm dev` and your local `data` folder. Only the deployed site uses the Durable Object.

Open `wrangler.jsonc`. Uncomment `name` and `ORIGIN`, set them to your site's name and the address you will open it at, and set `LANGUAGES`. Then sign in to Cloudflare, set the admin password, and deploy:

```sh
pnpm dlx wrangler@4 login
pnpm dlx wrangler@4 secret put ADMIN_PASSWORD
pnpm cloudflare:deploy
```

Run `pnpm cloudflare:deploy` again whenever you change the code. It leaves the content of the live site alone.

To deploy to a different site once, such as a staging copy, name it on the command line:

```sh
pnpm cloudflare:deploy --name my-staging --var "ORIGIN:https://my-staging.my-account.workers.dev"
```

The deployed site starts with the default content. To move content between it and your computer, use the data commands, which find the site through `ORIGIN` in `wrangler.jsonc`: `pnpm data:push` replaces the content of the live site with your local content, and `pnpm data:pull` replaces your local content with that of the live site. Both back up what they replace to `data-backups/` on your computer, the only place where backups of the live site are kept. See [Backup, sync & recovery](#backup-sync--recovery) for all commands.

The data commands use your Cloudflare sign-in. While one runs, the site accepts a random token, set as the secret `DATA_TOKEN` and removed at the end.

What to know before you choose it:

- **On the free plan, limits stop the site instead of costing money.** It includes 100,000 requests a day and 5 GB of storage across all Durable Objects in your account. It also allows 100,000 written database rows a day, and publishing writes one for every changed file: three per page and language. Beyond a limit, every site in the account is down until midnight UTC, so choose the paid plan for a large site. On the paid plan, usage beyond what is included is billed.
- **A site can hold up to 10 GB** on the paid plan. That is plenty for images and some short videos. For a lot of video, choose Fly.io or a VPS, where you can enlarge the disk.
- **Automated backups** don't work with it yet.
- **You can go back to any point of the last 30 days,** without setting anything up: `pnpm data:restore-cloud --at "2026-07-10T15:00:00Z"`. The time is in UTC, and you may land up to about two minutes before it. Content and uploads return to how they were then, so anything added later is gone from the live site. The command prints how to undo it. This history is deleted together with the site, so pull a copy now and then.
- **Images are cached close to your visitors,** pages never are, so edits show up at once. Videos usually come from the site itself. A deleted upload can stay reachable at its own address until its cached copy expires.
- **Keep the class name:** your content belongs to `Site` in `wrangler.jsonc`, so don't rename or remove it.
- **To check the Cloudflare build before deploying,** run `pnpm cloudflare:dev`. It runs the site in Cloudflare's runtime on your machine, with separate content in `.wrangler`. You don't need it for everyday work.

### Add your license key

Editable is free for non-commercial websites. A commercial website needs a [license](https://editable.website/#pricing) for its domain. Until a license key is set, editors see a short hint about licensing in edit mode. Set the key as a secret, on a VPS with `pnpm vps:env set`, or in `.env` to hide the hint locally:

```sh
fly secrets set LICENSE_KEY="EDITABLE_V2_…"
```

Editable does not check the key itself. To see whether a key is valid, paste it into [editable.website/verify-license](https://editable.website/verify-license).

### Cache assets with Cloudflare

This is for sites on Fly.io or a VPS. A site on Cloudflare Workers already caches its images, and cache rules don't affect it.

Cloudflare provides a free CDN and reduces bandwidth and file-serving work on your web server. Delegate your domain's nameservers to Cloudflare, and enable the proxy (orange cloud) for the DNS records that point to your site. Then add a **Cache Rule** for `/assets/`:

- **Match:** `URI` starts with `/assets/`
- **Action:** `Eligible for cache`
- **Browser TTL:** `Respect origin TTL`
- **Edge TTL:** `Use cache-control header if present, cache request with Cloudflare's default TTL for the response status if not`

Editable's content-addressed assets send `Cache-Control: public, max-age=31536000, immutable`, so long-lived caching is safe. Do not cache pages or API routes. Turn off **Email Address Obfuscation** under **Security > Settings**, and be wary of any optimization that rewrites HTML or JavaScript, since changing SvelteKit's server-rendered output can break [hydration](https://svelte.dev/docs/kit/glossary#Hydration).

Check response headers: the first asset request may show `CF-Cache-Status: MISS`; later requests should show `HIT`.

## Publish as a static site (optional)

Serve visitors a fast static copy of your site.

Without publishing, visitors see your changes as soon as you save them. With it, you choose when they go live, and your site has two URLs:

- **The site you edit**, such as `edit.example.com`, is the one you [deployed](#deploy). Only editors use it.
- **The public site**, such as `www.example.com`, is a static copy for visitors. It loads even faster because its pages are already rendered, need no database, and leave out the editor.

After a one-time setup, publishing is a click on a button and needs no technical knowledge, so you can hand the site over to a client.

### How publishing works

Saved changes stay on the site you edit until someone clicks **Publish** in the toolbar. The toolbar shows how many changes are waiting, including a website update after you deploy, and links to the live version of the page you are on.

The Publish dialog lists the changed pages, so you can check each before it goes live. Everything saved so far goes live, including unlisted pages, which anyone with the link can open. You can close the dialog, but nothing can be edited until publishing is done, so that the public site never mixes old and new content. **Stop publishing** in the dialog ends it early. If publishing was stopped or interrupted, publish again: it picks up whatever was left undone. A publish that takes longer than an hour is stopped.

When only the content of pages changed, such as after fixing a typo, Editable rebuilds just those pages, which takes seconds. It rebuilds every page when one page's change can show on others: after changes to the banner, navigation, or footer, after adding, deleting, or moving a page, after you deploy, and after a publish that did not finish. If you customized pages to show content of other pages, such as a list of the latest posts, publish a second time: with no changes waiting, Editable rebuilds every page.

Once the site is published, visitors who open the URL you edit at are sent to the same page on the public site. Only its home page asks them to log in, which is how editors start.

### Set up publishing with Cloudflare

[Deploy](#deploy) your site first, and give it a domain for editing, such as `edit.example.com`. If it already uses `www.example.com`, move it to the new domain first, since the public site takes over the old one: [on Fly.io](#add-a-custom-domain) with a certificate and a new `ORIGIN`, on a VPS with a new `ORIGIN`. On Cloudflare Workers, the `workers.dev` address is fine for editing.

The public site is kept in an S3 bucket. [Cloudflare R2](https://developers.cloudflare.com/r2/) brings the bucket, CDN, and domain in one place. Your domain has to be on Cloudflare, in the same account:

1. **Create a bucket** under **R2 object storage**, without a jurisdiction.
2. **Connect the public domain**, such as `www.example.com`, in the bucket under **Settings → Custom Domains → Add**, with TLS 1.2 as the minimum. Open it only once it is **Active**, or your network may remember for a while that it doesn't exist.
3. **Show the home page** at `/`. Open the domain in Cloudflare, then **Rules → Overview → Create rule → URL Rewrite Rule**. Choose **Custom filter expression** and enter `http.host eq "www.example.com" and http.request.uri.path eq "/"`. Set **Path** to **Rewrite to → Static**, `/index.html`, and deploy the rule.
4. **Create an access key**, except for a site on Cloudflare Workers, under **R2 object storage → Manage API Tokens**, with the permission **Object Read & Write** for this bucket only. Keep the page open, since the secret is shown once.

**On Cloudflare Workers,** the site writes to the bucket directly. In `wrangler.jsonc`, uncomment `r2_buckets` and `PUBLISH_ORIGIN`, set them to your bucket's name and the public domain, and run `pnpm cloudflare:deploy`.

**Everywhere else,** add these secrets to the site you edit. `ORIGIN` stays the URL you edit at, and the endpoint is listed as **S3 API** next to the API tokens. On a VPS, set them with `pnpm vps:env set`:

```sh
fly secrets set \
	PUBLISH_ORIGIN="https://www.example.com" \
	PUBLISH_BUCKET_NAME="my-bucket" \
	PUBLISH_ENDPOINT_URL_S3="https://<account-id>.r2.cloudflarestorage.com" \
	PUBLISH_REGION="auto" \
	PUBLISH_ACCESS_KEY_ID="..." \
	PUBLISH_SECRET_ACCESS_KEY="..."
```

Sign in, click **Publish**, and open your public domain.

Use one bucket per site, and never the one for [backups](#automated-backups-optional), because its files are public. A server with 256 MB of memory publishes sites of up to a few hundred pages; give it 512 MB if publishing fails on a larger one. Hosts limit small shared CPUs such as Fly.io's, so rebuilding a large site on a new server, or several times in a row, can take much longer. On Cloudflare Workers, a test site with 3,000 pages took about ten minutes to rebuild. Cloudflare may restart the site meanwhile; publishing then continues by itself, which takes longer.

### Cache pages and show your own 404 page

Both are optional. By default, Cloudflare caches scripts and media but not pages, so a publish shows up right away.

**To cache everything, pages included,** turn on **Smart Tiered Cache** under **Caching → Tiered Cache**, then add a rule under **Caching → Cache Rules**:

- **Custom filter expression:** `http.host eq "www.example.com"`
- **Cache eligibility:** `Eligible for cache`
- **Edge TTL:** `Use cache-control header if present, bypass cache if not`
- **Status code TTL:** `404` with `No cache`, so a new page isn't reported missing because someone opened it too early
- **Browser TTL:** `Respect origin TTL`

Cloudflare then checks for changed and deleted pages once a minute, so a publish takes about that long to show up.

**To show your own page for unknown URLs** instead of Cloudflare's, you need a paid Cloudflare plan. Yours is published as `404.html`. Under **Rules**, create a [custom error asset](https://developers.cloudflare.com/rules/custom-errors/) from `https://www.example.com/404.html`, then a custom error rule with the expression `http.host eq "www.example.com" and http.response.code eq 404` that responds with this asset and the code 404. The asset is a copy, so update it when your navigation or footer changes.

### What to know as a developer

- **Components need no changes.** They render as they do for visitors of the site you edit, where `svedit.editable` is `false`, and stay interactive in the browser. Only what needs a server is missing, such as logging in.
- **What is published:** every page in every language, redirects from earlier page URLs, the Markdown versions, `sitemap.xml`, `robots.txt`, `llms.txt`, and the media your pages use.
- **Pages of your own routes are not supported.** What needs a server, such as forms, accounts, or a shop, doesn't work on a static site. If your site has such pages, serve it directly instead of publishing it.
- **After you deploy, publish once more** to bring the new code to the public site. The toolbar reminds you by counting a website update as a change.
- **Delete pages in Editable, then publish.** A file you remove from the bucket by hand is not uploaded again until it changes.
- **Unused media** is noticed when every page is rebuilt, and deleted by the first publish after another `ASSET_GRACE_PERIOD_DAYS` (default 7). CDNs drop it within another day. To take a file down at once, delete it from the bucket and clear it from the CDN.
- **To try publishing locally,** run `pnpm build` first, and again after you change code.

### Use another host

Other S3-compatible storage works too, if it or the CDN in front of it serves `index.html` at `/`, and ideally `404.html` for unknown URLs. Pages are stored under their URL, `about` for `/about`. On AWS, leave out the endpoint and set the index and error documents of static website hosting, with CloudFront in front for HTTPS. The access key has to be allowed to list, read, write, and delete objects.

Without a bucket, a command writes the same site to a folder, which you can upload to any static host:

```sh
ORIGIN="https://www.example.com" pnpm build:static
```

The site is written to `build-static`, with `ORIGIN` as its public URL. It reads the content in `data`, so run it where that content is, or after `pnpm data:pull`.

The page at `/about` is the file `about.html`, so the host has to serve it at that URL, and `404.html` for unknown ones. Cloudflare Pages, Netlify, and GitHub Pages do so by themselves. The site has to be at the root of a domain.

On your own nginx, add this to the `server` block:

```nginx
error_page 404 /404.html;
location / {
	try_files $uri $uri.html $uri/index.html =404;
}
```

On Apache, put this in an `.htaccess` file next to `index.html`:

```apache
DirectorySlash Off
ErrorDocument 404 /404.html
RewriteEngine On
RewriteCond %{REQUEST_FILENAME}.html -f
RewriteRule ^(.+)$ $1.html [L]
```

## Backup, sync & recovery

Copy your site between computer and server, and restore backups.

Your whole site is in one folder, `data/`: an SQLite database (`db.sqlite3`) and uploaded assets (`assets/`). Locally it defaults to `./data`; on Fly.io it's a persistent volume at `/data`; on a VPS it's `/data` on the host, bind-mounted into the container at the same path. The data commands move that folder between your machine, your deployment, and — optionally — a backup bucket. The complete toolbox:

- **pnpm data:pull** — Copy the live site's data to your machine
- **pnpm data:push [--yes]** — Replace the live site's data with your local state — guarded, undoable
- **pnpm data:backup [--remote]** — Snapshot the local database, or the live one with --remote
- **pnpm data:backups [--remote]** — List local snapshots; add --remote to list server snapshots
- **pnpm data:restore &lt;name> [--remote] [--yes]** — Restore the local database from a snapshot; add --remote to restore the deployed database
- **pnpm data:cloud-snapshots** — List points in time you can restore to — requires automated backups, except on Cloudflare Workers
- **pnpm data:restore-cloud [--at &lt;timestamp>] [--yes]** — Roll the live site back to a point in time — requires automated backups, except on Cloudflare Workers
- **pnpm data:pull-cloud [--at &lt;timestamp>]** — Rebuild your local data folder from the bucket — requires automated backups
- **pnpm data:translations [--remote]** — List stored translation languages and document counts, including disabled languages; defaults to local data
- **pnpm data:purge-translations &lt;language> [--remote] [--yes]** — Back up the database, then permanently delete one language's translations without restarting; defaults to local data
- **pnpm data:verify [--remote]** — Health-check the local database and assets; add --remote to check the deployment
- **pnpm data:reset [--yes]** — Reset your local database to fresh default site content, keeping assets
- **pnpm litestream:install** — One-time local setup for data:pull-cloud — requires automated backups

Maintenance commands (`backup`, `backups`, `restore`, `verify`, `translations`, and `purge-translations`) operate locally by default; add `--remote` for the configured deployment. `pull` and `push` retain their remote-to-local and local-to-remote directions. `reset` remains local only; cloud commands retain their existing destinations. Local backups go into `data-backups/`, which also holds remote backup mirrors. Local restore requires stopping the dev server and verifies the snapshot and its referenced assets before replacing the database; local backup, verification, and translation maintenance can run while the server is active.

Disabling a language in `LANGUAGES` preserves its translations and media references. Original node deletions and page slug changes continue to update stored translations, even when multilingual support is completely disabled. To permanently remove a language, deploy the maintenance scripts, then run `pnpm data:translations --remote` and `pnpm data:purge-translations es --remote`. The purge asks for confirmation, takes a backup, and deletes the language's maps and rebuilds affected asset references in a single transaction on the live server. It does not replace the database or restart the app; concurrent writes may briefly wait for the transaction. Media files remain on disk and become eligible for normal cleanup after the configured grace period if nothing else references them. With `--remote`, the command uses the same target as pull and push. Avoid editing that language during a purge: an open draft will become stale, but a fresh save can create translations again if the language remains enabled.

For your local database, run `pnpm data:translations` or `pnpm data:purge-translations es`. These use `DATA_DIR` from your shell environment (default `./data`), require no deployment connection, and can run while the dev server is active. A local purge first saves a consistent snapshot in `data-backups/local-<timestamp>-<id>.sqlite3` and uses the same transaction and media grace-period behavior as the live command.

Arguments in brackets are optional; pnpm forwards them directly to the script, without an extra `--` separator. The cloud commands require [Automated backups](#automated-backups-optional). Commands that connect to a deployment find it through `DEPLOY_HOST` in `.env` for a VPS, or else through the file you filled in, `fly.toml` or `wrangler.jsonc`, and print it first. If both are filled in, such as while you move a site, they stop until you choose with `DEPLOY_DRIVER=fly` or `DEPLOY_DRIVER=cloudflare`. On Fly.io, only append `-a <app>` if no app name is set there, or to override it. Remote restores print a summary of the restored state (documents, last edited, assets). Both local and remote restores back up the state they replace first. `pnpm data:help` prints this reference, with arguments, in the terminal.

Pull the live site down to work on it locally, or push a local state up to production. Both directions sync the database and any missing assets.

### Why not just copy the folder?

The database runs in SQLite [WAL mode](https://www.sqlite.org/wal.html): recent writes live in a `db.sqlite3-wal` sidecar, not the main file. Copying the files of a running database loses or corrupts data. `data.sh` instead takes a consistent `VACUUM INTO` snapshot, which is safe even while the site is being edited. **Do not** back up by copying `data/` of a running instance.

Assets are content-addressed and immutable, so they only ever need to be added, never overwritten — syncs transfer just the files the other side is missing.

### Safety and undo

`push` is guarded so a bad push can't quietly break production:

- The local database is validated (integrity check plus every referenced asset present) before anything is sent.
- The current remote database is backed up first, before the new one is applied.
- The new database is swapped in at boot, when no connection is open, so the live database can never be corrupted mid-write.
- After the swap, the remote database is re-validated; if it fails, you're told the exact restore command.

Every push prints an undo command. To roll back:

```bash
pnpm data:backups --remote # list the live site's snapshots
pnpm data:restore <name> --remote # roll the live site back to one (name from the listing; file extension optional)
```

Snapshots are taken automatically before every push and restore, and on demand with `pnpm data:backup --remote` — each lives on the server (last 10 kept) and is mirrored to `data-backups/` on your machine (kept forever, prune by hand). `restore --remote` finds it in either place. On Cloudflare Workers, backups are kept only in `data-backups/` on the computer that made them, so keep that folder safe.

A rollback restores only the database; it re-points at the same immutable asset pool, which is why `ASSET_GRACE_PERIOD_DAYS` (see [Deploy](#deploy)) defines how far back you can safely go.

**Note:** don't edit the site while a push is in progress — the safeguard assumes the remote state is stable for the moment it takes to snapshot and swap.

## Automated backups (optional)

Make the site back itself up as it changes, restorable to earlier points in time.

The manual snapshots above are deliberate actions you take. Optionally, Editable can also back itself up continuously to an S3-compatible bucket: the database is replicated within 5 minutes of every write via [Litestream](https://litestream.io) (with point-in-time recovery: 5-minute steps within the last hour, hourly before that), and uploaded assets are mirrored to the bucket as they arrive, with a reconciliation sweep at every boot catching anything missed. Everything is write-driven — there are no cron jobs, and suspend mode (`auto_stop_machines = "suspend"`) is fully supported: a suspended machine isn't writing anything, so there's nothing to miss.

### Enabling

Create a bucket and set the secrets. On Fly, [Tigris](https://fly.io/docs/tigris/) does both in one command:

```sh
fly storage create
```

Then `fly deploy`. That's it — the presence of the `BUCKET_NAME` secret enables automated backups; without it, nothing changes. Inspect the bucket's raw contents any time with `fly storage dashboard` (`db/` holds the Litestream replica, `assets/` the asset mirror, `snapshots/` the daily full-database snapshots). Any S3-compatible provider (Cloudflare R2, AWS S3, MinIO) works by setting the same secrets manually:

```sh
fly secrets set \
	BUCKET_NAME='my-site-backup' \
	AWS_ENDPOINT_URL_S3='https://...' \
	AWS_REGION='auto' \
	AWS_ACCESS_KEY_ID='...' \
	AWS_SECRET_ACCESS_KEY='...'
```

Use one bucket per site. Asset cleanup is mirrored to the bucket, so it holds the same assets as the volume and grows only with what the site uses: replaced and removed files are deleted after `ASSET_GRACE_PERIOD_DAYS`. Replication runs as a supervised sidecar: if it ever fails, your site stays up and the logs say so loudly.

As an extra safety net independent of Litestream, a plain full-database `.sqlite3` snapshot is also uploaded to the bucket's `snapshots/` folder at most once per day (triggered by edits and boots) and kept for `ASSET_GRACE_PERIOD_DAYS` — restorable with no tooling at all.

To switch to a new or empty bucket, change the secrets and deploy. The next boot notices that the new bucket has no copy of the database, starts a fresh one, and uploads all assets. Earlier restore points stay in the old bucket, so keep it for as long as you may need them.

All automatic uploads run only in the deployed app: local development never writes to the bucket, even with credentials in your `.env` (those exist for the read-only [local restores](#local-restores)).

### What you get

**Disaster recovery, automatically.** On boot, a machine with an empty volume restores the database from the bucket, then downloads the assets it references. If your volume (or app, or region) is ever lost: `fly deploy` against a fresh volume brings your site back.

**Point-in-time restore to production.** Roll the live database back to an earlier restore point, shipped through the same guarded swap as a push (pre-restore backup, integrity validation, verification). List the available restore points, then pick one:

```sh
pnpm data:cloud-snapshots                              # what moments can I restore to?
pnpm data:restore-cloud                                # latest bucket state
pnpm data:restore-cloud --at "2026-07-10T15:00:00Z"    # a specific moment
```

`--at` takes the UTC timestamps exactly as `data:cloud-snapshots` shows them.

**Local restores.** Rebuild your local `data/` from the bucket, e.g. to investigate a past state without touching production. See [Local restores](#local-restores) below.

Restores always download only the assets the restored database references: just the site's working set as of that moment.

Continuous backups complement the manual snapshots rather than replacing them: `data:push`/`data:pull`/`data:backup`/`data:restore` remain the tools for deliberate, operational state moves.

### Local restores

Rebuild your local `data/` folder from nothing but the bucket — a new laptop, or forensic work: say the site was vandalized and you need to find the last good state. Try timestamps locally until you find it, then restore production to that exact moment. Iterating is cheap: each round downloads a small database plus only the missing assets, and your previous local database is backed up to `data-backups/` first. Nothing here ever writes to the bucket or touches production.

One-time setup — install Litestream into the project (pinned to the same version the server runs, so local restores always read the exact format the server writes) and put the bucket credentials into your `.env` (see `.env.example`; read them from the machine with `fly ssh console -C env`). Local restores only ever read, so consider using read-only credentials here — most providers let you create a second, read-only access key for the bucket; how (and whether) is up to you:

```sh
pnpm litestream:install
```

Then:

```sh
pnpm data:cloud-snapshots                           # list restore points
pnpm data:pull-cloud                                # latest bucket state
pnpm data:pull-cloud --at "2026-07-10T15:00:00Z"    # a specific moment
pnpm dev                                            # inspect the restored state
```

When you've found the state you want live, restore production to it with `pnpm data:restore-cloud --at <timestamp>`.

## Upgrading

New Editable releases are one `git pull` away.

Because your site keeps Editable as the `upstream` remote (see [Your site is your repo](#your-site-is-your-repo)), improvements flow in with ordinary git. The ritual, in order:

```sh
pnpm data:backup --remote   # snapshot the live database first
git fetch upstream          # download available Editable releases
git merge upstream/stable   # merge the latest Editable release
pnpm install                # update dependencies (including svedit)
pnpm data:pull              # bring your live content local
pnpm dev                    # test the new code against your real content
fly deploy                  # ship it
git push                    # your repo now holds the upgraded state
```

The order is the safety net: back up before touching anything, and test the new code against your real content locally before deploying it. `git merge` is deliberate: your site and Editable will normally have different commits, and merging incorporates the upstream release without rewriting your site's history. Database schema migrations run automatically when the new code boots, locally and on the server.

If Git reports conflicts, run `git status`, resolve the marked files, then finish with `git add <resolved-files>` and `git commit`. If you want to abandon the upgrade before committing, run `git merge --abort`. Releases are also tagged: to upgrade to a specific version instead of the latest, use `git fetch upstream` followed by `git merge v2.1.0`.

Merge conflicts can only occur in files you changed. If your customizations are limited to `src/app.css`, the `app` line in `fly.toml`, and your own code in `src/app` and `src/routes`, pulls are usually straightforward. If a conflict occurs, review the upstream changes and keep the parts that apply to your site.

The app-specific Editable surface lives in `src/app`, while `src/routes` contains the SvelteKit route files. Customize the modules and components in `src/app` rather than the implementation modules in `src/lib` whenever possible. Keeping your schema, default site content, config, session setup, and components in `src/app` makes the intended extension points clear and reduces upgrade conflicts.

## Migrations

Keep stored content and storage in step with changes to your site.

Every migration lives in `src/app/migrations/sqlite`, the folder for the SQLite database that stores your site, is discovered when SvelteKit builds the server, and runs automatically when it boots. Framework migrations use the `editable` namespace and project migrations use the `custom` namespace. An id starts with its UTC timestamp, so a migration's date is its place in the chain.

When a site opens, it runs the migrations it has not run yet, in id order and all in one transaction, so an upgrade happens completely or not at all. Read the chain in order, and you know the state it leaves.

Create a project migration with:

```sh
pnpm migration:create add-redirects
```

This creates a timestamped `custom` migration for the SQLite backend. Its filename is its permanent ID:

```ts
import type { Migration, MigrationContext } from '#lib/server/migrations.js';
import type { SqliteStorage } from '#lib/server/backends/sqlite_backend.js';

export default {
	up({ db, rename_property }: MigrationContext<SqliteStorage>) {
		db.exec('CREATE TABLE IF NOT EXISTS redirects (path TEXT PRIMARY KEY, target TEXT NOT NULL)');
		rename_property('hero', 'image', 'media');
	}
} satisfies Migration;
```

`up` receives its backend's storage, for SQLite the [node:sqlite](https://nodejs.org/api/sqlite.html) handle as `db`, next to the content helpers and `documents`. One migration can change both, such as a new table and the content that moves into it.

Adding a custom content type usually needs no migration because documents are stored as they are. Write one when existing documents must be transformed or the storage must change.

### Content helpers

Changing a node type's shape means rewriting stored documents rather than altering a column. The helpers on the `up` context do that for you — each one scans every document (pages, banner, nav, and footer), applies the change to nodes of the given type, and returns how many nodes it changed. Every helper takes the node type first, and where a before and after are involved, the old value comes before the new one:

```js
export default {
	up({ rename_property, rename_type, replace_value, delete_property, update }) {
		// Rename a property, keeping its value
		rename_property('hero', 'image', 'media');

		// Rename a node type
		rename_type('teaser', 'card');

		// Replace one value with another
		replace_value('feature', 'layout', 'left_right_split', 'two_columns');

		// Drop a property you removed from the schema
		delete_property('hero', 'subtitle');

		// Anything else: mutate each matching node directly
		update('hero', (node) => {
			node.title = { ...node.title, content: node.title.content.trim() };
		});
	}
};
```

They are deliberately tolerant: a node that never had the property is left alone, so a migration written for one node type does nothing on sites that never used it. The exception is a rename onto a property that already exists — that is a real conflict and aborts the upgrade. Documents that end up unchanged are not rewritten, and `updated_at` is never touched, because a migration is not a content edit.

`rename_type` also updates the type each document record carries for its root node. For block types nothing matches there and only the nodes change.

`delete_property` exists because stored content does not clean itself up. Saving a page drops nodes that are no longer reachable, but properties are written back exactly as they were loaded — so a property you removed from the schema stays in every document, and in every backup, until a migration removes it.

`ensure_document` adds a whole document unless one with its id exists, such as a new shared document every page will refer to. Its type is its root node's, and it returns whether it added the document.

The helpers work on the site's documents in memory, as the migrations before left them, and Editable writes the changed ones back before the next migration runs. `documents` holds the same records, for changes the helpers don't cover. Change documents through the helpers or `documents`, and everything else through the storage: SQL that changes the documents table in the same migration is overwritten when the helpers' changes are written back. At the end of an upgrade, the documents it changed are saved again, which gives them new versions and rebuilds what they refer to. A new site starts with the current default content: its migrations set up its storage and find no content to change.

Migrations may only change the site's data; filesystem, network, and other external side effects cannot be rolled back. Migrations are forward-only: never rename, delete, or edit one that has been applied. Roll back an upgrade by restoring the backup made before deployment.

### Placing a migration

Migrations run in id order, so a migration's place in the chain is its timestamp. `--after <id>` dates a new migration one millisecond after another, for a fix-up that must run right after it:

```sh
pnpm migration:create reconcile-heading --after 20261009T120000000Z_editable_site_banner
```

A migration that must run before another is placed right after the one preceding that. This works because migrations that arrive together are all pending when a site upgrades. One dated before a migration a site already ran still runs, but later, and the log warns about it.

Editable's own migrations use the `editable` namespace; `custom` migrations belong to your project. The timestamp-first filenames keep both namespaces in one chronological list without a central registry or sequence-number conflicts. Because order across versions follows timestamps rather than when a migration arrived, prefer tolerant migrations, "create if missing" rather than "create", which safely do nothing when their source shape is absent.

## Translations

Publish your website in multiple languages.

`LANGUAGES` names your site's language as a BCP 47 tag, such as `de`, which its pages declare to browsers, screen readers, and search engines. Every site sets it. To translate, list several tags in `.env` or your deployment environment, the original language first; each tag is a separate content variant:

```dotenv
LANGUAGES="en,de"
```

Tags may include a region, such as `en-US`, `en-GB`, or `de-AT`. The original keeps unprefixed URLs. Additional entries appear in the navigation switcher and use URLs such as `/de/about` and `/de` for the homepage.

Choose a language before entering edit mode, edit its text or media, and save. Titles, descriptions, navigation, and footer labels can be translated; images and videos can have separate alt text and crop settings. Missing translations show the original content. Structure and layouts stay shared and are edited in the original language.

On backend deployments, language versions are included automatically in the sitemap and page metadata for search engines.

Removing a language from the list hides its translations without deleting them. A list of one, such as `LANGUAGES="de"`, is a single-language site.

## Edit with AI agents

Let Claude and other AI agents write and update your pages for you.

Editable is a remote [MCP](https://modelcontextprotocol.io) server at `https://your-site.example.com/mcp`. Agents can list, read, create, and edit pages and the shared banner, navigation, and footer.

Back up your site before an agent edits it: `pnpm data:backup` for your local site, `pnpm data:backup --remote` for the live one (see [Backup, sync & recovery](#backup-sync--recovery)).

### Connect a client

Add the server to your client and follow its login prompt. For Claude Code:

```sh
claude mcp add --transport http editable https://your-site.example.com/mcp
```

Then run `/mcp` inside Claude Code to authenticate. In claude.ai, add the same URL as a custom connector under Settings → Connectors. Other clients with MCP authorization, such as Codex, connect the same way, and so does `http://localhost:5173/mcp` during development.

The client registers itself with your site and opens a browser window where you log in as admin and allow the connection. The consent page names the app and the address it receives access at, so only allow connections you started yourself. A connection lasts as long as the app keeps using it and ends after 30 days without use. To end every connection right away, choose **Disconnect apps** in the toolbar menu, which shows how many apps are connected. If a refresh token turns up again more than a minute after it was used, someone else holds a copy, so Editable ends that connection. The site stores no registrations: each client's id carries its own, so a connection still works after you restore or replace the site's data. The token endpoint accepts form posts from any origin, as OAuth requires, so `vite.config.ts` disables SvelteKit's cross-site form check; the admin cookie's `SameSite=Lax` setting protects the login and consent forms instead. Call `list_pages` to confirm the connection. After updating Editable, start a new session in your MCP client so it sees the current tools.

### Edit your local site

For your local site, an agent with a shell needs no connection at all: `pnpm content` reads and writes the site in this folder's `data`, whichever dev server is running, or none. It runs the same checks as the tools below.

```sh
pnpm content pages
pnpm content read / home.xml          # prints the version write needs
pnpm content write home.xml --version <version>
pnpm content create about.xml --slug about
pnpm content url /about about-us        # the old URL redirects
pnpm content delete /about-us
pnpm content image house.webp house-w*.webp --alt "The house in spring"
```

`image` stores an image the agent encoded as the editor would: a WebP original with its resized variants, or an SVG with `--width` and `--height`. It checks the files and prints the `<image/>` element to use in a document. Run `pnpm content --help` for every command and the encoding rules.

### Tools

- `get_schema` returns the EDF rules and every node type with its properties, allowed child types, and defaults.
- `list_pages` returns the page hierarchy shown in the page browser.
- `read_document` returns a document as EDF together with the `version` that `write_document` requires. It takes a page path such as `/about`, a full URL, a language-prefixed path, or a document id such as `nav_1`.
- `write_document` writes the complete document as EDF with the version it was read at. Nodes left out are deleted, and new elements get ids.
- `create_page` creates a page from EDF. It gets the shared banner, navigation, and footer, and its URL comes from `slug` or the title.
- `set_page_url` changes a page's URL as the Page URL dialog does: the old URL redirects, and links to the page across the site follow.
- `delete_page` deletes a page and lists the documents that still link to it. It can't be undone, so clients usually ask you first.
- `prepare_image_upload` returns a 30-minute upload token and the steps for adding images over HTTP.

Every write is checked before anything is stored: the document must be valid against the schema and the single-owner rule, and its version must still be current. A write fails when the document changed in between, for example because you saved it in the editor. The reverse is handled too: saving in the editor after an agent changed the page asks which version to keep.

The banner, navigation, and footer are documents of their own. Pages reference them by id, as in `nav="nav_1"`, and agents read and write them by that id, so editing a page can never change the navigation by accident.

### EDF

Documents travel as EDF, an XML form of the stored document. Each node is an element named by its type with an `id`, primitive properties are attributes, text and nested nodes are child elements, and marks are inline tags, so no character offsets appear:

```xml
<page id="about" banner="banner_1" nav="nav_1" footer="footer_1">
	<title>About us</title>
	<body>
		<section id="s1" colorset="colorset-1">
			<prose id="intro" layout="wide-left">
				<body>
					<heading_1 id="h1">Who we are</heading_1>
					<paragraph id="p1">A small team with a <link id="l1" href="/story">long story</link>.</paragraph>
				</body>
			</prose>
		</section>
	</body>
</page>
```

Ids are identity, exactly as in the editor: whatever keeps its id is kept, marks included, and anything without an id is new and gets one. Every value is written out, so a document keeps its meaning after a default in the schema changes; a left-out attribute on a new node gets the current default, like a block inserted in the editor. A node property written as an attribute, like `nav="nav_1"` above, refers to another document, and only a page does this. The server parses EDF back into the JSON the editor stores and runs the same validation. The serializer and parser live in `src/lib/edf.ts` and work with any Svedit schema whose element names cannot be read two ways.

### Adding images

Image bytes do not travel through tool calls. `prepare_image_upload` returns a token and the steps to encode a WebP original with its resized variants, as the editor does in the browser, and to upload them over HTTP, so the agent needs a shell with network access to the site. An SVG is uploaded as it is, with no variants, as in the editor. Token uploads must be valid WebP files that match the declared dimensions, or SVG files, and a document can only reference WebP images whose variants are all uploaded. Videos cannot be uploaded through MCP.

### Translations

With [translations](#translations) enabled, a language-prefixed path such as `/de/about` or the `language` argument reads the translation, and `write_document` with `language` writes it. The banner, navigation, and footer are translated on their own, like every document. As in the editor, translations change text, inline formatting, and media only; structure and layout are edited in the main language.

## Markdown pages (experimental)

Publish markdown files from your repo as pages.

A deployment can expose selected repository markdown files as read-only pages rendered through the regular page components. Markdown stays the source of truth — nothing is written to the database, and the pages cannot be edited through any UI path (not even as admin). This very README is served as `/manual` on the Editable website.

### Configuration

Any markdown file in the repository can be mapped to a URL in `src/app/content_config.ts` (server/build-only — never import it from client code). Reference the file with a `?raw` import, so Vite inlines exactly the mapped files and a missing file fails the build:

```js
import manual_md from '../../README.md?raw';

export const MARKDOWN_SOURCES = [
	{ markdown: manual_md, source: 'README.md', pathname: '/manual', toc: true }
];
```

- `markdown` — the imported file content
- `source` — the file's repo-relative path, so error messages point at the file to fix
- `pathname` — absolute single-segment URL the page is served at (nested paths are not supported yet)
- `toc` (optional) — generate a table of contents from the file's headings

By default, `MARKDOWN_SOURCES` is empty and the feature is inert. A configured pathname wins over a database page with the same slug, and is reserved: a page you create called "Manual" gets the slug `manual-2` when `/manual` is a markdown page, and typing `manual` into the Page URL dialog is rejected. Configuration errors — unknown fields, duplicate pathnames, missing content — fail the dev server or production build immediately.

Mapping a pathname that an existing page already occupies is the one case the reservation cannot prevent. That page becomes _shadowed_: the markdown page serves the URL, the page keeps its slug and reappears the moment the markdown entry is removed. Shadowed pages are listed in a startup warning and carry a `URL TAKEN` badge in the page browser, where you can give them a different Page URL.

### Table of contents

With `toc: true`, the headings one level below the file's first heading become a linked two-column listing, inserted before the first of them. A typical manual has one `#` title followed by `##` chapters: the title and intro prose render first, then the table of contents, then the chapters. Each row links to its chapter and shows the first sentence of the chapter's first paragraph as a description. Files with fewer than two chapter headings get no table of contents.

Headings get stable ids using GitHub's anchor algorithm, so the same `#fragment` links work in the repo view and on the website (`## Getting started` → `#getting-started`, and duplicates get `-1`/`-2` suffixes). One divergence: anchors starting with a digit get an `h-` prefix on the website.

### Sections

Every `##` heading starts a new visual section: the heading and everything up to the next `##` (paragraphs, lists, code blocks) are grouped under one section mark on the page body, which renders them tightly together with more space between sections — the same section mechanism editable pages use. Content before the first `##` (typically the `#` title and intro) forms a leading section together with the generated table of contents.

### Descriptive listings

An unordered list where every item follows the pattern below is rendered as a `descriptive_listing` (title, description, and optional meta rows) instead of a plain list — the command reference in [Backup, sync & recovery](#backup-sync--recovery) is one:

```md
- **title** — description
- **title** — description — meta
```

Bold leading title, `—` separators (em dash), plain text otherwise. If any item deviates, the whole list renders as a plain list.

### Supported markdown

The converter accepts the subset of CommonMark that maps onto the built-in content model, and rejects everything else with an error naming the file, line, and column — authored text is never silently dropped or restructured:

- paragraphs and headings 1–4, mapped directly to Editable's Heading 1–4 (Markdown headings 5 and 6 are rejected)
- `**strong**`, `*emphasis*`, `` `inline code` ``, and `[links](/page)` — but not nested inside one another (marks are mutually exclusive in the content model, so e.g. bold text inside a link is rejected)
- unordered lists (rendered with square markers) and ordered lists (rendered numbered); nested lists and multi-paragraph items are rejected
- fenced and indented code blocks, highlighted when the fence names a supported language
- HTML comments (skipped — they render as nothing, same as everywhere else)
- link targets: `http(s):`, `mailto:`, site-absolute paths, and `#fragments`; other protocols and links to `.md` files are rejected

Not supported (rejected with an error): images, tables, blockquotes, raw HTML, thematic breaks, footnotes, YAML frontmatter, and GFM extensions. Page metadata (title, description) is derived from the first heading and paragraph, as for regular pages. Soft line wraps render as spaces and hard breaks render as line breaks (trailing backslash or two trailing spaces), matching how CommonMark renderers like GitHub's display the same file.
