/**
 * 「아침 시작」 on the phone: one small server on 127.0.0.1, reached through `tailscale serve`.
 * Every route is listed here; there is none that takes just any file, address or prompt.
 */

import { readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { TFile } from "./obsidian.ts";
import { addAsk, type Ask, keyParts, MAX_ANSWER, MAX_QUESTION, mergeAsks, sentToWiki } from "../../src/morning/ask.ts";
import { aladinItemUrl, aladinSearchUrl } from "../../src/morning/aladin.ts";
import { bookInfo, googleUrl, openLibraryUrl } from "../../src/morning/book-info.ts";
import { dateOf, type MorningDay, planOf } from "../../src/morning/model.ts";
import { entryLines, readRecordLine } from "../../src/morning/do-model.ts";
import { asideRead, asideSearch } from "../../src/morning/web-run.ts";
import { addDays } from "../../src/parser.ts";
import { REGISTRY_FILE } from "../../src/morning/listen-model.ts";
import { cleanFolder } from "../../src/settings.ts";
import { parseVisionBoard, visionPath } from "../../src/vision/model.ts";
import type { Boot, Prefs, Save } from "../shared/api.ts";
import { Ai, Busy, MOST_PROMPT } from "./ai.ts";
import { refuse, SAFE_HEADERS, type Who } from "./auth.ts";
import { Changed, cleanPath, Disk } from "./disk.ts";
import { heardDays, withHeard } from "./heard.ts";
import { INBOX_FILE, MOST_SAID, oneLine, saidList, withSaid } from "./inbox.ts";
import { Media, mediaKey, Missing } from "./media.ts";
import { Notes } from "./notes.ts";
import { PluginSide } from "./plugin.ts";
import { Store } from "./state.ts";
import { Refused, Steps } from "./steps.ts";

interface Config extends Who {
	vault: string;
	port: number;
	/** State and cache of the web. */
	data: string;
	/** The file with the Claude token; "" = the login of `claude` itself. */
	token: string;
	/** AI calls a day. */
	aiDaily?: number;
}

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(process.env.MORNING_WEB_CONFIG ?? join(here, "config.json"), "utf8")) as Config;
if (!config.owner || !config.origin || !config.vault || !config.port) throw new Error("config.json: owner, origin, vault, port are needed");

const plugin = new PluginSide(config.vault);
const disk = new Disk(config.vault);
const store = new Store(join(config.data, "state.json"));
await store.load();
const media = new Media(join(config.data, "cache"));
const notes = new Notes(disk);
const ai = new Ai(config.token);
const AI_DAILY = config.aiDaily ?? 80;
const LOOK_DAILY = 80;

let flywheelRoot = "12 Flywheel";
const steps = new Steps(
	disk,
	() => flywheelRoot,
	{
		get(date, path) {
			// the web's own words, and the entry Obsidian had when the web's day began from it
			const b = store.began(date)?.read;
			return [...store.wrote(date, path), ...(b ? [entryLines(b, date).join("\n"), readRecordLine(b)] : [])];
		},
		set: (date, path, text) => store.setWrote(date, path, text),
	},
	async (folder) => {
		const rows = await readdir(join(config.vault, folder), { withFileTypes: true }).catch(() => []);
		return rows.filter((r) => r.isFile() && r.name.endsWith(".md") && !r.name.startsWith(".")).map((r) => `${folder}/${r.name.normalize("NFC")}`);
	},
);

class Answer extends Error {
	readonly status: number;
	readonly body: unknown;
	constructor(status: number, body: unknown) {
		super(String(status));
		this.status = status;
		this.body = body;
	}
}
const today = () => dateOf(new Date());
/** A day the phone may be on: this one, or the one beside it (past midnight, another time zone). */
function dayOf(v: unknown): string {
	const t = today();
	if (typeof v === "string" && [addDays(t, -1), t, addDays(t, 1)].includes(v)) return v;
	throw new Answer(400, { error: "day" });
}
const text = (v: unknown, most: number): string => {
	if (typeof v !== "string" || v.length > most) throw new Answer(400, { error: "text" });
	return v;
};
const obj = (v: unknown): Record<string, unknown> => {
	if (!v || typeof v !== "object" || Array.isArray(v)) throw new Answer(400, { error: "body" });
	return v as Record<string, unknown>;
};
async function settings() {
	const s = await plugin.load();
	flywheelRoot = cleanFolder(s.flywheelPath) || "12 Flywheel";
	return s;
}

// ───────── 받은 표현 · 들은 교재 ─────────

/** A change made again from what is there, when Obsidian or the sync wrote in between. */
async function changeAgain(path: string, fn: (now: string | null) => string | null): Promise<void> {
	for (let i = 0; ; i++) {
		try {
			await disk.change(path, fn);
			return;
		} catch (e) {
			if (!(e instanceof Changed) || i >= 4) throw e;
		}
	}
}
async function inboxPath(): Promise<string> {
	await settings();
	return `${(await steps.englishFolder()) || `${flywheelRoot}/영어 공부`}/${INBOX_FILE}`;
}
async function listPath(): Promise<string> {
	await settings();
	const folder = await steps.englishFolder();
	return folder ? `${folder}/${REGISTRY_FILE}` : "";
}
const heardNow = async (): Promise<Record<string, string>> => {
	const path = await listPath();
	return heardDays(path ? await disk.read(path) : null);
};
/** `say`: what the shortcut reads out. */
const no = (error: string, say: string) => new Answer(400, { ok: false, error, say });

async function takeSaid(raw: unknown): Promise<unknown> {
	const said = typeof raw === "string" ? oneLine(raw) : "";
	if (!said) throw no("empty", "적은 말이 없어요.");
	if (said.length > MOST_SAID) throw no("long", `너무 길어요. ${MOST_SAID}자까지 받아요.`);
	const path = await inboxPath();
	let count = 0;
	let already = false;
	await changeAgain(path, (before) => {
		const now = new Date();
		const x = withSaid(before, said, dateOf(now), now.toTimeString().slice(0, 5));
		({ count, already } = x);
		return x.text;
	});
	return { ok: true, count, ...(already ? { already } : {}), say: `${already ? "이미 있어요." : "받았어요."} 지금 ${count}개 쌓였어요.` };
}

async function heard(b: Record<string, unknown>): Promise<unknown> {
	const id = typeof b.id === "string" && /^[\w-]{11}$/.test(b.id) ? b.id : "";
	if (!id) throw new Answer(400, { ok: false, error: "id" });
	const day = b.date === undefined ? today() : b.date;
	if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) !== day) throw new Answer(400, { ok: false, error: "date" });
	const path = await listPath();
	let at: string | null = null;
	let found = false;
	if (path)
		await changeAgain(path, (before) => {
			const x = before === null ? null : withHeard(before, id, b.off === true ? null : day);
			found = !!x;
			at = x?.heard ?? null;
			return x?.text ?? null;
		});
	if (!found) throw new Answer(404, { ok: false, error: "none" });
	return { ok: true, heard: at };
}

// ───────── the routes ─────────

async function boot(date: string): Promise<Boot> {
	await settings();
	const [web, days] = await Promise.all([plugin.forWeb(), plugin.days()]);
	const s = await plugin.load();
	const [files, wikis, day] = await Promise.all([steps.files(date), notes.wikis(s), store.day(date, days[date])]);
	const all = store.days(days);
	delete all[date];
	const asks = store.asks();
	return { settings: { ...web, morning: store.apply(web.morning) }, days: all, today: day, asks: asks.date === date ? asks : { date, list: [] }, wikis, files, canAsk: true, heard: await heardNow() };
}

async function vision(link: string): Promise<{ body: Buffer; type: string }> {
	const s = await settings();
	const board = await disk.read(visionPath(s.visionBoardPath));
	// only a picture the board itself names
	if (!parseVisionBoard(board).cards.some((c) => c.image === link)) throw new Answer(404, { error: "none" });
	const f = plugin.app.metadataCache.getFirstLinkpathDest(link, visionPath(s.visionBoardPath));
	if (!(f instanceof TFile) || !cleanPath(f.path) || !/\.(jpe?g|png|webp|gif|heic|avif)$/i.test(f.path)) throw new Answer(404, { error: "none" });
	const at = await stat(f.real);
	return media.photo(f.real, `${f.path}|${at.mtimeMs}|${at.size}`);
}

/** Pages a search gave back, the only ones that may be read. */
const found = new Set<string>();
let looking = false;
const looks = { date: "", n: 0 };
async function look<T>(go: () => Promise<T>): Promise<T> {
	if (looking) throw new Answer(429, { error: "busy" });
	if (looks.date !== today()) Object.assign(looks, { date: today(), n: 0 });
	if (looks.n++ >= LOOK_DAILY) throw new Answer(429, { error: "daily" });
	looking = true;
	try {
		return await go();
	} catch (e) {
		if (e instanceof Answer) throw e;
		throw new Answer(502, { error: "web" });
	} finally {
		looking = false;
	}
}
async function callAi(): Promise<void> {
	if (!(await store.aiCall(today(), AI_DAILY))) throw new Answer(429, { error: "daily" });
}

let bookCalls: number[] = [];
async function books(from: string, title: string): Promise<unknown> {
	const now = Date.now();
	bookCalls = bookCalls.filter((t) => now - t < 60_000);
	if (bookCalls.push(now) > 20) throw new Answer(429, { error: "busy" });
	const url = from === "google" ? googleUrl(title) : from === "openlibrary" ? openLibraryUrl(title) : from === "aladin" ? aladinSearchUrl(title) : from === "aladin-item" && /^\d{1,12}$/.test(title) ? aladinItemUrl(title) : "";
	if (!url || !title.trim()) throw new Answer(400, { error: "title" });
	const r = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { "user-agent": "morning-web" } }).catch(() => null);
	if (!r?.ok) throw new Answer(502, { error: "books" });
	return from.startsWith("aladin") ? { html: (await r.text()).slice(0, 2_000_000) } : r.json();
}

function prefsOf(v: Record<string, unknown>): Prefs {
	const out: Prefs = {};
	if (v.readTitle !== undefined) out.readTitle = text(v.readTitle, 120);
	if (v.readBook !== undefined) out.readBook = v.readBook === null ? null : bookInfo(v.readBook);
	if (v.askWiki !== undefined) out.askWiki = text(v.askWiki, 120);
	if (Array.isArray(v.heard)) out.heard = v.heard.filter((x): x is string => typeof x === "string" && /^[\w-]{11}$/.test(x)).slice(-500);
	return out;
}

type Handler = (req: IncomingMessage, q: URLSearchParams, res: ServerResponse) => Promise<unknown>;
const gets: Record<string, Handler> = {
	"/api/boot": (_r, q) => boot(dayOf(q.get("date"))),
	"/api/morning": (_r, q) => plugin.morning(dayOf(q.get("date"))),
	"/api/files": async (_r, q) => (await settings(), { files: await steps.files(dayOf(q.get("date"))), heard: await heardNow() }),
	"/api/say": async () => {
		const items = saidList(await disk.read(await inboxPath()));
		return { ok: true, count: items.length, items };
	},
	"/api/books": (_r, q) => books(q.get("from") ?? "", text(q.get("title"), 200)),
};
const posts: Record<string, (b: Record<string, unknown>, res: ServerResponse) => Promise<unknown>> = {
	"/api/say": (b) => takeSaid(b.text),
	"/api/listen/heard": heard,
	"/api/read": async (b) => {
		await settings();
		return { text: await steps.one(text(b.path, 600), dayOf(b.date)) };
	},
	"/api/save": async (b) => {
		await settings();
		dayOf(b.date);
		try {
			return { text: await steps.save(b as unknown as Save) };
		} catch (e) {
			if (e instanceof Changed) throw new Answer(409, { text: e.now });
			throw e;
		}
	},
	"/api/day": async (b) => {
		const date = dayOf(b.date);
		const day = obj(b.day) as unknown as MorningDay;
		obj(day.log);
		const began = store.peek(date) ? undefined : (await plugin.days())[date];
		const rev = await store.setDay(date, Number(b.rev), day, today(), began);
		if (rev === false) throw new Answer(409, await store.day(date, undefined));
		return { rev };
	},
	"/api/prefs": async (b) => {
		await store.setPrefs(prefsOf(b), (await plugin.forWeb()).morning);
		return {};
	},
	"/api/asks": async (b) => {
		const date = dayOf(b.date);
		// as the plugin keeps them: made whole, and no longer than an answer is
		const x = mergeAsks({ date, list: [obj(b.ask)] }).list[0];
		if (!x || x.q.length > MAX_QUESTION * 2 || x.a.length > MAX_ANSWER * 2) throw new Answer(400, { error: "ask" });
		const ask: Ask = { ...x };
		delete ask.wiki;
		const next = addAsk(store.asks(), date, ask);
		await store.setAsks(next);
		if (!ask.cut) await notes.asks(await settings(), date, keyParts(ask.key).kind, next.list);
		return {};
	},
	"/api/wiki": async (b) => {
		const date = dayOf(b.date);
		const s = await settings();
		const wiki = text(b.wiki, 120);
		const kept = store.asks();
		const x = kept.date === date ? kept.list.find((a) => a.key === b.key && a.q === b.q && a.at === b.at) : undefined;
		if (!x || x.cut || x.wiki || !(await notes.wikis(s)).includes(wiki)) throw new Answer(400, { error: "wiki" });
		const path = await notes.toWiki(s, date, x, wiki);
		const next = sentToWiki(kept, x, path);
		await store.setAsks(next);
		await store.setPrefs({ askWiki: wiki }, (await plugin.forWeb()).morning);
		await notes.asks(s, date, keyParts(x.key).kind, next.list).catch(() => undefined);
		return { path };
	},
	"/api/record": async (b) => {
		const date = dayOf(b.date);
		const s = await settings();
		const web = await plugin.forWeb();
		if (!web.morning.padOn) return { state: "off" };
		const day = store.peek(date);
		if (day) await notes.pad(s, date, day, planOf(web.morning, date, "all", day.later), today());
		return { state: "saved" };
	},
	"/api/ask": async (b, res) => {
		const prompt = text(b.prompt, MOST_PROMPT);
		await callAi();
		const stop = new AbortController();
		res.on("close", () => stop.abort());
		let begun = false;
		const line = (v: unknown) => {
			if (res.destroyed) return;
			if (!begun) res.writeHead(200, { ...SAFE_HEADERS, "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
			begun = true;
			res.write(`${JSON.stringify(v)}\n`);
		};
		let sent = 0;
		try {
			const all = await ai.ask(await settings(), b.web === true, prompt, (t) => {
				// a few times a second is enough
				if (Date.now() - sent < 150) return;
				sent = Date.now();
				line({ text: t });
			}, stop.signal);
			line({ text: all, end: true });
		} catch (e) {
			if (e instanceof Busy && !begun) throw new Answer(429, { error: "busy" });
			console.error("ask failed");
			line({ error: e instanceof Busy ? "busy" : "failed" });
		}
		res.end();
		return undefined;
	},
	"/api/check": async (b, res) => {
		const list = (v: unknown, n: number) => (Array.isArray(v) && v.length <= n ? v.map((x) => text(x, 1000)) : (() => { throw new Answer(400, { error: "list" }); })());
		const sentences = list(b.sentences, 3);
		if (!sentences.length) throw new Answer(400, { error: "list" });
		await callAi();
		const stop = new AbortController();
		res.on("close", () => stop.abort());
		return { items: await ai.check(await settings(), sentences, list(b.use, 20), stop.signal) };
	},
	"/api/search": async (b) => {
		const hits = await look(() => asideSearch(text(b.query, 200)));
		for (const h of hits) found.add(h.url);
		return { hits };
	},
	"/api/page": async (b) => {
		const url = text(b.url, 2000);
		if (!found.has(url)) throw new Answer(400, { error: "page" });
		return { text: await look(() => asideRead(url)) };
	},
};

const FILES: Record<string, string> = {
	"/": "index.html",
	"/app.js": "app.js",
	"/app.css": "app.css",
	"/sw.js": "sw.js",
	"/manifest.webmanifest": "manifest.webmanifest",
	"/favicon.ico": "favicon.ico",
	"/favicon-96.png": "favicon-96.png",
	"/icon-180.png": "icon-180.png",
	"/icon-192.png": "icon-192.png",
	"/icon-512.png": "icon-512.png",
};
const TYPES: Record<string, string> = { ico: "image/x-icon", html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", webmanifest: "application/manifest+json", png: "image/png" };

function send(res: ServerResponse, req: IncomingMessage, status: number, body: Buffer | string, head: Record<string, string>): void {
	let out = typeof body === "string" ? Buffer.from(body) : body;
	const h: Record<string, string> = { ...SAFE_HEADERS, ...head };
	if (out.length > 1500 && /^(text|application\/(json|manifest))/.test(head["content-type"] ?? "") && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) {
		out = gzipSync(out, { level: 5 });
		h["content-encoding"] = "gzip";
		h.vary = "accept-encoding";
	}
	h["content-length"] = String(out.length);
	res.writeHead(status, h);
	res.end(req.method === "HEAD" ? undefined : out);
}
const json = (res: ServerResponse, req: IncomingMessage, status: number, v: unknown) => send(res, req, status, JSON.stringify(v ?? {}), { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });

const MOST_BODY = 4_000_000;
/** `plain`: a body sent as `text/plain` is the text itself. */
async function body(req: IncomingMessage, plain = false): Promise<Record<string, unknown>> {
	const parts: Buffer[] = [];
	let n = 0;
	for await (const p of req as AsyncIterable<Buffer>) {
		if ((n += p.length) > MOST_BODY) throw new Answer(413, { error: "big" });
		parts.push(p);
	}
	if (plain && /^text\/plain\b/.test(String(req.headers["content-type"] ?? ""))) return { text: Buffer.concat(parts).toString("utf8") };
	try {
		return obj(JSON.parse(Buffer.concat(parts).toString("utf8")));
	} catch (e) {
		throw e instanceof Answer ? e : new Answer(400, { error: "json" });
	}
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
	const url = new URL(req.url ?? "/", "http://x");
	const path = url.pathname;
	const plain = path === "/api/say";
	const why = refuse(req.method ?? "", req.headers, config, plain);
	if (why) {
		console.warn(`403 ${why}`);
		return send(res, req, 403, "403\n", { "content-type": "text/plain", "cache-control": "no-store" });
	}
	if (req.method === "POST") {
		const go = posts[path];
		if (!go) throw new Answer(404, { error: "none" });
		const out = await go(await body(req, plain), res);
		if (!res.headersSent) json(res, req, 200, out);
		return;
	}
	if (Object.hasOwn(FILES, path)) {
		const name = FILES[path];
		return send(res, req, 200, await readFile(join(here, "public", name)), { "content-type": TYPES[name.split(".").pop()!], "cache-control": "no-cache" });
	}
	if (path.startsWith("/media/") || path.startsWith("/vision/")) {
		let name = "";
		try {
			name = decodeURIComponent(path.slice(path.indexOf("/", 1) + 1));
		} catch {
			throw new Answer(400, { error: "name" });
		}
		if (path.startsWith("/media/") && !mediaKey(name)) throw new Answer(404, { error: "none" });
		const s = await settings();
		const x = path.startsWith("/vision/") ? await vision(name) : await media.get(s.studio.s3Bucket.trim(), s.studio.s3Region.trim(), name);
		return send(res, req, 200, x.body, { "content-type": x.type, "cache-control": "private, max-age=604800" });
	}
	if (!Object.hasOwn(gets, path)) throw new Answer(404, { error: "none" });
	json(res, req, 200, await gets[path](req, url.searchParams, res));
}

const server = createServer((req, res) => {
	handle(req, res).catch((e: unknown) => {
		if (res.headersSent) return void res.end();
		if (e instanceof Answer) return json(res, req, e.status, e.body);
		if (e instanceof Missing) return json(res, req, 404, { error: "none" });
		if (e instanceof Refused) {
			console.warn(`400 ${e.message}`);
			return json(res, req, 400, { error: "refused" });
		}
		if (e instanceof Busy) return json(res, req, 429, { error: "busy" });
		// the route and the kind of failure; no path, no text, no address
		console.error(`500 ${(req.url ?? "").split("?")[0].split("/").slice(0, 3).join("/").slice(0, 40)} ${(e as NodeJS.ErrnoException)?.code ?? (e as Error)?.name ?? ""}`);
		json(res, req, 500, { error: "failed" });
	});
});
server.requestTimeout = 60_000;
server.listen(config.port, "127.0.0.1", () => console.log(`morning-web on 127.0.0.1:${(server.address() as { port: number }).port}`));
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => server.close(() => process.exit(0)) && setTimeout(() => process.exit(0), 1500).unref());
