import { collect_asset_ids, translation_payloads } from '../asset_references.js';
import type { Backend } from './backend.js';

/**
 * Delete every translation in one language, as one atomic step. Uploads only
 * they used start their grace period. Returns how many documents had one.
 */
export async function purge_language(backend: Backend, language: string): Promise<number> {
	if (Intl.getCanonicalLocales(language)[0] !== language)
		throw new Error('Use a canonical language tag, e.g. es or pt-BR');
	const used_assets = async () =>
		new Set((await backend.list_asset_refs()).flatMap(({ asset_ids }) => asset_ids));
	let purged = 0;
	// Not a migration, but the way to make reads and writes one step.
	await backend.migrate(async () => {
		const used_before = await used_assets();
		const translations = await backend.list_translations({ language });
		const asset_refs = [];
		for (const { document_id } of translations) {
			const document = await backend.get_document(document_id);
			const kept = (await backend.list_translations({ document_ids: [document_id] }))
				.filter((translation) => translation.language !== language)
				.flatMap(({ value }) => [...translation_payloads(JSON.parse(value))]);
			const asset_ids = document ? collect_asset_ids([document.data, ...kept]) : [];
			asset_refs.push({ document_id, asset_ids: [...asset_ids] });
		}
		const expect = { documents: {}, translations: [] };
		await backend.save_translations({ expect, put: [], delete: translations, asset_refs });
		const used = await used_assets();
		for (const asset_id of used_before)
			if (!used.has(asset_id)) await backend.touch_asset(asset_id);
		purged = translations.length;
	});
	return purged;
}
