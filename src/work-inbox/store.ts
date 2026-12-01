/**
 * 회사 업무함 읽기 (Obsidian 쪽): `workInboxFolder` 아래의 `type: work-request` 노트, 건 폴더의
 * 받은 파일 · 제출본, 그리고 그 id를 가진 달력 줄(Desk · Wall · Daily Pad). 프로젝트 로더(`type: project`)와는
 * 따로 읽는다 — 업무함 노트는 칸반·리스트·등록부 점검에 들어가지 않는다.
 *
 * 한 번 읽은 것은 기억하고, 그 폴더가 바뀌면 다시 읽는다(`invalidate`).
 */

import { type App, normalizePath, TFile, TFolder } from "obsidian";
import type { MyLogsSettings } from "../settings.ts";
import { cleanFolder } from "../settings.ts";
import { type CalRef, scanDesk, scanPad, scanWall, sortRefs } from "./calendar.ts";
import { parseRequestNote, RECEIVED_DIR, REGISTRY_FILE, SUBMITTED_DIR, type WorkRequest } from "./model.ts";

export interface WorkHost {
	app: App;
	settings: MyLogsSettings;
}

export interface FileEntry {
	path: string;
	name: string;
	ext: string;
	size: number;
	mtime: number;
	/** 매주: the date folder (`YYYY-MM-DD`) it sits in, else "". */
	group: string;
}

export interface RequestFiles {
	received: FileEntry[];
	submitted: FileEntry[];
}

export interface InboxSnapshot {
	root: string;
	registryPath: string;
	requests: WorkRequest[];
	byId: Map<string, WorkRequest>;
	/** Note text as read (the 「before」 of a write — `./actions.ts`). */
	texts: Map<string, string>;
	files: Map<string, RequestFiles>;
	/** Duplicate ids etc. */
	issues: string[];
}

export function inboxRoot(host: WorkHost): string {
	return cleanFolder(host.settings.workInboxFolder) || "05 Project Folders/회사 업무함";
}

function listFiles(folder: TFolder | null, base: string, out: FileEntry[]): void {
	if (!folder) return;
	for (const c of folder.children) {
		if (c instanceof TFolder) listFiles(c, base, out);
		else if (c instanceof TFile) {
			const rel = c.path.slice(base.length + 1);
			const first = rel.includes("/") ? rel.split("/")[0] : "";
			out.push({ path: c.path, name: c.name, ext: c.extension, size: c.stat?.size ?? 0, mtime: c.stat?.mtime ?? 0, group: /^\d{4}-\d{2}-\d{2}$/.test(first) ? first : "" });
		}
	}
}

export function requestFiles(app: App, r: WorkRequest): RequestFiles {
	const get = (dir: string) => {
		const base = normalizePath(`${r.folder}/${dir}`);
		const f = app.vault.getAbstractFileByPath(base);
		const out: FileEntry[] = [];
		listFiles(f instanceof TFolder ? f : null, base, out);
		return out.sort((a, b) => b.group.localeCompare(a.group) || a.name.localeCompare(b.name));
	};
	return { received: get(RECEIVED_DIR), submitted: get(SUBMITTED_DIR) };
}

export class WorkInboxStore {
	private snap: InboxSnapshot | null = null;
	private loading: Promise<InboxSnapshot> | null = null;
	private refsCache: Map<string, CalRef[]> | null = null;
	private refsLoading: Promise<Map<string, CalRef[]>> | null = null;
	private listeners = new Set<() => void>();

	constructor(private host: WorkHost) {}

	root(): string {
		return inboxRoot(this.host);
	}

	/** The last loaded notes, or null (then call `load`). */
	peek(): InboxSnapshot | null {
		return this.snap;
	}

	/** Notify when a reload finished (badges repaint). Returns the unsubscribe. */
	onChange(cb: () => void): () => void {
		this.listeners.add(cb);
		return () => this.listeners.delete(cb);
	}

	private under(path: string, root: string): boolean {
		return !!root && (path === root || path.startsWith(`${root}/`));
	}

	/** A vault path changed: forget what depends on it. */
	invalidate(path: string): void {
		const s = this.host.settings;
		if (this.under(path, this.root())) {
			this.snap = null;
			this.loading = null;
			this.refsCache = null;
		}
		for (const r of [s.deskCalendarFolder, s.wallCalendarFolder, s.dailyPadFolder].map(cleanFolder)) {
			if (this.under(path, r)) {
				this.refsCache = null;
				this.refsLoading = null;
			}
		}
	}

	invalidateAll(): void {
		this.snap = null;
		this.loading = null;
		this.refsCache = null;
		this.refsLoading = null;
	}

	async load(): Promise<InboxSnapshot> {
		if (this.snap) return this.snap;
		if (this.loading) return this.loading;
		const p = this.read().then((s) => {
			if (this.loading === p) {
				this.snap = s;
				this.loading = null;
				for (const cb of this.listeners) cb();
			}
			return s;
		});
		this.loading = p;
		return p;
	}

	private async read(): Promise<InboxSnapshot> {
		const app = this.host.app;
		const root = this.root();
		const requests: WorkRequest[] = [];
		const texts = new Map<string, string>();
		for (const f of app.vault.getMarkdownFiles()) {
			if (!f.path.startsWith(`${root}/`) || f.name === REGISTRY_FILE) continue;
			const text = await app.vault.cachedRead(f);
			if (!/^---[\s\S]*?type:\s*work-request/m.test(text.slice(0, 600))) continue;
			const r = parseRequestNote(f.path, text);
			if (!r) continue;
			requests.push(r);
			texts.set(f.path, text);
		}
		const byId = new Map<string, WorkRequest>();
		const issues: string[] = [];
		for (const r of requests) {
			if (byId.has(r.id)) issues.push(`같은 id가 둘이에요: ${r.id} (${byId.get(r.id)!.path}, ${r.path})`);
			else byId.set(r.id, r);
		}
		const files = new Map<string, RequestFiles>();
		for (const r of requests) files.set(r.id, requestFiles(app, r));
		return { root, registryPath: normalizePath(`${root}/${REGISTRY_FILE}`), requests, byId, texts, files, issues };
	}

	/** Every calendar line with `(request::)`, by id (Desk 달 파일, Wall 연도 파일, Daily Pad). */
	async refs(): Promise<Map<string, CalRef[]>> {
		if (this.refsCache) return this.refsCache;
		if (this.refsLoading) return this.refsLoading;
		const p = this.scan().then((m) => {
			if (this.refsLoading === p) {
				this.refsCache = m;
				this.refsLoading = null;
			}
			return m;
		});
		this.refsLoading = p;
		return p;
	}

	async refsOf(id: string): Promise<CalRef[]> {
		return sortRefs((await this.refs()).get(id) ?? []);
	}

	private async scan(): Promise<Map<string, CalRef[]>> {
		const app = this.host.app;
		const s = this.host.settings;
		const desk = cleanFolder(s.deskCalendarFolder), wall = cleanFolder(s.wallCalendarFolder), pad = cleanFolder(s.dailyPadFolder);
		const out = new Map<string, CalRef[]>();
		const add = (refs: CalRef[]) => {
			for (const r of refs) (out.get(r.id) ?? out.set(r.id, []).get(r.id)!).push(r);
		};
		for (const f of app.vault.getMarkdownFiles()) {
			let kind: "desk" | "wall" | "pad" | null = null;
			let m: RegExpExecArray | null = null;
			if (f.path.startsWith(`${desk}/`) && (m = /\/(\d{4})\/(\d{4})-(\d{2})\.md$/.exec(f.path)) && m[1] === m[2]) kind = "desk";
			else if (f.path.startsWith(`${wall}/`) && (m = /^(\d{4})\.md$/.exec(f.name))) kind = "wall";
			else if (f.path.startsWith(`${pad}/`) && (m = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(f.name))) kind = "pad";
			if (!kind || !m) continue;
			const text = await app.vault.cachedRead(f);
			if (!text.includes("request::")) continue;
			if (kind === "desk") add(scanDesk(text, +m[2], +m[3], f.path));
			else if (kind === "wall") add(scanWall(text, +m[1], f.path));
			else add(scanPad(text, m[1], f.path));
		}
		return out;
	}
}
