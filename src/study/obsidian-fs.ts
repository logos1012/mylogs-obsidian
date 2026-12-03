/**
 * `StudyFs` on Obsidian's vault. Used by the view and by 루미's Study tools (with the recording host's
 * app, so what 루미 writes can be undone).
 */

import { type App, normalizePath, TFile, TFolder } from "obsidian";
import { splitFrontmatter } from "./model.ts";
import type { FsEntry, StudyFs } from "./store.ts";

export function obsidianFs(app: App): StudyFs {
	const v = app.vault;
	const get = (p: string) => v.getAbstractFileByPath(normalizePath(p));
	const file = (p: string): TFile => {
		const f = get(p);
		if (!(f instanceof TFile)) throw new Error(`파일을 찾지 못했어요: ${p}`);
		return f;
	};
	return {
		exists: (p) => !!get(p),
		read: (p) => v.read(file(p)),
		async write(p, text) {
			const f = get(p);
			if (f instanceof TFile) await v.modify(f, text);
			else {
				const dir = p.slice(0, p.lastIndexOf("/"));
				if (dir && !get(dir)) await v.createFolder(normalizePath(dir));
				await v.create(normalizePath(p), text);
			}
		},
		async process(p, fn) {
			await v.process(file(p), fn);
		},
		async mkdir(p) {
			if (!get(p)) await v.createFolder(normalizePath(p));
		},
		async writeBinary(p, data) {
			const f = get(p);
			if (f instanceof TFile) await v.modifyBinary(f, data);
			else await v.createBinary(normalizePath(p), data);
		},
		async under(prefix) {
			const out: FsEntry[] = [];
			const pre = normalizePath(prefix);
			for (const f of v.getAllLoadedFiles()) {
				if (f.path !== pre && !f.path.startsWith(`${pre}/`)) continue;
				if (f instanceof TFolder) {
					out.push({ path: f.path, folder: true });
				} else if (f instanceof TFile) {
					let fm: Record<string, unknown> | undefined;
					if (f.extension === "md") {
						fm = app.metadataCache.getFileCache(f)?.frontmatter as Record<string, unknown> | undefined;
						// A note made a moment ago is not indexed yet: read its frontmatter itself.
						if (!fm) fm = splitFrontmatter(await v.cachedRead(f)).fm;
					}
					out.push({ path: f.path, folder: false, fm });
				}
			}
			return out;
		},
		async rename(from, to) {
			const f = get(from);
			if (!f) throw new Error(`없는 항목이에요: ${from}`);
			await app.fileManager.renameFile(f, normalizePath(to));
		},
		async trash(p) {
			const f = get(p);
			if (f) await app.fileManager.trashFile(f);
		},
	};
}
