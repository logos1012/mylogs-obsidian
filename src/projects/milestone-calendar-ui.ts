import { scheduleSource, type ScheduleItem } from "./schedule-dnd.ts";
import { Notice } from "obsidian";
import { ItemPopover } from "../ui/popover.ts";
import { askForm } from "../ui/modals.ts";
import { readProject } from "../pinboard/create-actions.ts";
import { saveMilestone } from "./milestone-actions.ts";
import { todayIsoLocal } from "../desk/model.ts";
import { parseFrontmatterText } from "../pinboard/model.ts";
import { activeRoot, archiveRoot, type ProjectsHost } from "./actions.ts";
import { hubLocation, parseProject } from "./model.ts";
import { scopeLookup, type ScopeLookup } from "../side.ts";
import { milestoneMarkers, markerState, type MilestoneMarker } from "./milestone-calendar.ts";
import { buildPlanIndex, type HubInput, type PlanIndex } from "../plan/structure.ts";
import { calendarTasks } from "./tasks.ts";

/** `scopeOf`: project id / name → 개인 / 회사, for lines linked with `(project:: …)` (`../side.ts`). */
export interface MilestoneCalendar { markers: MilestoneMarker[]; issues: { path: string; message: string }[]; scopeOf?: ScopeLookup; /** project id → title (hover help on linked lines) */ titleOf?: (id: string) => string | undefined; /** 프로젝트 → 마일스톤 → 할 일 (`../plan/structure.ts`) */ plan?: PlanIndex }
export function watchesMilestoneProjects(host: ProjectsHost, path: string): boolean {
	return [activeRoot(host), archiveRoot(host)].some(root => path === root || path.startsWith(root + "/"));
}
export async function loadMilestoneCalendar(host: ProjectsHost): Promise<MilestoneCalendar> {
	const projects = [], issues: MilestoneCalendar["issues"] = [], hubs: HubInput[] = [];
	const clean = (s: string) => s.replace(/^\/+|\/+$/g, "");
	const desk = clean(host.settings.deskCalendarFolder), wall = clean(host.settings.wallCalendarFolder);
	const states = new Map<string, string[]>();
	for (const f of host.app.vault.getMarkdownFiles()) {
		const d = f.path.startsWith(desk + "/") ? /\/(\d{4}-\d{2})\.md$/.exec(f.path) : null;
		const w = !d && f.path.startsWith(wall + "/") ? /\/(\d{4})\.md$/.exec(f.path) : null;
		if (d || w) {
			try {
				for (const t of calendarTasks(await host.app.vault.cachedRead(f), f.path, d ? "desk" : "wall", (d || w)![1])) if (t.id && t.state !== "moved") states.set(t.id, [...(states.get(t.id) ?? []), t.state]);
			} catch { /* a broken calendar file is reported by its own view */ }
			continue;
		}
		const loc = hubLocation(f.path, activeRoot(host), archiveRoot(host));
		if (!loc) continue;
		try {
			const text = await host.app.vault.read(f), raw = parseFrontmatterText(text), p = parseProject(raw.data, raw.body, loc, f.path);
			if (!p) continue;
			hubs.push({ id: p.id, title: p.title, name: p.name, path: p.path, scope: p.scope, status: p.status, archived: p.archived, text, source: p.milestoneSource, milestones: p.milestones ?? [] });
			if (p.milestoneError) issues.push({ path: p.path, message: p.milestoneError });
			for (const m of p.milestones ?? []) if (m.dueIssue) issues.push({ path: p.path, message: `${m.text}: ${m.dueIssue}` });
			projects.push(p);
		} catch { issues.push({ path: f.path, message: "프로젝트를 읽지 못했어요. 동기화·파일 상태를 확인해 주세요." }); }
	}
	const titles = new Map(projects.map((p) => [p.id, p.title] as [string, string]));
	const plan = buildPlanIndex(hubs, (id) => {
		const c = states.get(id);
		if (!c?.length) return undefined;
		return c.includes("done") ? "done" : c.every((x) => x === "cancelled") ? "cancelled" : "scheduled";
	});
	return { markers: milestoneMarkers(projects), issues, scopeOf: scopeLookup(projects), titleOf: (id) => titles.get(id), plan };
}

/** Color + diamond + label, separate from checkbox lists and their counters/drag handlers. */
export function renderMilestoneMarkers(parent: HTMLElement, markers: MilestoneMarker[], today: string, open: (path: string) => void, showDate = false, host?: ProjectsHost): void {
	if (!markers.length) return;
	const list = parent.createDiv({ cls: "ml-milestone-markers", attr: { role: "list", "aria-label": "프로젝트 마일스톤" } });
	for (const m of markers) {
		const state = markerState(m, today), status = state === "archived" ? "보관" : state === "done" ? "달성" : state === "overdue" ? "기한 지남" : "목표일";
		const row = list.createDiv({ attr: { role: "listitem" } });
		const button = row.createEl("button", { cls: `ml-milestone-marker is-${state}`, attr: { type: "button", "aria-label": `${m.date} 마일스톤 ${m.title}, ${m.projectTitle}, ${status}. 프로젝트 열기`, title: `${m.projectTitle} · ${m.date} · ${status}` } });
		button.createSpan({ cls: "ml-milestone-symbol", text: "◆", attr: { "aria-hidden": "true" } });
		const content = button.createSpan({ cls: "ml-milestone-content" });
		content.createSpan({ cls: "ml-milestone-title", text: `${showDate ? m.date.slice(5).replace("-", "/") + " " : ""}${m.title}` });
		// One line on the calendar; project and state are in the title and the popover.
		if (state === "done") content.createSpan({ cls: "ml-milestone-state", text: "✓" });
		if(host && !m.archived && m.source !== undefined) {
   const item: ScheduleItem = {kind:"milestone",projectPath:m.projectPath,projectId:m.projectId,line:m.line,title:m.title,source:m.source,date:m.date};
   // 날짜를 바꾸려면 끌어서 날짜 칸에 놓는다 (휴대폰은 살짝 길게 누른 뒤 끌기).
   scheduleSource(button,host,item);
   button.setAttr("title",`${m.projectTitle} · ${m.date} · ${status} · 끌어서 다른 날짜로 옮겨요`);
  }
  button.addEventListener("click", e => { e.stopPropagation(); if (host && !m.archived && m.source !== undefined) milestonePopover(button, host, m, status, open); else open(m.projectPath); });
	}
}
export function renderMilestoneIssues(parent: HTMLElement, issues: MilestoneCalendar["issues"], open: (path: string) => void): void {
	if (!issues.length) return;
	const group = parent.createEl("details", { cls: "ml-milestone-issues" });
	group.createEl("summary", { text: `마일스톤 날짜 확인 필요 ${issues.length}` });
	for (const issue of issues) {
		const b = group.createEl("button", { text: `${issue.path.split("/").pop()} · ${issue.message}`, attr: { type: "button" } });
		b.addEventListener("click", () => open(issue.path));
	}
}

/** Click on a calendar ◆: what it is, and edit its name/date or mark it done right there. */
function milestonePopover(anchor: HTMLElement, host: ProjectsHost, m: MilestoneMarker, status: string, open: (path: string) => void): void {
	const pop = new ItemPopover();
	pop.title = m.title;
	pop.badge = `마일스톤 · ${status}`;
	pop.row("프로젝트", m.projectTitle, () => open(m.projectPath));
	pop.row("날짜", m.date);
	const save = async (change: Parameters<typeof saveMilestone>[3], done: string) => {
		try {
			const { p } = await readProject(host, m.projectPath);
			await saveMilestone(host, p, m.source ?? "", change, todayIsoLocal());
			new Notice(done);
		} catch (err) {
			new Notice(err instanceof Error ? err.message : String(err));
		}
	};
	pop.addItem((i) => i.setTitle("이름·날짜 수정…").setIcon("pencil").onClick(async () => {
		const v = await askForm(host.app, {
			title: "마일스톤 수정",
			fields: [
				{ key: "text", label: "이름", type: "text", value: m.title },
				{ key: "due", label: "날짜", type: "date", value: m.date },
			],
			validate: (x) => (x.text ? [] : ["이름을 적어 주세요."]),
		});
		if (v) await save({ kind: "edit", line: m.line, text: v.text, due: v.due }, "마일스톤을 고쳤어요.");
	}));
	pop.addItem((i) => i.setTitle(m.done ? "달성 취소" : "달성으로 표시").setIcon("check").onClick(() => void save({ kind: "check", line: m.line, done: !m.done }, m.done ? "달성을 취소했어요." : "달성으로 표시했어요.")));
	pop.addSeparator();
	pop.addItem((i) => i.setTitle("프로젝트 열기").setIcon("folder-kanban").onClick(() => open(m.projectPath)));
	pop.sub = "끌어서 다른 날짜로 옮길 수도 있어요";
	pop.show(anchor);
}
