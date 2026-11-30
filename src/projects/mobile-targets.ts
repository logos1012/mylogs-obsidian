/**
 * Project status change on a phone (계획 「11」): the kanban's drop zones as a picker.
 * `projectStatusTargets` lists the columns whose `dropZone` accepts the card (`view.ts`: not
 * archived, another column), and `runProjectTarget` calls what the drop calls (`moveTo`). Pure;
 * tested in `test/mobile-targets.test.ts`.
 */

import { columnOf, type Project, type ProjectState, PROJECT_STATES, STOPPED } from "./model.ts";
import { withRo } from "./ops.ts";

const HINT: Record<ProjectState, string> = {
	후보: "해 볼까 하는 것",
	진행: "지금 하는 것",
	대기: "남의 답·조건을 기다림",
	보류: "잠시 내려 둠",
	완료: "완료하고 Archive Box로 보관",
	중단: "하지 않기로 함 · 이유를 적고 Archive Box로 보관",
};

export interface ProjectTarget {
	status: ProjectState;
	label: string;
	sub: string;
}

/** Label of a status choice: 완료 · 중단 open their archive flows (「…하고 보관…」 / 「중단하기…」). */
export function statusChoiceLabel(s: ProjectState): string {
	return s === "완료" ? "완료하고 보관…" : s === STOPPED ? "중단하기…" : withRo(s);
}

/** Every other column, then 「중단하기…」 (the 중단 flow, not a column). */
export function projectStatusTargets(p: Pick<Project, "status" | "archived">): ProjectTarget[] {
	if (p.archived) return [];
	const cur = columnOf(p);
	return PROJECT_STATES.filter((s) => s !== cur).map((s) => ({ status: s, label: statusChoiceLabel(s), sub: HINT[s] }));
}

export interface ProjectMoveApi<P> {
	/** kanban drop: `moveTo(project, status)`; 중단 opens 「중단하기」. */
	moveTo(p: P, status: ProjectState): Promise<unknown>;
}

export function runProjectTarget<P>(t: ProjectTarget, p: P, api: ProjectMoveApi<P>): Promise<unknown> {
	return api.moveTo(p, t.status);
}
