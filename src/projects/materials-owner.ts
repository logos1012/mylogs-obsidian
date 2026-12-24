/**
 * Whose 「참고자료」 it is: a project (here) or a 업무함 건 (`../work-inbox/materials-owner.ts`).
 * Uploading, folders, opening and the screen know only this.
 */

import { readProject } from "../pinboard/create-actions.ts";
import { activeRoot, archiveRoot, type ProjectsHost } from "./actions.ts";
import { MATERIALS_NOTE, newMaterialsNote, projectDir } from "./materials.ts";
import { hubLocation, type Project } from "./model.ts";

export interface MaterialsOwner {
	/** Stable name for what waits on this device: the project id, `request:{건 id}`. */
	key: string;
	/** The list is shown and files open, nothing else. */
	readOnly: boolean;
	/** S3 folder under `private/projects/`. Throws without a usable id. */
	dir(): string;
	newNote(today: string): string;
	/** The note as the screen knows its owner (it may not exist yet). */
	notePath(host: ProjectsHost): Promise<string>;
	/** The note to write now: the owner is found again by id. Throws when it is gone or read-only. */
	writablePath(host: ProjectsHost): Promise<string>;
}

const pathIn = (p: Pick<Project, "folder">) => `${p.folder}/${MATERIALS_NOTE}`;

/** The project as it is now, found by id when it was renamed or moved meanwhile. */
async function freshProject(host: ProjectsHost, p: Project): Promise<Project> {
	const paths = [p.path, ...host.app.vault.getMarkdownFiles().map((f) => f.path).filter((x) => x !== p.path && hubLocation(x, activeRoot(host), archiveRoot(host)))];
	for (const path of paths) {
		const now = await readProject(host, path).catch(() => null);
		if (now && now.p.id === p.id) return now.p;
	}
	throw new Error("프로젝트를 찾지 못했어요.");
}

export function projectOwner(p: Project): MaterialsOwner {
	return {
		key: p.id,
		readOnly: p.archived,
		dir: () => projectDir(p.id),
		newNote: (today) => newMaterialsNote(p.id, today),
		notePath: async () => pathIn(p),
		writablePath: async (host) => {
			const now = await freshProject(host, p);
			if (now.archived) throw new Error("보관된 프로젝트는 자료를 바꿀 수 없어요.");
			return pathIn(now);
		},
	};
}
