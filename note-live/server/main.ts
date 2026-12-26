/**
 * 「생각 노트」: one small server on 127.0.0.1, reached through `tailscale serve`. It shows one file
 * as it is changed and writes nowhere but in the folder of the notes. No AI in here.
 */

import { readFileSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { refuse, SAFE_HEADERS, type Who } from "../../web/server/auth.ts";
import type { Card, State } from "../shared/api.ts";
import { bodyOf, count, isEmpty, linkOf, NO_TITLE, readNote, viewOf } from "../shared/outline.ts";
import { Changed, Folder, goesOn, revOf } from "./folder.ts";
import { before, loadVersions, saveVersions, saw } from "./history.ts";
import { type Hide, Studio } from "./picture.ts";
import { Watch } from "./watch.ts";

interface Config extends Who {
	folder: string;
	port: number;
	data: string;
	/** The Higgsfield command, and the words that are replaced before anything is sent to it. */
	higgsfield?: string;
	claude?: string;
	hide?: Hide;
}
class Answer extends Error {
	readonly status: number;
	readonly body: unknown;
	constructor(status: number, body: unknown) {
		super(String(status));
		this.status = status;
		this.body = body;
	}
}

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(process.env.NOTE_LIVE_CONFIG ?? join(here, "config.json"), "utf8")) as Config;
if (!config.owner || !config.origin || !config.folder || !config.port) throw new Error("config.json: owner, origin, folder, port are needed");
await mkdir(config.data, { recursive: true, mode: 0o700 });

const folder = new Folder(config.folder, config.data);
const historyFile = join(config.data, "history.json");
let versions = await loadVersions(historyFile);

const lines = new Set<ServerResponse>();
const watch = new Watch(folder, async (text) => {
	if (text !== null && text.trim()) {
		const v = saw(versions, text);
		if (v !== versions) {
			versions = v;
			await saveVersions(historyFile, v).catch(() => console.error("history not saved"));
		}
	}
	if (text?.trim() && isEmpty(text) && linkOf(text)) await folder.untie().catch(() => undefined);
	const s = `event: state\ndata: ${JSON.stringify(state())}\n\n`;
	for (const l of lines) l.write(s);
});
function state(): State {
	const was = before(versions, watch.text);
	return { text: watch.text, rev: revOf(watch.text), canUndo: was !== null, canRedo: versions.undone.length > 0, at: watch.at };
}
const studio = new Studio({
	data: config.data,
	command: config.higgsfield ?? join(here, "hf/node_modules/.bin/higgsfield"),
	login: config.higgsfield ? "" : join(homedir(), ".config/higgsfield/config.json"),
	claude: config.claude ?? join(homedir(), ".local/bin/claude"),
	font: join(here, "public/nanum-pen.woff2"),
	hide: config.hide,
	past: () => [...versions.past, ...versions.undone],
	changed: () => {
		for (const l of lines) l.write("event: picture\ndata: 1\n\n");
	},
});
await watch.start();
// "beat" and not a comment: the page has to notice a line that went dead
setInterval(() => {
	for (const l of lines) l.write("event: beat\ndata: 1\n\n");
}, 8000);

function events(req: IncomingMessage, res: ServerResponse): void {
	if (lines.size >= 24) throw new Answer(429, { error: "busy" });
	res.writeHead(200, { ...HEADERS, "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
	res.write(`retry: 1500\nevent: state\ndata: ${JSON.stringify(state())}\n\n`);
	lines.add(res);
	req.on("close", () => lines.delete(res));
}

const HEADERS = { ...SAFE_HEADERS, "content-security-policy": SAFE_HEADERS["content-security-policy"].replace(/img-src [^;]*/, "img-src 'self' data:") };
const FILES: Record<string, string> = Object.fromEntries(
	["app.js", "app.css", "sw.js", "manifest.webmanifest", "favicon.ico", "favicon-96.png", "icon-180.png", "icon-192.png", "icon-512.png", "nanum-pen.woff2"].map((f) => [`/${f}`, f]),
);
FILES["/"] = "index.html";
// a phone keeps an icon by its address: when the picture changes, give it a new name here
for (const [as, f] of [["pencil-96", "favicon-96"], ["pencil-192", "icon-192"], ["pencil-512", "icon-512"], ["apple-touch-icon", "icon-180"], ["apple-touch-icon-precomposed", "icon-180"]]) FILES[`/${as}.png`] = `${f}.png`;
const TYPES: Record<string, string> = { ico: "image/x-icon", html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", webmanifest: "application/manifest+json", png: "image/png", woff2: "font/woff2" };

const MOST = 400_000;
async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
	const parts: Buffer[] = [];
	let n = 0;
	for await (const p of req as AsyncIterable<Buffer>) {
		if ((n += p.length) > MOST) throw new Answer(413, { error: "big" });
		parts.push(p);
	}
	try {
		const o: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
		if (o && typeof o === "object" && !Array.isArray(o)) return o as Record<string, unknown>;
	} catch {
		// said below
	}
	throw new Answer(400, { error: "json" });
}
const word = (v: unknown, most: number): string => {
	if (typeof v !== "string" || v.length > most) throw new Answer(400, { error: "field" });
	return v;
};
const known = async (v: unknown): Promise<string> => {
	const name = word(v, 300);
	if (!(await folder.list()).some((k) => k.name === name)) throw new Answer(404, { error: "none" });
	return name;
};
/** What was written is read back at once, so that the one who wrote does not wait for the watcher. */
const seen = async (extra: object = {}): Promise<object> => {
	await watch.look();
	return { ...state(), ...extra };
};

/** What a card says of its note; a kept file is read again only when it changed. */
type Said = { text: string; title: string; branches: string[]; count: number };
const cards = new Map<string, { at: number; said: Said }>();
function saidIn(text: string): Said {
	const n = readNote(text);
	return { text, title: n.title === NO_TITLE ? "" : n.title, branches: n.items.slice(0, 6).map((i) => i.text), count: count(n.items) };
}
async function home(): Promise<Card[]> {
	const find = await studio.finder();
	const card = (name: string, day: string, s: Said): Card => ({ name, day, title: s.title, branches: s.branches, count: s.count, picture: s.count ? (find(s.text)[0] ?? null) : null });
	const now = watch.text ?? "";
	const out = [card("", /^\s*updated:\s*(\d{4}-\d{2}-\d{2})/m.exec(now)?.[1] ?? "", saidIn(now))];
	const kept = await folder.list();
	for (const name of cards.keys()) if (!kept.some((k) => k.name === name)) cards.delete(name);
	const read = await Promise.all(
		kept.map(async (k) => {
			const had = cards.get(k.name);
			if (had?.at === k.at) return { k, said: had.said };
			const text = await folder.readKept(k.name).catch(() => null);
			if (text === null) return null;
			const said = saidIn(text);
			cards.set(k.name, { at: k.at, said });
			return { k, said };
		}),
	);
	for (const r of read) {
		// one note, one card: not the file the running note goes on from, nor one with the same words
		if (!r || bodyOf(r.said.text) === bodyOf(now) || goesOn(now, r.k.name, r.said.text)) continue;
		const m = /^(\d{4}-\d{2}-\d{2}) (.*)$/.exec(r.k.title);
		out.push({ ...card(r.k.name, m?.[1] ?? "", r.said), title: r.said.title || (m?.[2] ?? r.k.title) });
	}
	return out;
}

const posts: Record<string, (b: Record<string, unknown>) => Promise<object>> = {
	"/api/write": async (b) => {
		const text = word(b.text, MOST);
		if (!text.trim()) throw new Answer(400, { error: "empty" });
		await folder.write(text, word(b.base, 64));
		return seen();
	},
	"/api/view": async (b) => {
		await folder.view(viewOf(word(b.view, 20)));
		return seen();
	},
	"/api/undo": async (b) => {
		await watch.look();
		if (word(b.base, 64) !== revOf(watch.text)) throw new Changed(watch.text);
		await folder.back(versions);
		return seen();
	},
	"/api/redo": async () => {
		await watch.look();
		await folder.redo(versions);
		return seen();
	},
	"/api/keep": async (b) => {
		// a text of the phone's own (what it could not put into the note), or the note
		const kept = b.text === undefined ? await folder.keep() : await folder.aside(word(b.text, MOST));
		if (!kept) throw new Answer(400, { error: "empty" });
		return seen({ kept });
	},
	"/api/picture": async (b) => {
		await watch.look();
		// a kept note does not change under the hand; the running one may have
		const text = b.name ? await folder.readKept(await known(b.name)) : watch.text;
		if (text === null || (!b.name && word(b.base, 64) !== revOf(text))) throw new Changed(text);
		const now = await studio.state(text);
		const how = b.how === "code" ? "code" : "higgsfield";
		if (!(how === "code" ? now.code : now.ready)) throw new Answer(503, { error: "login" });
		if (!studio.start(text, how)) throw new Answer(400, { error: "busy, empty or too long" });
		return seen();
	},
	"/api/new": async (b) => seen(await folder.fresh(word(b.title, 200))),
	"/api/open": async (b) => seen(await folder.open(await known(b.name))),
};

function send(res: ServerResponse, status: number, out: Buffer | string, head: Record<string, string>): void {
	res.writeHead(status, { ...HEADERS, ...head, "content-length": String(Buffer.byteLength(out)) });
	res.end(res.req.method === "HEAD" ? undefined : out);
}
const json = (res: ServerResponse, status: number, v: unknown) => send(res, status, JSON.stringify(v), { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
	const url = new URL(req.url ?? "/", "http://x");
	const path = url.pathname;
	const why = refuse(req.method ?? "", req.headers, config);
	if (why) {
		console.warn(`403 ${why}`);
		return send(res, 403, "403\n", { "content-type": "text/plain", "cache-control": "no-store" });
	}
	if (req.method === "POST") {
		if (!Object.hasOwn(posts, path)) throw new Answer(404, { error: "none" });
		return json(res, 200, await posts[path](await body(req)));
	}
	if (path === "/api/events" && req.method === "GET") return events(req, res);
	if (path === "/api/state") return json(res, 200, await seen());
	if (path === "/api/home") return json(res, 200, { cards: await home() });
	if (path === "/api/picture") return json(res, 200, await studio.state(url.searchParams.get("name") ? await folder.readKept(await known(url.searchParams.get("name"))) : watch.text));
	if (path.startsWith("/picture/")) {
		const bytes = await studio.read(path.slice(9));
		if (!bytes) throw new Answer(404, { error: "none" });
		return send(res, 200, bytes, { "content-type": path.endsWith(".svg") ? "image/svg+xml" : "image/jpeg", "cache-control": "private, max-age=86400" });
	}
	if (path === "/api/list") return json(res, 200, { notes: await folder.list() });
	if (path === "/api/kept") return json(res, 200, { text: await folder.readKept(await known(url.searchParams.get("name"))) });
	if (!Object.hasOwn(FILES, path)) throw new Answer(404, { error: "none" });
	const name = FILES[path];
	send(res, 200, await readFile(join(here, "public", name)), { "content-type": TYPES[name.split(".").pop()!], "cache-control": name.endsWith(".woff2") ? "private, max-age=31536000, immutable" : "no-cache" });
}

const server = createServer((req, res) => {
	handle(req, res).catch((e: unknown) => {
		if (res.headersSent) return void res.end();
		if (e instanceof Answer) return json(res, e.status, e.body);
		if (e instanceof Changed) return json(res, 409, { error: "changed" });
		// the route and the kind of failure; no text, no name, no address
		console.error(`500 ${(req.url ?? "").split("?")[0].slice(0, 30)} ${(e as NodeJS.ErrnoException)?.code ?? (e as Error)?.name ?? ""}`);
		json(res, 500, { error: "failed" });
	});
});
server.listen(config.port, "127.0.0.1", () => console.log(`note-live on 127.0.0.1:${config.port}`));
for (const sig of ["SIGTERM", "SIGINT"] as const)
	process.on(sig, () => {
		for (const l of lines) l.end();
		server.close(() => process.exit(0));
		setTimeout(() => process.exit(0), 1000).unref();
	});
