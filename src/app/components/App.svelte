<script lang="ts">
	import {
		get_page_versions,
		log_out,
		save_page,
		save_page_translation,
		suggest_page_slug
	} from '#app/api.remote.js';
	import { setContext, untrack, type Snippet } from 'svelte';
	import { dev } from '$app/env';
	import { DEMO_MODE } from '$app/env/public';
	import { beforeNavigate, goto, refreshAll, replaceState } from '$app/navigation';
	import { site } from '#app/client_site.js';
	import { resolve_href, normalize_href } from '#app/document_links.js';
	import { page } from '$app/state';
	import { Svedit, KeyMapper, Command, define_keymap, get_char_length } from 'svedit';
	import Toolbar from './Toolbar.svelte';
	import SaveProgressModal from './SaveProgressModal.svelte';
	import { changed_documents } from '#app/document_changes.js';
	import { editing_tab } from '#app/editing_tab.js';

	import { paste_media, is_media_selection } from '#app/media.js';
	import { EXT_TO_MIME } from '#app/config.js';
	import { create_session } from '#app/session.js';
	import type { AppSession } from '#app/session.js';
	import { add_anchor_rename, type AnchorRename } from '#app/anchor_renames.js';
	import { create_page_browser, set_page_browser } from '#app/page_browser_context.svelte.js';
	import type { PageBrowser } from '#app/page_browser_context.svelte.js';
	import {
		create_page_url_dialog,
		set_page_url_dialog
	} from '#app/page_url_dialog_context.svelte.js';
	import {
		create_page_delete_dialog,
		set_page_delete_dialog
	} from '#app/page_delete_dialog_context.svelte.js';
	import {
		create_block_link_dialog,
		set_block_link_dialog
	} from '#app/block_link_dialog_context.svelte.js';

	let {
		document: doc,
		slug = null,
		is_new = false,
		user = null,
		is_editor = false,
		can_edit = true,
		origin = null,
		document_title = null,
		copy_of = null,
		languages = [],
		language = '',
		translation_revision = '',
		versions = null,
		canonical_path = null,
		children
	}: {
		document: any;
		slug?: string | null;
		is_new?: boolean;
		/** Whoever is signed in, or null. */
		user?: Record<string, unknown> | null;
		/** Whether the signed-in user may edit the site. */
		is_editor?: boolean;
		can_edit?: boolean;
		origin?: string | null;
		document_title?: string | null;
		/** The title of the page a new page copies, for /new?from=. */
		copy_of?: string | null;
		languages?: string[];
		language?: string;
		translation_revision?: string;
		/** The version of each document the page combines, as loaded. */
		versions?: Record<string, string> | null;
		canonical_path?: string | null;
		children?: Snippet;
	} = $props();

	let initial_doc_json = $derived(JSON.stringify(doc));

	let app_el = $state<HTMLElement>();
	let svedit_ref = $state<{ focus_canvas: () => void }>();
	let toolbar_ref = $state<{ open_page_menu: () => void; close_page_menu: () => void }>();
	let editable = $state(false);
	let edit_for_fun_saved_doc = $state<{
		document_id: string;
		language: string;
		doc_json: string;
	} | null>(null);
	let is_editor_mode = $derived(editable && is_editor);
	const is_demo_mode = DEMO_MODE;

	let save_progress_visible = $state(false);
	let save_progress_message = $state('');
	let save_progress_done = $state(false);
	let save_progress_percent = $state<number | null>(null);

	let browser_data_version = $state(0);

	let auth_dialog_open = $state(false);
	let new_page_dialog_open = $state(false);
	let mobile_overscroll_triggered = $state(false);
	let mobile_overscroll_timeout_id = $state(null);
	let mobile_touch_active = $state(false);
	let mobile_touch_started_at_page_end = $state(false);

	let switching_language = $state(false);
	let translation_mode = $derived(!is_new && languages.length > 1 && language !== languages[0]);
	let allow_structural_changes = $derived(!translation_mode);

	async function switch_language(next_language: string) {
		if (
			editable ||
			save_progress_visible ||
			switching_language ||
			!languages.includes(next_language)
		)
			return;
		switching_language = true;
		try {
			await goto(resolve_href(page.url, site, next_language), { reset: false });
		} finally {
			switching_language = false;
		}
	}

	beforeNavigate((navigation) => {
		if (
			save_progress_visible ||
			(editable &&
				session.can_undo &&
				session.doc !== saved_doc &&
				// On unload, cancel() shows the browser's own prompt; confirm() is blocked there.
				(navigation.type === 'leave' || !confirm('Discard your unsaved changes?')))
		)
			navigation.cancel();
	});

	$effect(() => {
		if (!editable || !app_el) return;
		const element = app_el;
		const current_session = session;
		const in_canvas = (event: Event) =>
			event.target instanceof Element && !!event.target.closest('.svedit-canvas');
		const prevent_drop = (event: DragEvent) => {
			if (allow_structural_changes || !in_canvas(event)) return;
			event.preventDefault();
			event.stopPropagation();
			if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
		};
		const handle_paste = (event: ClipboardEvent) => {
			if (!in_canvas(event)) return;
			if (is_media_selection(current_session)) {
				// File pastes use Svedit's media upload hook; copied properties use our media primitive.
				if (
					Array.from(event.clipboardData?.items ?? []).some(
						(item) => item.type.startsWith('image/') || item.type.startsWith('video/')
					)
				)
					return;
				event.preventDefault();
				event.stopPropagation();
				const tr = current_session.tr;
				if (
					paste_media(
						tr,
						current_session.selection.path,
						event.clipboardData?.getData('text/html') ?? ''
					)
				)
					current_session.apply(tr);
				return;
			}
			if (allow_structural_changes) return;
			event.preventDefault();
			event.stopPropagation();
			if (current_session.selection?.type !== 'text') return;
			let text = event.clipboardData?.getData('text/plain');
			if (!text) return;
			text = text.replace(/\r\n?/g, '\n');
			if (!current_session.inspect(current_session.selection.path).allow_newlines)
				text = text.replace(/\n/g, ' ');
			current_session.apply(current_session.tr.insert_text(text));
		};
		const prevent_structural_input = (event: InputEvent | ClipboardEvent) => {
			if (allow_structural_changes || !in_canvas(event)) return;
			const selection = current_session.selection;
			const input_type = event instanceof InputEvent ? event.inputType : 'deleteByCut';
			const media_deletion = is_media_selection(current_session) && input_type.startsWith('delete');
			let blocked = selection?.type !== 'text' && !media_deletion;
			if (selection?.type === 'text' && selection.anchor_offset === selection.focus_offset) {
				const offset = selection.focus_offset;
				const length = get_char_length(current_session.get(selection.path).content);
				// Deleting across a property boundary would merge or remove blocks.
				blocked =
					input_type.startsWith('delete') &&
					(input_type.endsWith('Forward') ? offset === length : offset === 0);
			}
			if (blocked) {
				event.preventDefault();
				event.stopPropagation();
			}
		};
		element.addEventListener('beforeinput', prevent_structural_input, true);
		element.addEventListener('cut', prevent_structural_input, true);
		element.addEventListener('paste', handle_paste, true);
		element.addEventListener('dragover', prevent_drop, true);
		element.addEventListener('drop', prevent_drop, true);
		return () => {
			element.removeEventListener('beforeinput', prevent_structural_input, true);
			element.removeEventListener('cut', prevent_structural_input, true);
			element.removeEventListener('paste', handle_paste, true);
			element.removeEventListener('dragover', prevent_drop, true);
			element.removeEventListener('drop', prevent_drop, true);
		};
	});

	const app = {
		get canonical_path() {
			return canonical_path;
		},
		get languages() {
			return is_new ? [] : languages;
		},
		get language() {
			return language;
		},
		get allow_structural_changes() {
			return allow_structural_changes;
		},
		get saving() {
			return save_progress_visible || switching_language;
		},
		switch_language,
		get page_content() {
			return can_edit ? undefined : children;
		},
		get can_edit() {
			return can_edit;
		},
		get is_demo_mode() {
			return is_demo_mode;
		},
		get is_signed_in() {
			return !!user;
		},
		get is_editor() {
			return is_editor;
		},
		get origin() {
			return origin;
		},
		get document_title() {
			return document_title;
		},
		get copy_of() {
			return copy_of;
		},
		get slug() {
			return slug;
		},
		get is_new() {
			return is_new;
		},
		get outdated() {
			return outdated;
		},
		get editing_elsewhere() {
			return editing_elsewhere;
		},
		get auth_dialog_open() {
			return auth_dialog_open;
		},
		set auth_dialog_open(value) {
			auth_dialog_open = value;
		},
		edit_for_fun,
		handle_auth_success
	};

	setContext('app', app);

	const page_browser: PageBrowser = create_page_browser({
		// Page hrefs are site-relative.
		goto: (href) => goto(resolve_href(href, site)),
		is_editor: () => app.is_editor
	});

	Object.defineProperty(page_browser, 'version', {
		get() {
			return browser_data_version;
		}
	});

	page_browser.invalidate = invalidate_page_browser_data;

	set_page_browser(page_browser);

	const page_url_dialog = create_page_url_dialog();
	set_page_url_dialog(page_url_dialog);

	set_page_delete_dialog(create_page_delete_dialog());
	const block_link_dialog = create_block_link_dialog();
	set_block_link_dialog(block_link_dialog);

	$effect(() => {
		document.documentElement.style.scrollBehavior = editable ? 'auto' : 'smooth';
		// Stops the trackpad swipe back while editing in Chromium and Firefox, not in Safari.
		document.documentElement.style.overscrollBehaviorX = editable ? 'none' : '';
	});

	function focus_canvas() {
		if (svedit_ref) {
			svedit_ref.focus_canvas();
		}
	}

	function invalidate_page_browser_data() {
		browser_data_version += 1;
	}

	function check_browser_support() {
		const ua = navigator.userAgent;
		let browser = null;
		let version = 0;

		if (ua.includes('Chrome/')) {
			browser = 'Chrome';
			version = parseInt(ua.match(/Chrome\/(\d+)/)?.[1] || '0');
		} else if (ua.includes('Firefox/')) {
			browser = 'Firefox';
			version = parseInt(ua.match(/Firefox\/(\d+)/)?.[1] || '0');
		} else if (ua.includes('Safari/') && !ua.includes('Chrome')) {
			browser = 'Safari';
			version = parseInt(ua.match(/Version\/(\d+)/)?.[1] || '0');
		}

		const min_versions = { Chrome: 142, Firefox: 147, Safari: 26 };

		if (browser && min_versions[browser] && version < min_versions[browser]) {
			return { supported: false, browser, version, required: min_versions[browser] };
		}

		return { supported: true };
	}

	function open_auth_dialog() {
		auth_dialog_open = true;
		mobile_overscroll_triggered = true;
	}

	function close_auth_dialog() {
		auth_dialog_open = false;
		mobile_overscroll_triggered = false;
		clear_mobile_overscroll_timeout();
	}

	function clear_mobile_overscroll_timeout() {
		if (mobile_overscroll_timeout_id) {
			clearTimeout(mobile_overscroll_timeout_id);
			mobile_overscroll_timeout_id = null;
		}
	}

	function is_mobile_touch_device() {
		if (typeof window === 'undefined') return false;
		return window.matchMedia('(pointer: coarse)').matches;
	}

	function is_at_page_end() {
		const scroll_top = window.scrollY || window.pageYOffset || 0;
		const viewport_height = window.innerHeight || 0;
		const document_height = document.documentElement.scrollHeight || 0;
		return scroll_top + viewport_height >= document_height - 2;
	}

	function handle_mobile_overscroll_check() {
		if (
			!can_edit ||
			!is_mobile_touch_device() ||
			editable ||
			is_editor ||
			auth_dialog_open ||
			!mobile_touch_active
		) {
			clear_mobile_overscroll_timeout();
			return;
		}

		const at_page_end = is_at_page_end();

		if (!at_page_end) {
			mobile_overscroll_triggered = false;
			clear_mobile_overscroll_timeout();
			return;
		}

		if (
			!mobile_touch_started_at_page_end ||
			mobile_overscroll_triggered ||
			mobile_overscroll_timeout_id
		) {
			return;
		}

		mobile_overscroll_timeout_id = setTimeout(() => {
			mobile_overscroll_timeout_id = null;
			const still_at_page_end = is_at_page_end();

			if (
				is_mobile_touch_device() &&
				!editable &&
				!auth_dialog_open &&
				!mobile_overscroll_triggered &&
				mobile_touch_active &&
				mobile_touch_started_at_page_end &&
				still_at_page_end
			) {
				open_auth_dialog();
			}
		}, 1000);
	}

	function handle_mobile_touchstart() {
		// Someone signed in who may not edit gets nothing, like on any website.
		if (!can_edit || !is_mobile_touch_device() || editable || user || auth_dialog_open) return;
		mobile_touch_active = true;
		mobile_touch_started_at_page_end = is_at_page_end();
		if (!mobile_touch_started_at_page_end) {
			mobile_overscroll_triggered = false;
		}
		clear_mobile_overscroll_timeout();
		handle_mobile_overscroll_check();
	}

	function handle_mobile_touchend() {
		mobile_touch_active = false;
		mobile_touch_started_at_page_end = false;
		mobile_overscroll_triggered = false;
		clear_mobile_overscroll_timeout();
	}

	function enter_edit_mode() {
		clear_mobile_overscroll_timeout();
		save_conflict = false;
		editable = true;
		close_auth_dialog();
	}

	async function handle_auth_success() {
		clear_mobile_overscroll_timeout();
		await refreshAll();
		close_auth_dialog();
	}

	/** Edits the page as saved now, loading it first if it changed elsewhere. */
	async function edit_latest() {
		try {
			await versions_query?.refresh();
			if (changed_elsewhere.length > 0) await refreshAll();
		} catch {
			// Offline, editing starts from the page as loaded; saving still checks it.
		}
		enter_edit_mode();
	}

	function edit_for_fun() {
		enter_edit_mode();
	}

	class EditCommand extends Command {
		is_enabled() {
			return can_edit && !this.context.editable;
		}

		execute() {
			if (!can_edit) return;

			const browser_check = check_browser_support();
			if (!browser_check.supported) {
				alert(
					`Your browser (${browser_check.browser} ${browser_check.version}) may not fully support the editor. For the best experience, please upgrade to ${browser_check.browser} ${browser_check.required} or newer.`
				);
			}

			if (is_editor) {
				void edit_latest();
				return;
			}

			// Someone signed in who may not edit gets nothing: the site need not tell them it is editable.
			if (!user) open_auth_dialog();
		}
	}

	class CancelCommand extends Command {
		is_enabled() {
			return this.context.editable;
		}

		async execute() {
			session.selection = null;
			this.context.editable = false;

			if (is_new) {
				await goto(resolve_href('/', site));
				return;
			}

			// Saved elsewhere meanwhile: cancelling shows the page as saved now.
			if (save_conflict || changed_elsewhere.length > 0) {
				await load_latest();
				return;
			}

			const saved_doc_json =
				!is_editor &&
				edit_for_fun_saved_doc?.document_id === loaded_document_id &&
				edit_for_fun_saved_doc.language === language
					? edit_for_fun_saved_doc.doc_json
					: initial_doc_json;
			session = create_session(JSON.parse(saved_doc_json), app);
		}
	}

	// Blocks renamed since the last save, so the save can lead links to them on other pages.
	let anchor_renames: AnchorRename[] = [];

	class SaveCommand extends Command {
		is_enabled() {
			return can_edit && editable && !save_progress_visible && !outdated;
		}

		async execute() {
			await this.save();
		}

		/**
		 * new_slug moves the page to that URL, or null keeps the URL without asking
		 * again, and clear_title clears its own
		 * title, so its heading names it. Resolves to an error message for the URL, if any.
		 */
		async save(
			options: { new_slug?: string | null; clear_title?: boolean } = {}
		): Promise<string | null> {
			const { new_slug, clear_title = false } = options;
			if (save_progress_visible) return null;
			// Keep this log so the saved document can be copied into default_site.js.
			const doc_json = session.to_json();
			if (dev) console.log('Saved', doc_json);

			if (!is_editor_mode) {
				if (!is_editor) {
					edit_for_fun_saved_doc = {
						document_id: loaded_document_id,
						language,
						doc_json: JSON.stringify(doc_json)
					};
				}
				session.selection = null;
				saved_doc = session.doc;
				this.context.editable = false;
				return null;
			}

			try {
				// A new page gets its URL confirmed, which also says that a new page is being created.
				if (new_slug === undefined && is_new) {
					const { extract_page_metadata } = await import('#app/page_metadata.js');
					const title = extract_page_metadata(doc_json).title || 'Untitled page';
					const suggested_slug = await suggest_page_slug({
						document_id: loaded_document_id,
						slug: title
					});
					url_change = { slug: null, suggested_slug, stale_title: null };
					return null;
				}

				// A page rewritten to be about something else likely wants a new URL too.
				if (new_slug === undefined && !translation_mode && !is_new && slug) {
					const { suggest_slug } = await import('#app/title_change.js');
					const suggestion = suggest_slug(doc, doc_json, slug);
					const suggested_slug =
						suggestion &&
						(await suggest_page_slug({ document_id: loaded_document_id, slug: suggestion.slug }));
					if (suggestion && suggested_slug !== slug) {
						url_change = { slug, suggested_slug, stale_title: suggestion.stale_title };
						return null;
					}
				}
			} catch (err) {
				console.error('Save failed:', err);
				alert('Saving failed. Your changes have not been lost — please try again.');
				return null;
			}

			const save_start = Date.now();

			const asset_upload_module = await import('#app/asset_upload.js');

			const {
				collect_blob_urls,
				wait_for_processing,
				has_pending_processing,
				ensure_processing,
				upload_pending,
				replace_blob_urls,
				cleanup_pending
			} = asset_upload_module;

			save_progress_visible = true;
			save_progress_done = false;
			save_progress_percent = 0;
			save_progress_message = 'Saving…';

			try {
				let mapping = null;
				const { crop_framed_images } = await import('#app/framed_images.js');
				await crop_framed_images(session);
				const pre_check = session.to_json();
				const blob_urls = collect_blob_urls(pre_check.nodes);

				if (blob_urls.length > 0) {
					await ensure_processing(blob_urls);

					if (has_pending_processing()) {
						save_progress_message = 'Processing media…';
						await wait_for_processing(({ progress }) => {
							save_progress_percent = Math.round(progress * 100);
						});
					}

					save_progress_message = 'Uploading media…';
					mapping = await upload_pending(blob_urls, ({ phase, index, total: upload_total }) => {
						if (phase === 'uploading') {
							save_progress_percent = Math.round((index / upload_total) * 100);
						}
					});
				}

				save_progress_message = 'Saving…';

				const doc_json = session.to_json();
				if (mapping) {
					replace_blob_urls(doc_json.nodes, mapping);
				}
				// The page reloads from the server after a URL change, so only the saved copy needs it.
				if (clear_title) {
					doc_json.nodes[doc_json.document_id].title = { content: '', marks: [], annotations: [] };
				}

				const result: {
					ok: boolean;
					code?: string;
					message?: string;
					document_id?: string;
					slug?: string | null;
					created?: boolean;
					url_error?: string;
				} = translation_mode
					? await save_page_translation({ ...doc_json, language, translation_revision })
					: await save_page({
							...doc_json,
							create: is_new,
							language: languages.length ? languages[0] : undefined,
							// Documents saved elsewhere meanwhile stay as saved there, unless this edit changed them.
							loaded_versions: versions ?? {},
							changed: changed_documents(loaded_json, doc_json),
							anchor_renames,
							slug: new_slug ?? undefined
						});

				if (mapping) {
					const tr = session.tr;
					for (const [blob_url, entry] of mapping.entries()) {
						for (const node of Object.values(pre_check.nodes)) {
							if ((node.type === 'image' || node.type === 'video') && node.src === blob_url) {
								const ext = entry.asset_id.slice(entry.asset_id.lastIndexOf('.') + 1);
								tr.set([node.id, 'src'], entry.asset_id);
								tr.set([node.id, 'width'], entry.width);
								tr.set([node.id, 'height'], entry.height);
								if (EXT_TO_MIME[ext]) {
									tr.set([node.id, 'mime_type'], EXT_TO_MIME[ext]);
								}
							}
						}
					}
					session.apply(tr);
					cleanup_pending(mapping);
				}

				if (result?.code === 'version_conflict') {
					save_progress_visible = false;
					save_conflict = true;
					return null;
				}
				// The new URL was refused, and nothing was saved.
				if (typeof new_slug === 'string' && result?.ok === false) {
					save_progress_visible = false;
					return result.message ?? 'Failed to update Page URL.';
				}

				session.selection = null;
				saved_doc = session.doc;
				anchor_renames = [];
				if (result.url_error)
					alert(`Your changes are saved, but the URL stayed. ${result.url_error}`);

				// When a new document has been created or moved, redirect to the new url
				if ((result?.created || new_slug) && result.slug) {
					this.context.editable = false;
					save_progress_visible = false;
					reloading_after_save = true;
					await goto(resolve_href(`/${result.slug}`, site), {
						replace: true,
						refreshAll: true
					});
					reloading_after_save = false;
					return null;
				}

				this.context.editable = false;
				saved_session = session;
				reloading_after_save = true;
				await refreshAll();
				reloading_after_save = false;
				saved_session = null;

				// Display "saved" message only if saving took longer than 3 seconds
				if (Date.now() - save_start > 3000) {
					save_progress_message = 'Successfully saved';
					save_progress_done = true;
					await new Promise((resolve) => setTimeout(resolve, 1500));
				}

				save_progress_visible = false;
			} catch (err) {
				save_progress_visible = false;
				reloading_after_save = false;
				// A translation saved against changed documents is refused as stale.
				if (translation_mode && err?.status === 409) {
					save_conflict = true;
					return null;
				}
				console.error('Save failed:', err);
				const message = err?.body?.message ?? (err instanceof Error ? err.message : 'Save failed.');
				alert(`${message} Your changes have not been lost — please try again.`);
			}
			return null;
		}
	}

	// A title change waiting for the editor to say whether the URL follows it.
	let url_change = $state<{
		slug: string | null;
		suggested_slug: string;
		stale_title: string | null;
	} | null>(null);

	// A new URL clears a page title the heading change left stale, so the heading names the page.
	async function answer_url_change(new_slug: string) {
		if (!url_change) return null;
		// Keeping sends no URL, so a URL changed elsewhere meanwhile is not moved back.
		const keep = new_slug === url_change.slug;
		const clear_title = !!url_change.stale_title && !keep;
		const error = await app_commands.save_page.save({
			new_slug: keep ? null : new_slug,
			clear_title
		});
		if (!error) url_change = null;
		return error;
	}

	class LogoutCommand extends Command {
		is_enabled() {
			return !!user && !editable;
		}

		async execute() {
			try {
				await log_out();
				editable = false;
				page_browser.close?.();
				await refreshAll();
			} catch (err) {
				alert(err instanceof Error ? err.message : 'Logout failed.');
			}
		}
	}

	const key_mapper = new KeyMapper();
	setContext('key_mapper', key_mapper);

	const app_command_context = {
		get editable() {
			return editable;
		},
		set editable(value) {
			editable = value;
		},
		get session() {
			return session;
		},
		get app_el() {
			return app_el;
		}
	};

	class BrowsePagesCommand extends Command {
		is_enabled() {
			return is_editor && !this.context.editable;
		}

		execute() {
			page_browser.open_navigate();
		}
	}

	class NewPageCommand extends Command {
		is_enabled() {
			return is_editor && !this.context.editable;
		}

		execute() {
			// With templates to start from, a dialog offers them next to a blank page.
			if (page.data.page_templates?.length) new_page_dialog_open = true;
			else return goto(resolve_href('/new', site));
		}
	}

	let is_home_page = $derived(normalize_href(page.url, site) === '/');
	let duplicate_source = $derived(is_home_page ? '/' : slug);

	class DuplicatePageCommand extends Command {
		is_enabled() {
			return is_editor && can_edit && !editable && !!duplicate_source;
		}

		execute() {
			if (!duplicate_source) return;
			toolbar_ref?.close_page_menu();
			return goto(`${resolve_href('/new', site)}?from=${encodeURIComponent(duplicate_source)}`);
		}
	}

	class EditPageUrlCommand extends Command {
		is_enabled() {
			return is_editor && can_edit && !editable && !is_home_page;
		}

		execute() {
			toolbar_ref?.close_page_menu();
			page_url_dialog.open({
				document_id: session.doc.document_id,
				page_href: slug ? `/${slug}` : null
			});
		}
	}

	class PageMenuCommand extends Command {
		is_enabled() {
			return !!user && !editable;
		}

		execute() {
			toolbar_ref?.open_page_menu();
		}
	}

	// Only blocks of the page's body, at any depth, can be linked to. The banner, nav, and footer
	// are shared by every page, so a name there would have to be unique across all of them.
	function get_selected_block(current_session: Command['context']['session']) {
		const selection = current_session.selection;
		if (selection?.type !== 'node' || selection.anchor_offset === selection.focus_offset)
			return null;
		const [document_id, property] = selection.path;
		if (document_id !== current_session.doc.document_id || property !== 'body') return null;
		const index = Math.min(selection.anchor_offset, selection.focus_offset);
		if (!current_session.get([...selection.path, index])) return null;
		return { path: selection.path, index };
	}

	// Opens a dialog that copies the block's link, where the block can also be given a name to
	// link to instead of its generated id. A renamed block is saved right away, so the copied link
	// works wherever it is pasted.
	class CopyLinkToBlockCommand extends Command {
		copied = $state(false);
		copied_timeout: ReturnType<typeof setTimeout> | undefined;

		is_enabled() {
			return this.context.editable && !is_new && !!get_selected_block(this.context.session);
		}

		execute() {
			const block = get_selected_block(this.context.session);
			if (!block) return;
			block_link_dialog.open({
				...block,
				can_rename: !translation_mode,
				on_copied: (name, rename) => {
					this.copied = true;
					clearTimeout(this.copied_timeout);
					this.copied_timeout = setTimeout(() => (this.copied = false), 1500);
					// The address bar shows the copied link, which also replaces a link to an old name.
					replaceState(`#${name}`, page.state);
					if (!rename) return;
					anchor_renames = add_anchor_rename(anchor_renames, rename);
					void app_commands.save_page.execute();
				}
			});
		}
	}

	const app_commands = {
		duplicate_page: new DuplicatePageCommand(app_command_context),
		edit_page_url: new EditPageUrlCommand(app_command_context),
		page_menu: new PageMenuCommand(app_command_context),
		new_page: new NewPageCommand(app_command_context),
		edit_document: new EditCommand(app_command_context),
		cancel_editing: new CancelCommand(app_command_context),
		save_page: new SaveCommand(app_command_context),
		log_out: new LogoutCommand(app_command_context),
		browse_pages: new BrowsePagesCommand(app_command_context),
		copy_link_to_block: new CopyLinkToBlockCommand(app_command_context)
	};

	const app_key_map = define_keymap({
		'ctrl+escape': [app_commands.cancel_editing],
		'meta+e,ctrl+e,ctrl+shift+e': [app_commands.edit_document],
		'ctrl+shift+n': [app_commands.new_page],
		'meta+d,ctrl+d': [app_commands.duplicate_page],
		'ctrl+shift+u': [app_commands.edit_page_url],
		'ctrl+shift+m': [app_commands.page_menu],
		'meta+p,ctrl+p': [app_commands.browse_pages],
		'ctrl+shift+k': [app_commands.copy_link_to_block],
		'meta+s,ctrl+s': [app_commands.save_page]
	});
	key_mapper.push_scope(app_key_map);

	// The session just saved, so the reload after a save keeps it, and with it the undo history.
	let saved_session: AppSession | null = null;
	let session = $derived.by(() => {
		// Equal load data must not reset the editor; language changes still reset history.
		language;
		const doc_json = initial_doc_json;
		// Session construction reads reactive internals. Only load data belongs in this dependency list.
		return untrack(() => {
			const kept = saved_session;
			saved_session = null;
			const loaded = create_session(JSON.parse(doc_json), app);
			return kept && document_key(kept) === document_key(loaded) ? kept : loaded;
		});
	});

	// Compares documents regardless of key order, which a stored and reloaded document need not keep.
	function document_key(session: AppSession) {
		return JSON.stringify(session.to_json(), (_key, value) =>
			value && typeof value === 'object' && !Array.isArray(value)
				? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
				: value
		);
	}

	// The doc is immutable, so a new reference means an edit since loading or the last save.
	let saved_doc = $derived.by(() => {
		const current_session = session;
		return untrack(() => current_session.doc);
	});
	let loaded_document_id = $derived(doc.document_id);

	// Editors check for saves made elsewhere, so they never start editing, or go on editing, an
	// outdated page: while viewing they are offered the update, and Edit always loads it.
	// Editing tabs also check in, so others editing the page learn of them early.
	let versions_query = $derived(
		is_editor && !is_new
			? get_page_versions({
					document_id: loaded_document_id,
					language,
					tab: editing_tab,
					editing: editable
				})
			: null
	);

	// Whether the server last heard that this tab is editing.
	let checked_in_editing = false;

	$effect(() => {
		const query = versions_query;
		if (!query) return;
		const is_editing = editable;
		// A failed check, offline or signed out, is simply tried again later. An editing tab
		// checks in while hidden too: its unsaved edits are still there.
		const check = () => {
			if (is_editing || document.visibilityState === 'visible') query.refresh().catch(() => {});
		};
		const timer = setInterval(check, 30_000);
		document.addEventListener('visibilitychange', check);
		// Tabs in this browser tell each other when they start or stop editing, so the others
		// check again at once. A closing tab sends its id, and the others check it out first.
		const check_out = (tab: string) =>
			fetch(resolve_href('/api/editing', site), {
				method: 'POST',
				body: JSON.stringify({ tab }),
				keepalive: true
			}).catch(() => {});
		const channel = new BroadcastChannel('ew-editing');
		channel.onmessage = async ({ data }) => {
			if (data) await check_out(data);
			check();
		};
		// A query kept from earlier would not tell the server this tab started or stopped editing.
		// The others hear of it once the server has.
		const checked = Promise.resolve(
			untrack(() => query.current) !== undefined ? query.refresh() : query
		).catch(() => {});
		if (is_editing !== checked_in_editing) {
			checked_in_editing = is_editing;
			// The channel may be closed by then, when the tab moved on.
			checked.then(() => channel.postMessage(null)).catch(() => {});
		}
		const close = () => {
			if (!is_editing) return;
			check_out(editing_tab);
			channel.postMessage(editing_tab);
		};
		addEventListener('pagehide', close);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', check);
			removeEventListener('pagehide', close);
			channel.close();
		};
	});

	// Until the page reloads after a save, a check would take that save for someone else's.
	let reloading_after_save = $state(false);

	/** The documents of this page saved elsewhere since it was loaded, or deleted. */
	let changed_elsewhere = $derived.by(() => {
		const current = versions_query?.current;
		if (!current || reloading_after_save) return [];
		if (!current.versions) return [loaded_document_id];
		if (translation_mode) {
			return current.translation_revision !== translation_revision ? [loaded_document_id] : [];
		}
		return Object.keys({ ...versions, ...current.versions }).filter(
			(id) => versions?.[id] !== current.versions?.[id]
		);
	});

	/** The page as loaded, as the session holds it, to tell what an edit changed. */
	let loaded_json = $derived.by(() => {
		const doc_json = initial_doc_json;
		return untrack(() => create_session(JSON.parse(doc_json), app).to_json());
	});

	// Set when a save is refused because the page changed since it was loaded.
	let save_conflict = $state(false);

	// Someone else saved the page, or a document this edit changed: it can no longer be saved.
	let outdated = $derived(
		editable &&
			(save_conflict ||
				(changed_elsewhere.length > 0 &&
					(translation_mode ||
						changed_elsewhere.includes(loaded_document_id) ||
						changed_documents(loaded_json, session.to_json()).some((id) =>
							changed_elsewhere.includes(id)
						))))
	);

	// Another tab started editing this page first, so this one should wait or move over there.
	let editing_elsewhere = $derived(
		editable && !outdated && !!versions_query?.current?.editing_elsewhere
	);

	/** Shows the page as saved now, leaving edit mode and dropping unsaved changes. */
	async function load_latest() {
		save_conflict = false;
		session.selection = null;
		editable = false;
		await refreshAll();
		// Reset explicitly in case the reloaded document serializes identically; a deleted page
		// reloads as an error page, with no document.
		if (initial_doc_json) session = create_session(JSON.parse(initial_doc_json), app);
	}

	$effect(() => {
		loaded_document_id;
		if (is_new) {
			editable = true;
		}
	});

	$effect(() => {
		return () => {
			clear_mobile_overscroll_timeout();
		};
	});
</script>

<svelte:window
	onkeydown={key_mapper.handle_keydown.bind(key_mapper)}
	onscroll={handle_mobile_overscroll_check}
	ontouchstart={handle_mobile_touchstart}
	ontouchmove={handle_mobile_overscroll_check}
	ontouchend={handle_mobile_touchend}
	ontouchcancel={handle_mobile_touchend}
/>

<div class="antialiased" bind:this={app_el}>
	<Toolbar bind:this={toolbar_ref} {session} {app_commands} {editable} {focus_canvas} />

	<Svedit {session} bind:editable bind:this={svedit_ref} path={[session.doc.document_id]} />

	<SaveProgressModal
		visible={save_progress_visible}
		message={save_progress_message}
		done={save_progress_done}
		progress={save_progress_percent}
	/>
	{#if url_change}
		<!-- Loaded only when a save asks for a URL. -->
		{@const UrlChangeDialog = (await import('./UrlChangeDialog.svelte')).default}
		<UrlChangeDialog
			change={url_change}
			onanswer={answer_url_change}
			onclose={() => (url_change = null)}
		/>
	{/if}
	{#if new_page_dialog_open}
		<!-- Loaded only when New page offers templates. -->
		{@const NewPageDialog = (await import('./NewPageDialog.svelte')).default}
		<NewPageDialog
			templates={page.data.page_templates}
			onclose={() => (new_page_dialog_open = false)}
		/>
	{/if}
	{#if !editable && changed_elsewhere.length > 0}
		<!-- Loaded only when the page changed elsewhere. -->
		{@const PageUpdateNotice = (await import('./PageUpdateNotice.svelte')).default}
		<PageUpdateNotice onload={load_latest} />
	{/if}
</div>
