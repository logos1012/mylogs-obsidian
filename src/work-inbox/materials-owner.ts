/**
 * 「참고자료」 of a 업무함 건 (「받은 파일」·「관련 자료」 are vault files and stay as they are).
 *
 * The note is `{건 폴더}/참고자료.md`. A 건 that is only a note shares its folder (`{YYYY}/`) with others,
 * so its note carries the id: `참고자료 {건 id}.md` next to it. The id is also in the frontmatter
 * (`request:`), so the note is found again after a rename or a move. It is never a 건 itself:
 * its `type` is `request-materials`, not `work-request`.
 */

import { TFile } from "obsidian";
import { parseFrontmatterText } from "../pinboard/model.ts";
import { activeRoot, archiveRoot, type ProjectsHost } from "../projects/actions.ts";
import { newMaterialsNote, requestDir } from "../projects/materials.ts";
import type { MaterialsOwner } from "../projects/materials-owner.ts";
import { parseRequestNote, REQUEST_TYPE, WEEKLY_DIR, type WorkRequest } from "./model.ts";
import { inboxRoots } from "./store.ts";

const NAME = "참고자료";
type Req = Pick<WorkRequest, "id" | "path" | "folder">;
type Shown = Req & Pick<WorkRequest, "side" | "title">;

const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const under = (path: string, root: string) => !!root && path.startsWith(`${root}/`);

/** Vault notes a 건 or its 참고자료 can be in, 업무함 first. */
function notePaths(host: ProjectsHost): string[] {
	const inbox = inboxRoots(host).map((x) => x.root);
	const all = host.app.vault.getMarkdownFiles().map((f) => f.path);
	const inInbox = all.filter((p) => inbox.some((r) => under(p, r)));
	const seen = new Set(inInbox);
	return [...inInbox, ...all.filter((p) => !seen.has(p) && (under(p, activeRoot(host)) || under(p, archiveRoot(host))))];
}

async function textAt(host: ProjectsHost, path: string): Promise<string | null> {
	const f = host.app.vault.getAbstractFileByPath(path);
	return f instanceof TFile ? host.app.vault.read(f) : null;
}

/** Another 건's id when that 건 has its note in `dir` too. */
async function neighbours(host: ProjectsHost, dir: string, r: Req): Promise<string[]> {
	const ids: string[] = [];
	for (const p of host.app.vault.getMarkdownFiles().map((f) => f.path)) {
		if (p === r.path || dirOf(p) !== dir) continue;
		const other = parseRequestNote(p, (await textAt(host, p)) ?? "");
		if (other && other.id !== r.id) ids.push(other.id);
	}
	return ids;
}

/** Does the 건 have a folder of its own (not `{YYYY}/`, `매주/` or a folder of something else)? */
function hasFolder(host: ProjectsHost, r: Req): boolean {
	const root = inboxRoots(host).map((x) => x.root).find((x) => r.folder === x || under(r.folder, x));
	if (root) return r.folder !== root && !(dirOf(r.folder) === root && (/^\d{4}$/.test(nameOf(r.folder)) || nameOf(r.folder) === WEEKLY_DIR));
	// Moved into a project: only a folder that looks like a 건 folder.
	return /^\d{4}-\d{2}-\d{2} /.test(nameOf(r.folder)) || nameOf(r.folder) === nameOf(r.path).replace(/\.md$/, "");
}

async function noteOf(host: ProjectsHost, r: Req): Promise<string> {
	const own = `${NAME} ${r.id.replace(/[^\p{L}\p{N}_-]+/gu, "-")}.md`;
	const byId = `${r.folder}/${own}`;
	if (host.app.vault.getAbstractFileByPath(byId)) return byId;
	const inFolder = `${r.folder}/${NAME}.md`;
	let place = byId;
	if (hasFolder(host, r) && inFolder !== r.path) {
		const text = await textAt(host, inFolder);
		const fm = parseFrontmatterText(text ?? "").data;
		const theirs = fm.type === REQUEST_TYPE || fm.type === "project-materials" || (!!fm.request && fm.request !== r.id && (await neighbours(host, r.folder, r)).includes(String(fm.request)));
		if (!theirs) {
			if (text !== null) return inFolder;
			place = inFolder;
		}
	}
	// Not where it should be: the 건 was renamed or moved without it.
	if (r.id) {
		for (const p of notePaths(host)) {
			if (nameOf(p) === own) return p;
			if (nameOf(p) !== `${NAME}.md`) continue;
			if (parseFrontmatterText((await textAt(host, p)) ?? "").data.request === r.id && !(await neighbours(host, dirOf(p), r)).length) return p;
		}
	}
	return place;
}

/** The 건 as it is now, found by id when its folder was renamed or moved into a project. */
async function freshRequest(host: ProjectsHost, r: Req): Promise<Req> {
	const at = async (path: string) => {
		const text = await textAt(host, path);
		const now = text?.includes(r.id) ? parseRequestNote(path, text) : null;
		return now?.id === r.id ? now : null;
	};
	const same = await at(r.path);
	if (same) return same;
	if (r.id) for (const p of notePaths(host)) {
		const now = await at(p);
		if (now) return now;
	}
	throw new Error("업무함에서 이 건을 찾지 못했어요.");
}

/** 끝난 건 takes files like the other file boxes on its screen do. */
export function requestOwner(r: Shown): MaterialsOwner {
	return {
		key: `request:${r.id}`,
		readOnly: false,
		side: r.side,
		places: false,
		about: { name: r.title, line: "" },
		workDir: "",
		dir: () => requestDir(r.id),
		newNote: (today) => newMaterialsNote(r.id, today, "request"),
		notePath: (host) => noteOf(host, r),
		writablePath: async (host) => {
			const now = await freshRequest(host, r);
			if (under(now.path, archiveRoot(host))) throw new Error("보관된 건은 자료를 바꿀 수 없어요.");
			return noteOf(host, now);
		},
	};
}
