// The entry of the Cloudflare build, copied next to the server by cloudflare-adapter.js. One
// Durable Object runs the whole site, like the one process elsewhere: its SQLite database holds
// the content and uploads, and requests see each other's writes at once.
/* global FixedLengthStream */
import { DurableObject } from 'cloudflare:workers';
import { server } from './server.js';

export class Site extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env);
		// A restarted object may find the modules still loaded, so they look the storage up here.
		globalThis.site_storage = ctx.storage;
		// Migrates the site; requests wait until it is done.
		ctx.blockConcurrencyWhile(() => server.init({ env }));
	}

	async fetch(request) {
		const response = await server.respond(request, {
			getClientAddress: () => request.headers.get('cf-connecting-ip') ?? ''
		});
		// Workers send a Content-Length only for streams of a fixed length; Safari needs it for video.
		const length = response.headers.get('content-length');
		if (!length || !response.body) return response;
		const { readable, writable } = new FixedLengthStream(Number(length));
		// Fails when the visitor leaves early.
		response.body.pipeTo(writable).catch(() => {});
		return new Response(readable, response);
	}
}

export default {
	fetch: (request, env) => env.SITE.get(env.SITE.idFromName('site')).fetch(request)
};
