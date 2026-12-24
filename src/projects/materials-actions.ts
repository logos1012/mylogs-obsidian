/**
 * 「참고자료」 writes: file → S3 `private/projects/{id}/…` → one line in the note of its owner
 * (`./materials-owner.ts`: a project or a 업무함 건). Folders live in that note only.
 *
 * A file that is uploaded but not in the note yet waits in `pending` (also in this device's local
 * storage, so closing the app does not lose it); 「다시 적기」 writes the note again without a new upload.
 * Above 16MB a file goes up in pieces (`../studio/s3-multipart.ts`) and is never read whole.
 * Uploads outlive the screen, not the plugin: `stopUploads` runs when it unloads.
 * Presigned addresses are made on every click, handed to the browser and forgotten: never cached,
 * logged or put in an error. Raw network errors are replaced for the same reason.
 */

import { type App, Platform, TFile } from "obsidian";
import { commitBatch } from "../pinboard/batch.ts";
import { exclusive, vaultIO } from "../pinboard/create-actions.ts";
import { headPrivate, isS3Ready, mimeOf, presignGet, putPrivate, type S3Config, S3HttpError, type Send } from "../studio/s3.ts";
import { FileReadError, orCancel, putPrivateLarge, SizeCheckError, UploadCancelled } from "../studio/s3-multipart.ts";
import { obsidianSend, s3Config } from "../studio/settings.ts";
import type { ProjectsHost } from "./actions.ts";
import { addFolder, addMaterials, cleanFolderName, dispositionFor, dropEmptyFolder, dropMaterial, expiresFor, type Material, type MaterialLine, MATERIALS_PREFIX, MAX_BYTES, moveMaterial, newMaterial, ONE_SHOT_BYTES, readFolders, readMaterials, removeFolder, renameFolder } from "./materials.ts";
import type { MaterialsOwner } from "./materials-owner.ts";
import { isPlace } from "./materials-places.ts";

export const NEED_KEYS = "S3 버킷·리전·키가 필요해요. 설정 › 콘텐츠 스튜디오에서 넣어 주세요.";
export const TOO_BIG = "5GB가 넘어요. 한 파일에 5GB까지 넣을 수 있어요.";
export const CANCELLED = "취소했어요.";
const STALE = "노트가 그새 바뀌었어요. 다시 확인해 주세요.";
const NOTE_FAILED = "파일은 S3에 올라갔지만 목록에 적지 못했어요.";

/** Replaced in tests: no real network, clock or browser there. */
export interface MaterialDeps {
	send: Send;
	config(host: ProjectsHost): S3Config;
	now(): Date;
	random(): string;
	wait(ms: number): Promise<void>;
	open(url: string): void | Promise<void>;
	desktop(): boolean;
	/** Pieces of a big file sent at once. */
	parallel(): number;
}

export const realDeps: MaterialDeps = {
	send: obsidianSend,
	config: s3Config,
	now: () => new Date(),
	random: () => [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, "0")).join(""),
	wait: (ms) => new Promise((r) => window.setTimeout(r, ms)),
	// The system browser. `window.open` could end in Obsidian's own web viewer, which keeps a history.
	open: (url) => {
		if (!Platform.isDesktopApp) return void window.open(url, "_blank", "noopener");
		const { shell } = (window as unknown as { require(m: string): { shell: { openExternal(u: string): Promise<void> } } }).require("electron");
		return shell.openExternal(url);
	},
	desktop: () => Platform.isDesktopApp,
	parallel: () => (Platform.isMobile ? 1 : 3),
};

export interface Problem { names: string[]; why: string }
export interface MaterialsState {
	/** Uploads and note writes waiting or running. */
	running: number;
	/** `제안서.pdf 올리는 중… (1/3)`, `영상.mp4 올리는 중… 42%` */
	step: string;
	/** Of the file going up now; null when it goes in one request. */
	percent: number | null;
	canCancel: boolean;
	/** Cancels every upload asked for so far; replaced after a cancel. */
	stop: AbortController;
	problems: Problem[];
	/** Uploaded, not in the note yet. */
	pending: Material[];
	queue: Promise<unknown>;
	listeners: Set<() => void>;
	/** Only `step` and `percent` moved. */
	ticks: Set<() => void>;
}

// ───────────────────────── state (outlives a redraw of the view) ─────────────────────────

const PENDING_KEY = "mylogs-project-materials-pending";
const states = new WeakMap<App, Map<string, MaterialsState>>();

function storedPending(app: App): Record<string, Material[]> {
	const raw: unknown = app.loadLocalStorage(PENDING_KEY);
	return raw && typeof raw === "object" ? (raw as Record<string, Material[]>) : {};
}

/** Files S3 has whose line is not in their note yet (this device). */
export const unwrittenKeys = (app: App): Set<string> => new Set(Object.values(storedPending(app)).flatMap((l) => (Array.isArray(l) ? l.map((m) => m.key) : [])));

export function materialsState(host: ProjectsHost, id: string): MaterialsState {
	let all = states.get(host.app);
	if (!all) states.set(host.app, (all = new Map()));
	let st = all.get(id);
	if (!st) {
		const kept = storedPending(host.app)[id];
		all.set(id, (st = { running: 0, step: "", percent: null, canCancel: false, stop: new AbortController(), problems: [], pending: Array.isArray(kept) ? kept : [], queue: Promise.resolve(), listeners: new Set(), ticks: new Set() }));
	}
	return st;
}

export const changed = (st: MaterialsState) => [...st.listeners].forEach((fn) => fn());

function setStep(st: MaterialsState, step: string, percent: number | null, canCancel: boolean): void {
	Object.assign(st, { step, percent, canCancel });
	changed(st);
}

/** 「취소」: the file going up and everything waiting behind it in this list. */
export function cancelUploads(host: ProjectsHost, id: string): void {
	const st = materialsState(host, id);
	const { stop } = st;
	st.stop = new AbortController();
	stop.abort();
}

/** The reason of an abort that is not the user's. */
export const UNLOAD = "unload";
/** The plugin is being turned off. */
export function stopUploads(app: App): void {
	states.get(app)?.forEach((st) => st.stop.abort(UNLOAD));
}

function setPending(host: ProjectsHost, id: string, st: MaterialsState, pending: Material[]): void {
	st.pending = pending;
	const { [id]: _old, ...rest } = storedPending(host.app);
	host.app.saveLocalStorage(PENDING_KEY, pending.length ? { ...rest, [id]: pending } : Object.keys(rest).length ? rest : null);
}

function addProblem(st: MaterialsState, name: string, why: string): void {
	const same = st.problems.find((p) => p.why === why);
	if (same) same.names.push(name);
	else st.problems.push({ names: [name], why });
}

/** One job at a time per owner; a second drop waits for the first. */
function enqueue<T>(st: MaterialsState, job: () => Promise<T>): Promise<T> {
	st.running++;
	changed(st);
	const run = st.queue.then(job).finally(() => {
		st.running--;
		if (!st.running) Object.assign(st, { step: "", percent: null, canCancel: false });
		changed(st);
	});
	st.queue = run.catch(() => undefined);
	return run;
}

// ───────────────────────── reasons in plain Korean ─────────────────────────

function s3Reason(e: unknown, action: "s3:PutObject" | "s3:GetObject"): string {
	if (!(e instanceof S3HttpError)) return "S3에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.";
	if (/^(InvalidAccessKeyId|SignatureDoesNotMatch)$/.test(e.code)) return "S3 키가 맞지 않아요. 설정 › 콘텐츠 스튜디오에서 키를 다시 넣어 주세요.";
	if (e.code === "RequestTimeTooSkewed") return "이 기기의 시계가 맞지 않아요. 날짜와 시간을 맞춰 주세요.";
	if (e.status === 403) return `S3 권한이 없어요 (403). AWS에서 이 키에 ${MATERIALS_PREFIX}* 의 ${action} 권한을 주세요.`;
	if (e.code === "NoSuchBucket") return "S3 버킷을 찾지 못했어요. 설정에서 버킷 이름을 확인해 주세요.";
	if (e.status === 404) return "S3에 이 파일이 없어요.";
	if (e.status === 301 || e.status === 400) return `S3가 받지 않았어요 (${e.status}). 설정에서 버킷과 리전을 확인해 주세요.`;
	if (e.status < 300) return `S3가 파일을 마무리하지 못했어요 (${e.code}). 다시 올려 주세요.`;
	return `S3가 잠시 답하지 않아요 (${e.status}). 조금 뒤 다시 해 주세요.`;
}
/** The same thing will happen to every other file. */
const isFatal = (e: unknown) => e instanceof S3HttpError && e.status >= 300 && e.status < 500 && e.status !== 429 && !/^(NoSuchUpload|InvalidPart|InvalidPartOrder|EntityTooSmall|RequestTimeout)$/.test(e.code);

function uploadReason(e: unknown): string {
	if (e instanceof FileReadError) return "파일을 읽지 못했어요. 올리는 동안 옮기거나 고치지 않았는지 확인해 주세요.";
	if (e instanceof SizeCheckError) return `S3에 올라간 크기를 확인하지 못해서 목록에 적지 않았어요.${e.why ? ` ${s3Reason(e.why, "s3:GetObject")}` : " 다시 올려 주세요."}`;
	return s3Reason(e, "s3:PutObject");
}

// ───────────────────────── note ─────────────────────────

export interface MaterialsList {
	items: MaterialLine[];
	/** Names in the order of the note, empty ones too. */
	folders: string[];
}
export async function loadMaterials(host: ProjectsHost, o: MaterialsOwner): Promise<MaterialsList> {
	const f = host.app.vault.getAbstractFileByPath(await o.notePath(host));
	const text = f instanceof TFile ? await host.app.vault.read(f) : "";
	return { items: readMaterials(text), folders: readFolders(text) };
}

const today = (d: MaterialDeps) => {
	const n = d.now();
	return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
};

/** `plan` could not be done on the text as it is now: trying again would not help. */
class PlanError extends Error {}

/** `plan` runs on the newest text each time (null = what it was about is gone), so a busy vault or a changed note gets three tries. */
async function editNote(host: ProjectsHost, o: MaterialsOwner, d: MaterialDeps, plan: (text: string, today: string) => string | null): Promise<void> {
	for (let n = 1; ; n++) {
		try {
			return await exclusive(host, async () => {
				const io = vaultIO(host.app);
				const path = await o.writablePath(host);
				const before = await io.read(path);
				let after: string | null;
				try {
					after = plan(before ?? o.newNote(today(d)), today(d));
				} catch (e) {
					throw new PlanError(e instanceof Error ? e.message : String(e));
				}
				if (after === null) throw new PlanError(STALE);
				if (after !== before) await commitBatch(io, [{ path, before, after }]).catch(() => { throw new Error("노트에 적지 못했어요. 잠시 뒤 다시 해 주세요."); });
			});
		} catch (e) {
			if (n >= 3 || e instanceof PlanError) throw e;
			await d.wait(300 * n);
		}
	}
}

async function flush(host: ProjectsHost, o: MaterialsOwner, st: MaterialsState, d: MaterialDeps): Promise<boolean> {
	const items = [...st.pending];
	if (!items.length) return true;
	try {
		await editNote(host, o, d, (text, day) => addMaterials(text, items, day, o.places ? isPlace : undefined));
	} catch {
		return false;
	}
	const done = new Set(items.map((m) => m.key));
	setPending(host, o.key, st, st.pending.filter((m) => !done.has(m.key)));
	return true;
}

// ───────────────────────── actions ─────────────────────────

/** Upload files one by one, into `folder` when it is still there at the end ("" = in no folder). One that fails is listed in `problems`; the others stay. Returns how many are in the note.
 * `sort`: a file for no folder is marked 「정리 전」, and handed over once its line is in the note. */
export function uploadMaterials(host: ProjectsHost, o: MaterialsOwner, files: File[], folder = "", deps: Partial<MaterialDeps> = {}, sort?: (m: Material, f: File) => void): Promise<number> {
	const d = { ...realDeps, ...deps };
	const st = materialsState(host, o.key);
	if (!st.running) st.problems = [];
	const { signal } = st.stop;
	return enqueue(st, async () => {
		let done = 0;
		const failAll = (from: number, why: string) => files.slice(from).forEach((f) => addProblem(st, f.name, f.size > MAX_BYTES ? TOO_BIG : why));
		if (signal.aborted) return failAll(0, CANCELLED), 0;
		const c = d.config(host);
		if (!isS3Ready(c)) return failAll(0, NEED_KEYS), 0;
		try {
			await o.writablePath(host);
		} catch (e) {
			return failAll(0, e instanceof Error ? e.message : String(e)), 0;
		}
		for (const [i, f] of files.entries()) {
			if (signal.aborted) {
				failAll(i, CANCELLED);
				break;
			}
			if (f.size > MAX_BYTES) {
				addProblem(st, f.name, TOO_BIG);
				continue;
			}
			const large = f.size > ONE_SHOT_BYTES;
			const nth = files.length > 1 ? ` (${i + 1}/${files.length})` : "";
			const uploading = (percent: string) => `${f.name} 올리는 중…${percent}${nth}`;
			setStep(st, uploading(large ? " 0%" : ""), large ? 0 : null, true);
			let body: ArrayBuffer | null = null;
			if (!large) {
				try {
					body = await f.arrayBuffer();
				} catch {
					addProblem(st, f.name, "읽지 못했어요. 폴더는 넣을 수 없어요.");
					continue;
				}
				if (!body.byteLength) {
					addProblem(st, f.name, "빈 파일이에요.");
					continue;
				}
			}
			let m: Material;
			try {
				m = newMaterial({ dir: o.dir(), folder, wait: !!sort && !folder, name: f.name, size: body?.byteLength ?? f.size, bucket: c.bucket, now: d.now(), random: d.random() });
			} catch (e) {
				failAll(i, e instanceof Error ? e.message : String(e));
				break;
			}
			try {
				if (signal.aborted) throw new UploadCancelled();
				if (body) await orCancel(signal, putPrivate(c, d.send, m.key, body, mimeOf(m.key)));
				else
					await putPrivateLarge(c, d.send, {
						key: m.key,
						file: f,
						contentType: mimeOf(m.key),
						parallel: d.parallel(),
						signal,
						wait: d.wait,
						progress: (sent) => {
							st.percent = Math.floor((sent / f.size) * 100);
							st.step = uploading(` ${st.percent}%`);
							st.ticks.forEach((fn) => fn());
						},
						finishing: () => setStep(st, `${f.name} 마무리하는 중…${nth}`, 100, false),
					});
			} catch (e) {
				if (e instanceof UploadCancelled) {
					failAll(i, CANCELLED);
					break;
				}
				const why = uploadReason(e);
				if (isFatal(e)) {
					failAll(i, why);
					break;
				}
				addProblem(st, f.name, why);
				continue;
			}
			setPending(host, o.key, st, [...st.pending, m]);
			// Turned off in the last moment: the next start offers 「다시 적기」.
			if (signal.reason === UNLOAD) break;
			const before = st.pending.length;
			if (await flush(host, o, st, d)) {
				done += before - st.pending.length;
				if (m.wait) sort?.(m, f);
			}
		}
		return done;
	});
}

/** 「다시 적기」: the note only, no upload. */
export function retryPending(host: ProjectsHost, o: MaterialsOwner, deps: Partial<MaterialDeps> = {}): Promise<boolean> {
	const st = materialsState(host, o.key);
	return enqueue(st, () => flush(host, o, st, { ...realDeps, ...deps }));
}
export const pendingText = (n: number) => `${NOTE_FAILED}${n > 1 ? ` (${n}개)` : ""}`;

/** Sign now and open in the browser. Throws a plain reason, never the address. */
export async function openMaterial(host: ProjectsHost, m: Material, deps: Partial<MaterialDeps> = {}): Promise<void> {
	const d = { ...realDeps, ...deps };
	const c = { ...d.config(host), bucket: m.bucket };
	if (!isS3Ready(c)) throw new Error(NEED_KEYS);
	// Desktop: ask first, so a missing permission is said here and not as XML in the browser.
	// A phone opens straight away: a wait would lose the tap and the browser would not open.
	if (d.desktop()) {
		try {
			await headPrivate(c, d.send, m.key);
		} catch (e) {
			throw new Error(s3Reason(e, "s3:GetObject"));
		}
	}
	try {
		await d.open(await presignGet(c, m.key, { expires: expiresFor(m.key), now: d.now(), disposition: dispositionFor(m) }));
	} catch {
		throw new Error("브라우저로 열지 못했어요. 다시 눌러 주세요.");
	}
}

type Edit = Partial<MaterialDeps>;
const tidy = (o: MaterialsOwner, folder?: string) => !!o.places && !!folder && isPlace(folder);
export const edit = (host: ProjectsHost, o: MaterialsOwner, deps: Edit, plan: (text: string, today: string) => string | null) => editNote(host, o, { ...realDeps, ...deps }, plan);

/** 「목록에서 빼기」: the note line only. The S3 file stays. */
export const removeMaterial = (host: ProjectsHost, o: MaterialsOwner, m: MaterialLine, deps: Edit = {}): Promise<void> =>
	edit(host, o, deps, (text, day) => {
		const after = dropMaterial(text, m, day);
		return after === null || !tidy(o, m.folder) ? after : dropEmptyFolder(after, m.folder!, day);
	});

// Folders: the note only, never S3. They do not wait for an upload that is running.

/** `create`: `to` is a new folder. */
export const moveToFolder = (host: ProjectsHost, o: MaterialsOwner, m: MaterialLine, to: string, create = false, deps: Edit = {}): Promise<void> =>
	edit(host, o, deps, (text, day) => {
		// The heading of a numbered place is written with its first file and goes with its last one.
		const add = create || (!!o.places && isPlace(to) && !readFolders(text).includes(to));
		const after = moveMaterial(add ? addFolder(text, to, day) : text, m, create ? cleanFolderName(to) : to, day);
		return after === null || !tidy(o, m.folder) ? after : dropEmptyFolder(after, m.folder!, day);
	});
export const createFolder = (host: ProjectsHost, o: MaterialsOwner, name: string, deps: Edit = {}): Promise<void> => edit(host, o, deps, (text, day) => addFolder(text, name, day));
export const changeFolderName = (host: ProjectsHost, o: MaterialsOwner, from: string, to: string, deps: Edit = {}): Promise<void> => edit(host, o, deps, (text, day) => renameFolder(text, from, to, day));
/** What is in it stays in the list, in no folder. */
export const dissolveFolder = (host: ProjectsHost, o: MaterialsOwner, name: string, deps: Edit = {}): Promise<void> => edit(host, o, deps, (text, day) => removeFolder(text, name, day));
