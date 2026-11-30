/**
 * 목표 → 프로젝트 → 마일스톤 → 할 일 (2026-11-30): which project and which 마일스톤 a calendar line
 * serves, read from the hubs only (rule 「4」 A: `(ms:: …)` lives on the hub row, never on the
 * calendar copy). Pure: no Obsidian imports.
 *
 *   calendar line `(project:: P) (task:: T)` → hub P, row T (or its 묶음) `(ms:: M)` → 마일스톤 M
 */
import type { Milestone } from "../projects/milestones.ts";
import { milestoneKind } from "../projects/milestones.ts";
import { hubTopRows } from "../projects/tasks.ts";
import { getField } from "../line-edit.ts";
import { asSide, type Side } from "../side.ts";

export interface PlanMilestone {
	projectId: string;
	/** `(ms:: M-…)`, or "" when the 마일스톤 has no id yet (no row can point at it). */
	id: string;
	line: number;
	title: string;
	due?: string;
	done: boolean;
	metric: boolean;
	/** 「할 일 n/m」 over every linked row (calendar copies included). */
	progress: { done: number; total: number };
}
export interface PlanProject {
	id: string;
	title: string;
	name: string;
	path: string;
	scope: Side;
	status: string;
	archived: boolean;
	/** The hub's `## 마일스톤` source (for checked saves). */
	source?: string;
	milestones: PlanMilestone[];
}
export interface PlanIndex {
	projects: PlanProject[];
	project(ref: string): PlanProject | undefined;
	/** The 마일스톤 id a task of `projectId` serves (its row's, or its 묶음's), or undefined. */
	msOf(projectId: string, taskId: string): string | undefined;
	milestone(projectId: string, ms: string): PlanMilestone | undefined;
}

export interface HubInput {
	id: string; title: string; name: string; path: string; scope: string; status: string; archived: boolean;
	text: string; source?: string; milestones: Milestone[];
}
type State = "scheduled" | "done" | "moved" | "cancelled";

/** task id → ms id for one hub (a 하위 row follows its 묶음). */
export function hubMsMap(text: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const r of hubTopRows(text)) {
		if (!r.ms) continue;
		if (r.id) out.set(r.id, r.ms);
		for (const c of r.children) if (c.id) out.set(c.id, r.ms);
	}
	return out;
}

/** The box of a checkbox line (`- [x] …`), or undefined for a reference row. */
function boxState(line: string): State | undefined {
	const b = /^\s*[-*+]\s+\[(.)\]/.exec(line)?.[1];
	if (b === undefined) return undefined;
	return b === "x" || b === "X" ? "done" : b === "-" ? "cancelled" : b === ">" ? "moved" : "scheduled";
}

/**
 * `calendarState(taskId)`: the state of that task's calendar copies (done if any is done, let go if
 * all are), undefined when it has none.
 */
export function buildPlanIndex(hubs: HubInput[], calendarState: (taskId: string) => State | undefined): PlanIndex {
	const projects: PlanProject[] = [];
	const maps = new Map<string, Map<string, string>>();
	for (const h of hubs) {
		const rows = hubTopRows(h.text);
		maps.set(h.id, hubMsMap(h.text));
		const progressOf = (ms: string) => {
			let done = 0, total = 0;
			const count = (u: { id: string; line: string; ref: boolean }) => {
				const st = u.ref ? (u.id ? calendarState(u.id) : undefined) : boxState(u.line);
				if (st === "cancelled" || st === "moved") return;
				total++;
				if (st === "done") done++;
			};
			for (const r of rows) if (ms && r.ms === ms) { if (r.children.length) r.children.forEach(count); else count(r); }
			return { done, total };
		};
		projects.push({
			id: h.id, title: h.title, name: h.name, path: h.path, scope: asSide(h.scope), status: h.status, archived: h.archived, source: h.source,
			milestones: h.milestones.map((m) => ({ projectId: h.id, id: m.ms ?? "", line: m.line, title: m.text, due: m.due && !m.dueIssue ? m.due : undefined, done: m.done, metric: milestoneKind(m) === "metric", progress: progressOf(m.ms ?? "") })),
		});
	}
	const byRef = new Map<string, PlanProject>();
	for (const p of projects) for (const k of [p.id, p.title, p.name, p.path, p.path.replace(/\.md$/, "")]) if (k && !byRef.has(k)) byRef.set(k, p);
	const project = (ref: string) => byRef.get(ref.trim().replace(/^\[\[|\]\]$/g, "").split("|")[0]);
	return {
		projects,
		project,
		msOf: (pid, tid) => maps.get(pid)?.get(tid),
		milestone: (pid, ms) => projects.find((p) => p.id === pid)?.milestones.find((m) => m.id === ms),
	};
}

/** A project the plan views give a row: not archived and 상태 진행. */
export const isActiveProject = (p: Pick<PlanProject, "archived" | "status">): boolean => !p.archived && p.status === "진행";

export interface Placement { project?: PlanProject; milestone?: PlanMilestone }
/** Where a calendar line (its body or whole line) belongs. */
export function placeLine(line: string, idx: PlanIndex | undefined): Placement {
	if (!idx) return {};
	const ref = getField(line, "project");
	if (!ref) return {};
	const project = idx.project(ref);
	if (!project) return {};
	const task = getField(line, "task");
	const ms = task ? idx.msOf(project.id, task) : undefined;
	return { project, milestone: ms ? idx.milestone(project.id, ms) : undefined };
}

export interface MsBucket<T> { milestone?: PlanMilestone; items: T[] }
export interface ProjectBucket<T> { project: PlanProject; buckets: MsBucket<T>[]; count: number }
export interface Grouped<T> { projects: ProjectBucket<T>[]; unlinked: T[] }

/**
 * Items by project, then by 마일스톤 (by due date; 「마일스톤 없음」 last). `extra`: 마일스톤 to show even
 * with no item (e.g. due this month), each under its project. Projects by scope (회사 first), then title.
 */
export function groupPlan<T>(items: T[], lineOf: (t: T) => string, idx: PlanIndex | undefined, extra: PlanMilestone[] = []): Grouped<T> {
	const unlinked: T[] = [];
	const byProject = new Map<string, { project: PlanProject; ms: Map<string, MsBucket<T>> }>();
	const bucket = (p: PlanProject, m?: PlanMilestone) => {
		let g = byProject.get(p.id);
		if (!g) byProject.set(p.id, (g = { project: p, ms: new Map() }));
		const k = m ? `${m.line}` : "";
		let b = g.ms.get(k);
		if (!b) g.ms.set(k, (b = { milestone: m, items: [] }));
		return b;
	};
	for (const m of extra) {
		const p = idx?.projects.find((x) => x.id === m.projectId);
		if (p) bucket(p, m);
	}
	for (const t of items) {
		const pl = placeLine(lineOf(t), idx);
		if (!pl.project) { unlinked.push(t); continue; }
		bucket(pl.project, pl.milestone).items.push(t);
	}
	const msOrder = (a: MsBucket<T>, b: MsBucket<T>) =>
		Number(!a.milestone) - Number(!b.milestone) || (a.milestone?.due ?? "9999").localeCompare(b.milestone?.due ?? "9999") || (a.milestone?.line ?? 0) - (b.milestone?.line ?? 0);
	const projects = [...byProject.values()]
		.map((g) => ({ project: g.project, buckets: [...g.ms.values()].sort(msOrder), count: [...g.ms.values()].reduce((n, b) => n + b.items.length, 0) }))
		.sort((a, b) => Number(a.project.scope !== "회사") - Number(b.project.scope !== "회사") || a.project.title.localeCompare(b.project.title, "ko"));
	return { projects, unlinked };
}

/** `11/25` from an ISO date. */
export const mdLabel = (iso: string): string => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;
