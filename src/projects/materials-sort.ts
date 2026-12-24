/**
 * 「참고자료」 → its place, by the user's own Claude Code or Codex (루미's engines, one question without tools).
 *
 * A file goes up first and its line is in the note, marked 「정리 전」 (`%%정리 전%%`). Then, one file at a time
 * in the whole app: read a part of it on this device, ask, check the answer (`./materials-places.ts`), and move the
 * line. The mark is the only record of what waits, so a phone can leave work for the Mac and a restart goes on
 * where it was. It goes away when the file is filed, moved by hand, cancelled or given up on (three tries): nothing is
 * asked again by itself after that. If anything fails, the file simply stays where it is.
 *
 * What was read, addresses and answers are never logged and never shown in an error.
 */

import { type App, FileSystemAdapter, Platform, TFile } from "obsidian";
import type { EngineId } from "../lumi/engines.ts";
import { isS3Ready, mimeOf, presignGet, privateSize } from "../studio/s3.ts";
import { orCancel } from "../studio/s3-multipart.ts";
import { obsidianFetch } from "../studio/settings.ts";
import type { ProjectsHost } from "./actions.ts";
import { changed, edit, type MaterialDeps, materialsState, realDeps, UNLOAD } from "./materials-actions.ts";
import { dropEmptyFolder, extOf, fileByAi, type Material, type MaterialLine, readFolders, readMaterials, setWaiting, undoAi } from "./materials.ts";
import type { MaterialsOwner } from "./materials-owner.ts";
import { isPlace, placeOf, readAnswer, type Shelves, settle, SORT_SYSTEM, type SortAnswer, sortPrompt } from "./materials-places.ts";
import { readAs, type Seen, seeFile, type SeenImage } from "./materials-text.ts";

export const MAX_TRIES = 3;
/** After a failure, a redraw of the screen does not ask again before this. */
const AGAIN_MS = 10 * 60_000;
/** One engine's time for one file. */
const ASK_MS = 90_000;
const READ_MS = 45_000;
/** A file that is only on S3 is not fetched above this. */
const FETCH_MAX = 25 * 1024 * 1024;

export interface Engine { engine: EngineId; path: string; model: string }

/** Replaced in tests: no real AI, network or screen there. */
export interface SortDeps extends MaterialDeps {
	/** Can this device run an engine at all (the desktop app)? */
	able(host: ProjectsHost): boolean;
	/** Installed engines, the one of 루미's settings first. */
	engines(host: ProjectsHost): Promise<Engine[]>;
	ask(e: Engine, prompt: string, image: SeenImage | undefined, signal: AbortSignal): Promise<string>;
	see(name: string, file: Blob): Promise<Seen>;
	fetch(url: string): Promise<{ status: number; body: ArrayBuffer }>;
	/** Rejects after `ms`, or never when the signal is aborted first. */
	limit(ms: number, signal: AbortSignal): Promise<never>;
}

async function askEngine(e: Engine, prompt: string, image: SeenImage | undefined, signal: AbortSignal): Promise<string> {
	const { runLumi } = await import("../lumi/engines.ts");
	let text = "";
	for await (const ev of runLumi(prompt, { ...e, vaultPath: "", instructions: SORT_SYSTEM, resume: null, signal, tools: { tools: [], call: async () => ({ text: "", isError: true }) }, plain: { image } })) {
		if (ev.type === "text") text = ev.text;
		else if (ev.type === "error") throw new Error("ai");
	}
	return text;
}

const real: SortDeps = {
	...realDeps,
	able: (host) => Platform.isDesktopApp && host.app.vault.adapter instanceof FileSystemAdapter,
	engines: async (host) => {
		const { findExecutable } = await import("../lumi/engines.ts");
		const s = host.settings;
		// Sorting is easy work: the small model, whatever 루미 talks with.
		const all: Engine[] = [
			{ engine: "claude", path: s.lumiClaudePath, model: "haiku" },
			{ engine: "codex", path: s.lumiCodexPath, model: s.lumiCodexModel },
		];
		if (s.lumiEngine === "codex") all.reverse();
		return all.filter((e) => findExecutable(e.engine, e.path));
	},
	ask: askEngine,
	see: (name, file) => seeFile(name, file, {
		pdf: async (n, data, pages) => (await import("../study/pdf.ts")).readPdf(n, data, pages),
		image: async (b) => (await import("../study/image.ts")).prepareImage(b, 1024),
	}),
	fetch: obsidianFetch,
	limit: (ms, signal) => new Promise((_, reject) => {
		const t = window.setTimeout(() => reject(new Error("timeout")), ms);
		signal.addEventListener("abort", () => window.clearTimeout(t), { once: true });
	}),
};

// ───────────────────────── state (this device, until the app closes) ─────────────────────────

export interface Sorted { key: string; name: string; /** "" = it stayed in no folder (업무함). */ to: string; why: string; /** The folder is new. */ made: boolean }
export interface SortState {
	/** Keys waiting here, the one being read first. */
	queue: string[];
	now: string;
	results: Sorted[];
	/** Key → when it failed. */
	failed: Map<string, number>;
	/** No Claude Code or Codex on this computer. */
	noEngine: boolean;
	stop: AbortController;
}
interface Desk { chain: Promise<unknown>; owners: Map<string, SortState>; files: Map<string, Blob> }
const desks = new WeakMap<App, Desk>();
function deskOf(app: App): Desk {
	let d = desks.get(app);
	if (!d) desks.set(app, (d = { chain: Promise.resolve(), owners: new Map(), files: new Map() }));
	return d;
}
export function sortState(host: ProjectsHost, key: string): SortState {
	const { owners } = deskOf(host.app);
	let s = owners.get(key);
	if (!s) owners.set(key, (s = { queue: [], now: "", results: [], failed: new Map(), noEngine: false, stop: new AbortController() }));
	return s;
}
const redraw = (host: ProjectsHost, o: MaterialsOwner) => changed(materialsState(host, o.key));

/** Starts are counted on this device, so a file that brings the app down is not read forever. */
const TRIES_KEY = "mylogs-materials-sort-tries";
function tries(app: App): Record<string, number> {
	const raw: unknown = app.loadLocalStorage(TRIES_KEY);
	return raw && typeof raw === "object" ? (raw as Record<string, number>) : {};
}
function setTries(app: App, key: string, n: number): void {
	const { [key]: _old, ...rest } = tries(app);
	if (n) rest[key] = n;
	app.saveLocalStorage(TRIES_KEY, Object.keys(rest).length ? rest : null);
}

export const autoSort = (host: ProjectsHost, o: MaterialsOwner): boolean => !o.readOnly && (o.side === "회사" ? host.settings.materialsAiWork : host.settings.materialsAiPersonal);
/** Can the AI run here (not: is it installed)? */
export const canSort = (host: ProjectsHost, deps: Partial<SortDeps> = {}): boolean => ({ ...real, ...deps }).able(host);

// ───────────────────────── one file ─────────────────────────

/** Folders a file can be put in: those of the note, and in a project the ones 작업실 has under its numbered places. */
export function foldersFor(host: ProjectsHost, o: MaterialsOwner, inNote: string[]): string[] {
	const folders = [...inNote];
	if (o.places) {
		const root = `${o.workDir}/`;
		for (const { path } of host.app.vault.getFiles()) {
			if (!path.startsWith(root)) continue;
			const [place, sub, file] = path.slice(root.length).split("/");
			if (file && !sub.startsWith(".")) folders.push(`${place}/${sub}`);
		}
	}
	return [...new Set(folders)].filter((f) => !o.places || placeOf(f));
}
const shelvesOf = (host: ProjectsHost, o: MaterialsOwner, text: string): Shelves => ({ places: o.places, folders: foldersFor(host, o, readFolders(text)), files: readMaterials(text).length });

/** The bytes: as they were dropped, else from S3. null = go by the name. */
async function bytesOf(host: ProjectsHost, m: Material, d: SortDeps): Promise<Blob | null> {
	const mine = deskOf(host.app).files.get(m.key);
	if (mine) return mine;
	if (!readAs(m.key)) return null;
	const c = { ...d.config(host), bucket: m.bucket };
	if (!isS3Ready(c)) return null;
	const size = await privateSize(c, d.send, m.key);
	if (!size || size > FETCH_MAX) return null;
	const r = await d.fetch(await presignGet(c, m.key, { expires: 300, now: d.now() }));
	return r.status === 200 ? new Blob([r.body], { type: mimeOf(m.key) }) : null;
}

/** With a time limit. The signal given to `job` is aborted when the user stops it or the time is over. */
async function within<T>(d: SortDeps, ms: number, signal: AbortSignal, job: (s: AbortSignal) => Promise<T>): Promise<T> {
	const own = new AbortController();
	const stop = () => own.abort();
	signal.addEventListener("abort", stop, { once: true });
	try {
		return await orCancel(signal, Promise.race([job(own.signal), d.limit(ms, own.signal)]));
	} finally {
		signal.removeEventListener("abort", stop);
		own.abort();
	}
}

async function decide(o: MaterialsOwner, m: Material, seen: Seen, shelves: Shelves, engines: Engine[], signal: AbortSignal, d: SortDeps): Promise<SortAnswer | null> {
	const fence = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
	const prompt = sortPrompt({ name: m.name, type: extOf(m.key), size: m.size, text: seen.text, image: !!seen.image, about: o.about, shelves, fence });
	for (const e of engines) {
		if (signal.aborted) return null;
		try {
			const a = readAnswer(await within(d, ASK_MS, signal, (s) => d.ask(e, prompt, seen.image, s)), o.places);
			if (a) return a;
		} catch {
			// The other engine, if there is one. The reason could quote the document: it is not kept.
		}
	}
	return null;
}

async function sortOne(host: ProjectsHost, o: MaterialsOwner, key: string, signal: AbortSignal, d: SortDeps): Promise<void> {
	const { app } = host;
	const s = sortState(host, o.key);
	const path = await o.notePath(host);
	const file = app.vault.getAbstractFileByPath(path);
	const text = file instanceof TFile ? await app.vault.read(file) : "";
	const m = readMaterials(text).find((x) => x.key === key && !x.folder && x.wait);
	if (!m || signal.aborted) return;
	const engines = await d.engines(host);
	s.noEngine = !engines.length;
	if (!engines.length) return;
	const n = (tries(app)[key] ?? 0) + 1;
	setTries(app, key, n);
	const before = shelvesOf(host, o, text);
	const seen = await within(d, READ_MS, signal, async (): Promise<Seen> => {
		const b = await bytesOf(host, m, d).catch(() => null);
		return b ? d.see(m.name, b) : { text: "" };
	}).catch((): Seen => ({ text: "" }));
	const a = signal.aborted ? null : await decide(o, m, seen, before, engines, signal, d);
	if (signal.aborted) {
		// Turned off: it goes on after the next start. Cancelled: `cancelSort` has taken the mark away.
		setTries(app, key, signal.reason === UNLOAD ? n - 1 : 0);
		return;
	}
	if (!a) {
		s.failed.set(key, d.now().getTime());
		if (n < MAX_TRIES) return;
		setTries(app, key, 0);
		await edit(host, o, d, (t, day) => setWaiting(t, [key], false, day));
		return;
	}
	let to = "", made = false, gone = false;
	try {
		await edit(host, o, d, (t, day) => {
			const now = shelvesOf(host, o, t);
			to = settle(a, now, before);
			made = !!to && !now.folders.includes(to);
			const next = fileByAi(t, key, to, a.summary, day);
			gone = next === null;
			return next;
		});
	} catch {
		// Moved, taken out or renamed while the AI was thinking: the user's hand counts.
		if (!gone) s.failed.set(key, d.now().getTime());
		else setTries(app, key, 0);
		return;
	}
	setTries(app, key, 0);
	s.failed.delete(key);
	s.results = [{ key, name: m.name, to, why: a.why, made }, ...s.results.filter((r) => r.key !== key)].slice(0, 30);
}

function enqueue(host: ProjectsHost, o: MaterialsOwner, keys: string[], d: SortDeps): Promise<unknown> {
	const desk = deskOf(host.app);
	const s = sortState(host, o.key);
	const { signal } = s.stop;
	for (const key of keys) {
		if (s.queue.includes(key)) continue;
		s.queue.push(key);
		desk.chain = desk.chain.then(async () => {
			if (!signal.aborted) {
				s.now = key;
				redraw(host, o);
				await sortOne(host, o, key, signal, d).catch(() => void s.failed.set(key, d.now().getTime()));
			}
			desk.files.delete(key);
			if (s.now === key) s.now = "";
			if (!signal.aborted) s.queue = s.queue.filter((k) => k !== key);
			redraw(host, o);
		});
	}
	redraw(host, o);
	return desk.chain;
}

// ───────────────────────── what starts and stops it ─────────────────────────

/** A file whose line was just written. Its bytes are still here, so nothing is fetched. */
export function sortAdded(host: ProjectsHost, o: MaterialsOwner, m: Material, file: Blob, deps: Partial<SortDeps> = {}): Promise<unknown> {
	const d = { ...real, ...deps };
	if (!d.able(host)) return Promise.resolve();
	deskOf(host.app).files.set(m.key, file);
	return enqueue(host, o, [m.key], d);
}

/** Opened on a computer: files a phone put in, or that were left when the app was closed. */
export async function sortWaiting(host: ProjectsHost, o: MaterialsOwner, items: MaterialLine[], deps: Partial<SortDeps> = {}): Promise<void> {
	const d = { ...real, ...deps };
	if (!d.able(host) || !autoSort(host, o)) return;
	const s = sortState(host, o.key);
	const now = d.now().getTime();
	const due = items.filter((m) => m.wait && !m.folder && !s.queue.includes(m.key) && !(now - (s.failed.get(m.key) ?? -Infinity) < AGAIN_MS)).reverse();
	if (!due.length || (s.noEngine && !(await d.engines(host)).length)) return;
	const n = tries(host.app);
	const over = due.filter((m) => (n[m.key] ?? 0) >= MAX_TRIES).map((m) => m.key);
	if (over.length) {
		for (const k of over) {
			s.failed.set(k, now);
			setTries(host.app, k, 0);
		}
		await edit(host, o, d, (t, day) => setWaiting(t, over, false, day));
	}
	const keys = due.map((m) => m.key).filter((k) => !over.includes(k));
	if (keys.length) await enqueue(host, o, keys, d);
}

/** 「AI로 정리」: files that have no place yet, also when the automatic one is off. On a phone they only wait for the computer. */
export async function sortNow(host: ProjectsHost, o: MaterialsOwner, items: MaterialLine[], deps: Partial<SortDeps> = {}): Promise<void> {
	const d = { ...real, ...deps };
	const s = sortState(host, o.key);
	const keys = items.filter((m) => !m.folder && !s.queue.includes(m.key)).map((m) => m.key).reverse();
	if (!keys.length) return;
	if (d.able(host)) {
		s.noEngine = !(await d.engines(host)).length;
		if (s.noEngine) throw new Error("Claude Code나 Codex를 찾지 못했어요. 설정 › 루미에서 확인해 주세요.");
	}
	await edit(host, o, d, (t, day) => setWaiting(t, keys, true, day));
	for (const k of keys) {
		s.failed.delete(k);
		setTries(host.app, k, 0);
	}
	if (d.able(host)) await enqueue(host, o, keys, d);
	else redraw(host, o);
}

/** 「취소」: the file being read and those behind it. They stay in the list and are not asked again by themselves. */
export async function cancelSort(host: ProjectsHost, o: MaterialsOwner, deps: Partial<SortDeps> = {}): Promise<void> {
	const s = sortState(host, o.key);
	const keys = s.queue;
	s.queue = [];
	s.now = "";
	const { stop } = s;
	s.stop = new AbortController();
	stop.abort();
	redraw(host, o);
	if (keys.length) await edit(host, o, { ...real, ...deps }, (t, day) => setWaiting(t, keys, false, day));
}

/** The plugin is being turned off: what waits keeps its mark. */
export function stopSorting(app: App): void {
	desks.get(app)?.owners.forEach((s) => s.stop.abort(UNLOAD));
}

/** 「되돌리기」: back to no folder, without the AI's line, and never by itself again. */
export async function undoSort(host: ProjectsHost, o: MaterialsOwner, r: Sorted, deps: Partial<SortDeps> = {}): Promise<void> {
	await edit(host, o, { ...real, ...deps }, (t, day) => {
		const next = undoAi(t, r.key, r.to, day);
		return next !== null && r.to && (r.made || (o.places && isPlace(r.to))) ? dropEmptyFolder(next, r.to, day) : next;
	});
	forget(host, o, r.key);
}

/** Take a result off the screen (all: no key). */
export function forget(host: ProjectsHost, o: MaterialsOwner, key?: string): void {
	const s = sortState(host, o.key);
	s.results = key ? s.results.filter((r) => r.key !== key) : [];
	redraw(host, o);
}
