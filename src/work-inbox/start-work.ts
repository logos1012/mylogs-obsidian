/**
 * 예비 플랜의 업무 하나를 업무함에 연다 (05 AGENTS 「11-8」 2). 건 노트 · 등록부 · 달력 줄 · 허브와 프로젝트
 * 기록을 한 번에 저장한다: 읽은 뒤 하나라도 바뀌었으면 아무것도 쓰지 않는다.
 */

import { commitBatch, type Write } from "../pinboard/batch.ts";
import { exclusive, readProject, vaultIO } from "../pinboard/create-actions.ts";
import { withProjectRollup } from "../pinboard/project-rollup.ts";
import { DESK_INDEX_FILE } from "../desk/actions.ts";
import { appendLines, prependChangeLog, touchUpdated } from "../desk/ops.ts";
import { addIndexChange, formatNewLine, insertIntoMonth } from "../wall/edit.ts";
import { setFrontmatterScalar } from "../writer.ts";
import { cleanFolder } from "../settings.ts";
import { nameProblem, type Project } from "../projects/model.ts";
import { projectRecordWrites } from "../projects/milestone-actions.ts";
import { type InboxSide, parseRequestNote, registrySetStatus } from "./model.ts";
import { newWorkNote, nextRequestId, type PlanItem, removePlanItem, setCurrentWork, workCalendarText } from "./plan.ts";
import { registryOf, type WorkHost, type WorkInboxStore } from "./store.ts";

export interface StartWork {
	title: string;
	outcome: string;
	/** 다시 볼 날 (오늘보다 뒤). */
	due: string;
	/** 예비 플랜에서 온 업무면 그 줄 (저장할 때 플랜에서 뺀다). */
	item?: PlanItem;
}

/** 화면이 저장 전에 보여 줄 문제들. */
export function startProblems(v: { title: string; outcome: string; due: string }, today: string): string[] {
	const out: string[] = [];
	const name = nameProblem(v.title ?? "");
	if (name) out.push(name);
	if (!v.outcome?.trim()) out.push("남길 결과물을 적어 주세요.");
	if (!/^\d{4}-\d{2}-\d{2}$/.test(v.due ?? "")) out.push("다시 볼 날을 골라 주세요.");
	else if (v.due <= today) out.push("다시 볼 날은 내일부터 고를 수 있어요.");
	return out;
}

/** Returns the new 건's id. Throws with a Korean reason; nothing is written then. */
export async function startWork(host: WorkHost, store: WorkInboxStore, project: Project, w: StartWork, today: string): Promise<string> {
	const problems = startProblems(w, today);
	if (problems.length) throw new Error(problems.join("\n"));
	const id = await exclusive(host, async () => {
		const io = vaultIO(host.app);
		const { p, text } = await readProject(host, project.path);
		if (p.id !== project.id || p.archived) throw new Error("프로젝트가 바뀌었거나 보관됐어요. 다시 열어 주세요.");
		const must = async (path: string) => {
			const t = await io.read(path);
			if (t === null) throw new Error(`필요한 파일이 없어요: ${path}`);
			return t;
		};
		store.invalidateAll();
		const snap = await store.load();
		const side: InboxSide = p.scope === "회사" ? "회사" : "개인";
		const root = registryOf(snap.roots, { side });
		// 순번은 두 업무함을 합쳐 센다. 한쪽 업무함은 아직 없을 수 있다.
		const regs = (await Promise.all(snap.roots.map((r) => io.read(r.registryPath)))).filter((t): t is string => t !== null);
		const reg = await must(root.registryPath);
		const id = nextRequestId(today, regs, [...snap.byId.keys()]);
		const title = w.title.trim();
		const work = side === "회사";

		// 달력 줄: 그 달 Desk가 있으면 Desk, 없으면 Wall.
		const ym = w.due.slice(0, 7), y = +ym.slice(0, 4), m = +ym.slice(5, 7);
		const line = workCalendarText({ id, title, projectTitle: p.title }, work);
		const deskRoot = cleanFolder(host.settings.deskCalendarFolder), wallRoot = cleanFolder(host.settings.wallCalendarFolder);
		const deskPath = `${deskRoot}/${ym.slice(0, 4)}/${ym}.md`, desk = await io.read(deskPath);
		const writes: Write[] = [];
		let anchor: string;
		if (desk !== null) {
			const r = appendLines(desk, y, m, { kind: "day", date: w.due }, [`- [ ] ${line}`]);
			if (!r.ok) throw new Error(`Desk Calendar에 ${w.due} 칸이 없어요.`);
			const t = touchUpdated(r.text, today);
			if (!t.ok) throw new Error(`Desk Calendar를 고치지 못했어요 (${t.reason}).`);
			writes.push({ path: deskPath, before: desk, after: t.text });
			const ip = `${deskRoot}/${DESK_INDEX_FILE}`, idx = await io.read(ip);
			if (idx !== null) writes.push({ path: ip, before: idx, after: prependChangeLog(idx, today, `업무함 ${id} 할 일 → ${w.due}: ${title}`) });
			anchor = `${deskPath.replace(/\.md$/, "")}#${w.due}`;
		} else {
			const wp = `${wallRoot}/${ym.slice(0, 4)}.md`, wall = await must(wp);
			const r = insertIntoMonth(wall, y, m, formatNewLine({ kind: "task", date: `${w.due.slice(5, 7)}/${w.due.slice(8)}`, text: line }));
			if (!r.ok) throw new Error(`Wall Calendar에 ${ym} 칸이 없어요.`);
			writes.push({ path: wp, before: wall, after: setFrontmatterScalar(r.text, "updated", today) });
			const ip = `${wallRoot}/Wall Calendar Index.md`, idx = await io.read(ip);
			if (idx !== null) writes.push({ path: ip, before: idx, after: addIndexChange(idx, today, `업무함 ${id} 할 일 → ${w.due}: ${title}`) });
			anchor = `${wp.replace(/\.md$/, "")}#${ym}`;
		}

		const notePath = `${root.root}/${today.slice(0, 4)}/${today} ${title}/${title}.md`;
		if ((await io.read(notePath)) !== null) throw new Error("오늘 같은 이름으로 연 업무가 이미 있어요.");
		const note = newWorkNote({ id, title, outcome: w.outcome.trim(), due: w.due, project: p.id, projectTitle: p.title, calendar: anchor, requester: "본인", detail: w.item?.detail, today });
		const re = registrySetStatus(reg, parseRequestNote(notePath, note, side)!, "작성 중", today, `${id} 「${title}」 시작 (프로젝트 ${p.id}, 다시 볼 날 ${w.due})`);
		if (!re.ok) throw new Error(re.reason);
		writes.push({ path: notePath, before: null, after: note });
		writes.push({ path: root.registryPath, before: reg, after: re.text.replace(" · 등록부에 없던 행을 노트로 만듦", "") });

		const hub = setCurrentWork(w.item ? removePlanItem(text, w.item) : text, id, title);
		writes.push(...(await projectRecordWrites(host, p, text, hub, "업무 열기", `업무 열기: 「${title}」 (${id})`, `다시 볼 날 ${w.due}`, today)));
		await commitBatch(io, await withProjectRollup(host, writes, today));
		return id;
	});
	store.invalidateAll();
	return id;
}
