/** Shared bits of the 마일스톤 보드 (Desk) and the 로드맵 (Wall): the 「잇기」 picker and 「＋ 할 일」. */
import { type App, Notice } from "obsidian";
import { pickTarget, type PickItem } from "../ui/mobile.ts";
import { askForm } from "../ui/modals.ts";
import { shows, type SideMode } from "../side.ts";
import type { ProjectsHost } from "../projects/actions.ts";
import { addPlannedTask, linkCalendarTask, type CalendarLineRef } from "../projects/plan-actions.ts";
import { mdLabel, type PlanIndex, type PlanMilestone, type PlanProject } from "./structure.ts";

/** Projects a task can join: open (후보 · 진행 · 대기), not archived, on the shown side. */
export function linkableProjects(idx: PlanIndex | undefined, mode: SideMode): PlanProject[] {
	return (idx?.projects ?? []).filter((p) => !p.archived && ["진행", "대기", "후보"].includes(p.status) && shows(p.scope, mode))
		.sort((a, b) => Number(a.status !== "진행") - Number(b.status !== "진행") || a.title.localeCompare(b.title, "ko"));
}

type LinkPick = PickItem & { project: PlanProject; ms: PlanMilestone | null };
/** One searchable list: 「◆ 마일스톤」 rows (open ones) and 「프로젝트만」 rows. */
export async function pickLink(app: App, idx: PlanIndex | undefined, mode: SideMode, title: string): Promise<LinkPick | null> {
	const items: LinkPick[] = [];
	for (const p of linkableProjects(idx, mode)) {
		for (const m of p.milestones.filter((x) => !x.metric && !x.done)) items.push({ label: `◆ ${m.title}`, sub: `${p.title}${m.due ? ` · ${mdLabel(m.due)}` : ""}`, icon: "diamond", project: p, ms: m });
		items.push({ label: p.title, sub: `프로젝트만 (마일스톤 없이) · ${p.scope}`, icon: "folder-kanban", project: p, ms: null });
	}
	if (!items.length) {
		new Notice("이을 수 있는 프로젝트가 없어요. 진행 · 대기 · 후보 프로젝트를 먼저 만들어 주세요.");
		return null;
	}
	return pickTarget(app, title, items);
}

/** 「잇기」: pick, then write. `lines` = the line and its paired copies. True when saved. */
export async function linkFlow(host: ProjectsHost & { app: App }, idx: PlanIndex | undefined, mode: SideMode, text: string, lines: CalendarLineRef[], today: string): Promise<boolean> {
	const pick = await pickLink(host.app, idx, mode, `「${text}」 — 어느 마일스톤 · 프로젝트의 일인가요?`);
	if (!pick) return false;
	try {
		await linkCalendarTask(host, pick.project.path, pick.ms?.line ?? null, lines, today);
		new Notice(`「${text}」 → ${pick.ms ? `◆ ${pick.ms.title}` : pick.project.title}`, 2500);
		return true;
	} catch (e) {
		new Notice(e instanceof Error ? e.message : String(e));
		return false;
	}
}

/** 「＋ 할 일」 on a card: asks the title, writes the hub row (linked) and puts it on month `ym`. */
export async function addTaskFlow(host: ProjectsHost & { app: App }, project: PlanProject, ms: PlanMilestone | null, ym: string, today: string, where: string): Promise<boolean> {
	const v = await askForm(host.app, {
		title: ms ? `◆ ${ms.title}에 할 일 추가` : `${project.title}에 할 일 추가`,
		desc: `프로젝트 「${project.title}」의 할 일로 만들고 ${where}에 올려요. 제목은 한 줄로, 세부는 「 — 」 뒤에 적어요.`,
		fields: [{ key: "title", label: "할 일", type: "text", value: "" }],
		validate: (x) => (x.title.trim() ? [] : ["할 일을 적어 주세요."]),
		cta: "추가",
	});
	if (!v) return false;
	try {
		await addPlannedTask(host, project.path, ms?.line ?? null, v.title.trim(), ym, today);
		new Notice(`「${v.title.trim()}」 → ${where}`, 2500);
		return true;
	} catch (e) {
		new Notice(e instanceof Error ? e.message : String(e));
		return false;
	}
}

/**
 * Wall 인박스 「＋ 추가」 (2026-11-30): the title, then the 마일스톤 · 프로젝트. Written as a hub row of
 * that project with no month (`addPlannedTask` with ym null) — it then waits in the 인박스 to be
 * dragged onto a month. The project decides 개인 / 회사 (its `scope`). True when saved.
 */
export async function addBacklogFlow(host: ProjectsHost & { app: App }, idx: PlanIndex | undefined, mode: SideMode, today: string): Promise<boolean> {
	const v = await askForm(host.app, {
		title: "인박스에 할 일 추가",
		desc: "프로젝트의 할 일로 만들어요(그 프로젝트 허브의 「## 할 일」). 달은 나중에 달 칸으로 끌어 정해요. 제목은 한 줄로, 세부는 「 — 」 뒤에 적어요.",
		fields: [{ key: "title", label: "할 일", type: "text", value: "" }],
		validate: (x) => (x.title.trim() ? [] : ["할 일을 적어 주세요."]),
		cta: "다음 · 프로젝트 고르기",
	});
	if (!v) return false;
	const title = v.title.trim();
	const pick = await pickLink(host.app, idx, mode, `「${title}」 — 어느 마일스톤 · 프로젝트의 일인가요?`);
	if (!pick) return false;
	try {
		await addPlannedTask(host, pick.project.path, pick.ms?.line ?? null, title, null, today);
		new Notice(`「${title}」 → ${pick.project.title} 인박스${pick.ms ? ` (◆ ${pick.ms.title})` : ""}`, 3000);
		return true;
	} catch (e) {
		new Notice(e instanceof Error ? e.message : String(e));
		return false;
	}
}

/** 「할 일 n/m」 chip (nothing when there are none). */
export function progressChip(parent: HTMLElement, p: { done: number; total: number }, cls = "ml-plan-progress"): void {
	if (!p.total) return;
	const c = parent.createSpan({ cls: `${cls}${p.done === p.total ? " is-full" : ""}`, text: `할 일 ${p.done}/${p.total}` });
	c.setAttr("title", `이 마일스톤에 이어진 할 일 ${p.total}개 중 ${p.done}개 완료`);
}
