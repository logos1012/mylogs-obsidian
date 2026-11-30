/**
 * 마일스톤 보드 · 로드맵의 쓰기 (2026-11-30).
 *
 *  - 「＋ 할 일」: a new top-level hub row (linked to the 마일스톤 when there is one), then put on the
 *    month's 인박스 (Desk) or the month (Wall) — the usual project task flow, so the calendar copy and
 *    the hub reference are written exactly as when the task is scheduled from the project.
 *  - 「잇기」: an unlinked calendar task joins a project (and a 마일스톤). The calendar line (and its
 *    paired copies) get `(task::) (project::)`; the hub gets a reference row, which alone carries
 *    `(ms:: …)` (rule 「4」 A). One checked batch with the project's usual records.
 */
import { parseItem, splitLinesKeepEol, stripEol } from "../parser.ts";
import { getField, setFields } from "../line-edit.ts";
import { setFrontmatterScalar } from "../writer.ts";
import { prependChangeLog } from "../desk/ops.ts";
import { cleanFolder } from "../settings.ts";
import { commitBatch, type Write } from "../pinboard/batch.ts";
import { exclusive, readProject, vaultIO } from "../pinboard/create-actions.ts";
import { withProjectRollup } from "../pinboard/project-rollup.ts";
import type { ProjectsHost } from "./actions.ts";
import { projectRecordWrites, saveMilestoneLink } from "./milestone-actions.ts";
import { applyLinkChange } from "./milestone-links.ts";
import { readMilestones } from "./milestones.ts";
import { changeProjectTask, loadProjectTasks, newTaskId } from "./task-actions.ts";
import { appendHubTask, hubRows, hubTopRows, insertTaskAfter, taskTitle } from "./tasks.ts";

/**
 * 「＋ 할 일」 on a 마일스톤 card (`msLine`) or a project card (null): hub row, then the month `ym`.
 * `ym` null (Wall 인박스 「＋ 추가」): the hub row only — no month yet, so it shows in the Wall 인박스.
 */
export async function addPlannedTask(host: ProjectsHost, projectPath: string, msLine: number | null, title: string, ym: string | null, today: string): Promise<void> {
	const { p } = await readProject(host, projectPath);
	const id = newTaskId();
	const clean = taskTitle(title);
	if (msLine !== null) await saveMilestoneLink(host, p, p.milestoneSource ?? "", { kind: "addGroup", line: msLine, title: clean, taskId: id, projectId: p.id }, today);
	else await changeProjectTask(host, p, { kind: "add", text: clean, id }, today);
	if (ym === null) return;
	const now = await readProject(host, projectPath);
	const t = (await loadProjectTasks(host, now.p, now.text)).find((x) => x.kind === "hub" && x.id === id);
	if (!t) throw new Error("할 일은 프로젝트에 넣었지만 달에 올리지 못했어요. 프로젝트에서 배정해 주세요.");
	await changeProjectTask(host, now.p, { kind: "schedule", task: t, target: { kind: "month", month: ym } }, today);
}

export interface CalendarLineRef { path: string; index: number; line: string }

/**
 * 「잇기」: `lines` = the calendar line and its paired copies (same task). `msLine`: the 마일스톤 to
 * serve, or null for the project only. A line already linked to this project keeps its task id
 * (only the hub link changes); one linked to another project is refused.
 */
export async function linkCalendarTask(host: ProjectsHost, projectPath: string, msLine: number | null, lines: CalendarLineRef[], today: string): Promise<void> {
	if (!lines.length) return;
	return exclusive(host, async () => {
		const io = vaultIO(host.app), { p, text } = await readProject(host, projectPath);
		if (p.archived) throw new Error("보관한 프로젝트에는 잇지 않아요.");
		const body0 = lines[0].line.replace(/^\s*[-*+]\s+/, "");
		const item = parseItem(body0);
		if (item.kind !== "task") throw new Error("할 일만 프로젝트에 이을 수 있어요.");
		const had = getField(body0, "project");
		if (had && had !== p.id) throw new Error("이미 다른 프로젝트에 이어진 할 일이에요. 원본에서 확인해 주세요.");
		const id = getField(body0, "task") || newTaskId();
		const title = taskTitle(item.text.replace(/^\d{1,2}\/\d{1,2}(?:~\d{1,2}(?:\/\d{1,2})?)?\s+/, ""));
		const writes: Write[] = [];
		const desk = cleanFolder(host.settings.deskCalendarFolder), wall = cleanFolder(host.settings.wallCalendarFolder);
		const indexes = new Set<string>();
		const byPath = new Map<string, CalendarLineRef[]>();
		for (const l of lines) byPath.set(l.path, [...(byPath.get(l.path) ?? []), l]);
		for (const [path, refs] of byPath) {
			const before = await io.read(path);
			if (before === null) throw new Error(`달력 파일이 없어요: ${path}`);
			const rows = splitLinesKeepEol(before);
			for (const r of refs) {
				if (stripEol(rows[r.index] ?? "") !== r.line) throw new Error("달력 원본이 바뀌었어요. 다시 열어 주세요.");
				// `(ms:: …)` never on the calendar copy: it is the hub row's.
				const next = r.line.replace(/^(\s*[-*+]\s+)(.*)$/, (_, a: string, b: string) => a + setFields(b, { task: id, project: p.id, ms: "" }));
				rows[r.index] = next + rows[r.index].slice(r.line.length);
			}
			writes.push({ path, before, after: setFrontmatterScalar(rows.join(""), "updated", today) });
			indexes.add(path.startsWith(desk + "/") ? `${desk}/Desk Calendar Index.md` : `${wall}/Wall Calendar Index.md`);
		}
		let hub = text;
		if (!hubRows(hub).some((r) => r.id === id)) {
			const row = `- ${title} (task:: ${id}) (project:: ${p.id})`;
			const last = hubTopRows(hub).pop();
			hub = last ? insertTaskAfter(hub, last.key, row, false) : appendHubTask(hub, row);
		}
		let msName = "";
		if (msLine !== null) {
			const row = hubTopRows(hub).find((r) => r.id === id);
			if (!row) throw new Error("하위 할 일이에요. 프로젝트에서 그 묶음을 마일스톤에 이어 주세요.");
			const r = applyLinkChange(hub, readMilestones(hub).source, { kind: "link", line: msLine, rows: [{ key: row.key, line: row.line }] });
			hub = r.text;
			msName = readMilestones(hub).items.find((m) => m.line === msLine)?.text ?? "";
		}
		if (hub === text && !had) throw new Error("바뀐 것이 없어요.");
		const detail = `달력 할 일 잇기: ${title} → ${p.title}${msName ? ` · ◆ ${msName}` : ""}`;
		for (const path of indexes) {
			const before = await io.read(path);
			if (before !== null) writes.push({ path, before, after: prependChangeLog(before, today, `${p.id} ${detail}`) });
		}
		const audit = await projectRecordWrites(host, p, text, hub, "할 일 연결", detail, "실행 상태만 변경. 목표·마일스톤은 유지", today);
		await commitBatch(io, await withProjectRollup(host, [...writes, ...audit], today));
	});
}
