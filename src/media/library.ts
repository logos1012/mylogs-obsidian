/**
 * What 「미디어」 knows while the app is open: the S3 lists and the links of the notes, in memory only.
 * Reads S3 and the vault, writes neither.
 */

import type { App, TFile } from "obsidian";
import { activeRoot, archiveRoot, type ProjectsHost } from "../projects/actions.ts";
import { unwrittenKeys } from "../projects/materials-actions.ts";
import { hubLocation } from "../projects/model.ts";
import { cleanFolder } from "../settings.ts";
import type { Side } from "../side.ts";
import { missingS3 } from "../studio/private-images.ts";
import { listObjects } from "../studio/s3.ts";
import { obsidianSend, s3Config } from "../studio/settings.ts";
import { REQUEST_TYPE, WEEKLY_DIR } from "../work-inbox/model.ts";
import { inboxRoots } from "../work-inbox/store.ts";
import { buildMedia, type Listed, listSources, type MediaFile, type Place, type Places, type ScanCache, scanVault, sourcesOf, type VaultScan } from "./model.ts";
import { M } from "./strings.ts";

interface Memory {
	/** The bucket and folders the rest belongs to. */
	of: string;
	lists: Listed[];
	scan: VaultScan | null;
	cache: ScanCache;
}
const memory = new WeakMap<App, Memory>();

const under = (path: string, dir: string) => !!dir && path.startsWith(`${dir}/`);
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export class MediaLibrary {
	private readonly host: ProjectsHost;
	constructor(host: ProjectsHost) {
		this.host = host;
	}

	private get mem(): Memory {
		const c = s3Config(this.host);
		const of = `${c.bucket}\n${c.region}\n${c.prefix}`;
		let m = memory.get(this.host.app);
		if (!m || m.of !== of) memory.set(this.host.app, (m = { of, lists: [], scan: null, cache: new Map() }));
		return m;
	}

	get lists(): Listed[] {
		return this.mem.lists;
	}
	get scan(): VaultScan | null {
		return this.mem.scan;
	}
	/** What the settings of this device still need, "" when nothing. */
	missing(): string {
		return missingS3(s3Config(this.host)).join(", ");
	}

	async readLists(): Promise<void> {
		const m = this.mem;
		const c = s3Config(this.host);
		m.lists = await listSources(sourcesOf(c.prefix), (prefix, max) => listObjects(c, obsidianSend, prefix, max), m.lists);
	}

	/** Only the notes that changed since the last time. */
	async readNotes(step: (done: number, all: number) => void = () => undefined, stopped: () => boolean = () => false): Promise<void> {
		const m = this.mem;
		const { vault } = this.host.app;
		const files = vault.getFiles().map((file) => ({ file, path: file.path, mtime: file.stat.mtime, size: file.stat.size }));
		const got = await scanVault(files, (f) => vault.cachedRead(f.file), sourcesOf(s3Config(this.host).prefix).map((s) => s.prefix), m.cache, { step, stopped });
		if (got) m.scan = got;
	}

	files(now = new Date()): MediaFile[] {
		const m = this.mem;
		return buildMedia({ lists: m.lists, scan: m.scan, places: this.places(), now, waiting: unwrittenKeys(this.host.app) });
	}

	private places(): Places {
		const { app, settings } = this.host;
		const inbox = inboxRoots(this.host);
		const list: Place[] = [];
		const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
		const fm = (f: TFile) => (app.metadataCache.getFileCache(f)?.frontmatter ?? {}) as Record<string, unknown>;
		for (const f of app.vault.getMarkdownFiles()) {
			const hub = hubLocation(f.path, activeRoot(this.host), archiveRoot(this.host));
			const d = fm(f);
			if (hub && d.type === "project") {
				list.push({ type: "project", id: text(d.id), name: text(d.title) || hub.name, side: hub.scope, path: f.path, folder: hub.folder });
				continue;
			}
			if (d.type !== REQUEST_TYPE) continue;
			const root = inbox.find((r) => under(f.path, r.root));
			const dir = parentOf(f.path);
			// A 건 that is only a note shares its folder with others.
			const shared = root ? dir === root.root || (parentOf(dir) === root.root && (/^\d{4}$/.test(nameOf(dir)) || nameOf(dir) === WEEKLY_DIR)) : nameOf(dir) !== nameOf(f.path).replace(/\.md$/, "");
			const side: Side = root?.side ?? (/\/회사\//.test(f.path) ? "회사" : "개인");
			list.push({ type: "request", id: text(d.id), name: text(d.title) || f.basename, side, path: f.path, folder: shared ? "" : dir });
		}
		return { list, diaryRoot: cleanFolder(settings.diaryPath), rooms: [settings.flywheelPath, settings.studyPath].map(cleanFolder).filter(Boolean) };
	}
}

/** What to say about lists that could not be read, or were too long. The same reason is said once. */
export function listNotes(lists: Listed[]): string[] {
	const whys = [...new Set(lists.map((l) => l.problem).filter(Boolean))];
	return [
		...whys.map((why) => {
			const own = lists.filter((l) => l.problem === why);
			return M.problem(own.map((l) => M.sources[l.id]).join(" · "), why, own.some((l) => l.items.length > 0));
		}),
		...lists.filter((l) => l.cut).map((l) => M.cut(M.sources[l.id], l.items.length)),
	];
}
