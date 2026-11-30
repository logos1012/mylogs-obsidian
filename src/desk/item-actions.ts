/**
 * Desk Calendar day-line actions outside the Desk view (Daily Pad 「Desk Calendar에서 온 일」,
 * 2026-11-30): 고치기, 내일로, 다른 날, 먼 달로, 서랍에, 쪼개기, 놓아주기, 시각 정하기. The same plans
 * the Desk view runs (`./ops.ts`), written with `runDeskPlan` (dry run → write → change log).
 */

import { type App, normalizePath, Notice, TFile } from "obsidian";
import { addDays } from "../parser.ts";
import { contentText, splitContent, TIME_LEAD_RE, normalizeTime } from "../line-edit.ts";
import { joinTitle, splitTitle, TITLE_SOFT_MAX } from "../title.ts";
import { askForm } from "../ui/modals.ts";
import { askWhen } from "../drawer/modals.ts";
import { deskMonthPath, type DeskHost, runDeskPlan } from "./actions.ts";
import { askThirdMove, pickDate, pickMonth, promptText } from "./modals.ts";
import { type DeskItem, findPairAlloc, mondayOf, type MonthData, parseMonthFile, parseMonthKey, shiftMonth } from "./model.ts";
import { movedCount, pairedCopies, planDrawer, planEdit, planFuture, planLetGo, planMoveDay, planSplit, planToDeskMonth, type Plan } from "./ops.ts";
import { getField } from "../line-edit.ts";
import { scheduleLinkedProjectTask } from "../projects/task-actions.ts";
import type { ProjectsHost } from "../projects/actions.ts";

export interface DeskLineCtx {
	host: DeskHost;
	it: DeskItem;
	months: MonthData[];
	today: string;
}

/** The Desk month files around `date` (its month ±1), parsed. */
export async function loadDeskMonths(host: DeskHost, date: string): Promise<MonthData[]> {
	const out: MonthData[] = [];
	for (const n of [-1, 0, 1]) {
		const key = shiftMonth(date.slice(0, 7), n);
		const f = host.app.vault.getAbstractFileByPath(deskMonthPath(host, key));
		if (!(f instanceof TFile)) continue;
		const ym = parseMonthKey(key)!;
		out.push(parseMonthFile(await host.app.vault.cachedRead(f), ym.year, ym.month));
	}
	return out;
}

/** The DeskItem of a rendered day line (by index, then by the same text in that day). */
export function findDayItem(months: MonthData[], date: string, index: number, line: string): DeskItem | null {
	const day = months.find((m) => m.key === date.slice(0, 7))?.days.get(date) ?? [];
	return day.find((x) => x.index === index && x.line === line) ?? day.find((x) => x.line === line) ?? null;
}

async function run(c: DeskLineCtx, plan: Plan): Promise<boolean> {
	try {
		await runDeskPlan(c.host, plan);
		return true;
	} catch (e) {
		new Notice(e instanceof Error ? e.message : String(e));
		return false;
	}
}

function deskFileExists(host: DeskHost, key: string): boolean {
	return host.app.vault.getAbstractFileByPath(deskMonthPath(host, key)) instanceof TFile;
}

/** 루트 「5」 8: the third postpone asks 의무 · 가치 first. false = do not move. */
async function thirdMoveGate(c: DeskLineCtx): Promise<boolean> {
	const n = movedCount(c.it.line);
	if (n < 2) return true;
	const a = await askThirdMove(c.host.app, c.it.item.text, n);
	if (a === "proceed") return true;
	if (a === "letgo") await deskLetGo(c);
	else if (a === "split") await deskSplit(c);
	return false;
}

/** 「다른 날」 to `date`: `[>] … → MM/DD (moved:: n+1)` here, a copy there. */
export async function deskMoveDay(c: DeskLineCtx, date: string): Promise<boolean> {
	if (!c.it.date || date === c.it.date) return false;
	if (!deskFileExists(c.host, date.slice(0, 7))) {
		new Notice(`${date.slice(0, 7)} Desk Calendar 파일이 없어요. 먼 달이면 「먼 달로…」를 골라 주세요.`);
		return false;
	}
	if (!(await thirdMoveGate(c))) return false;
	const pair = c.it.monday && mondayOf(date) === c.it.monday ? findPairAlloc(c.it, c.months) : null;
	return run(c, planMoveDay(c.it, date, pair, c.today));
}

export async function deskTomorrow(c: DeskLineCtx): Promise<boolean> {
	return deskMoveDay(c, addDays(c.it.date!, 1));
}

export async function deskOtherDay(c: DeskLineCtx): Promise<boolean> {
	const date = await pickDate(c.host.app, "다른 날로 옮기기", addDays(c.it.date!, 1), `「${splitTitle(c.it.item.text).title}」을(를) 옮길 날을 골라요.`);
	if (!date) return false;
	return deskMoveDay(c, date);
}

export async function deskFuture(c: DeskLineCtx): Promise<boolean> {
	if (!(await thirdMoveGate(c))) return false;
	const ym = await pickMonth(c.host.app, "먼 달로 (Wall Calendar)", shiftMonth(c.it.file, 1), `「${splitTitle(c.it.item.text).title}」을(를) 보낼 달을 골라요.`);
	if (!ym || !parseMonthKey(ym)) return false;
	if (deskFileExists(c.host, ym)) {
		new Notice(`${ym}은(는) Desk Calendar가 이미 있는 달이에요. 「다른 날…」로 날짜를 골라 주세요.`);
		return false;
	}
	return run(c, planFuture(c.it, ym, normalizePath(`${c.host.settings.wallCalendarFolder}/${ym.slice(0, 4)}.md`), c.today));
}

/**
 * 「다른 달로」 (2026-11-30): an 인박스 line to month `ym` — Desk 「이달 중」 when that month has a Desk
 * file (`planToDeskMonth`), else the Wall month (`planFuture`). A line linked to a project goes
 * through the project flow (log · 등록부). Lines placed on a week or a day use 「다른 날」 instead.
 */
export async function deskToMonth(c: DeskLineCtx, ym: string): Promise<boolean> {
	if (!parseMonthKey(ym)) return false;
	if (ym === c.it.file) {
		new Notice("같은 달이에요.");
		return false;
	}
	if (ym < c.today.slice(0, 7)) {
		new Notice("지난 달로는 옮기지 않아요.");
		return false;
	}
	if (c.it.section !== "during" || c.it.item.assignWeek.length || c.it.item.assignRaw.length) {
		new Notice("주나 날짜에 배정한 일이에요. 「다른 날…」을 쓰거나, 배정을 먼저 빼 주세요.");
		return false;
	}
	if (!(await thirdMoveGate(c))) return false;
	if (getField(c.it.line, "task") && getField(c.it.line, "project")) {
		try {
			if (await scheduleLinkedProjectTask(c.host as unknown as ProjectsHost, deskMonthPath(c.host, c.it.file), c.it.index, c.it.line, ym, c.today)) return true;
		} catch (e) {
			new Notice(e instanceof Error ? e.message : String(e));
			return false;
		}
	}
	if (deskFileExists(c.host, ym)) return run(c, planToDeskMonth(c.it, ym, deskMonthPath(c.host, ym).replace(/\.md$/, ""), c.today));
	return run(c, planFuture(c.it, ym, normalizePath(`${c.host.settings.wallCalendarFolder}/${ym.slice(0, 4)}.md`), c.today));
}

export async function deskOtherMonth(c: DeskLineCtx): Promise<boolean> {
	const ym = await pickMonth(c.host.app, "다른 달로", shiftMonth(c.it.file, 1), `「${splitTitle(c.it.item.text).title}」을(를) 보낼 달을 골라요. Desk Calendar가 있는 달이면 그 달 인박스(이달 중), 없으면 Wall Calendar로 가요.`);
	return ym ? deskToMonth(c, ym) : false;
}

export async function deskDrawer(c: DeskLineCtx): Promise<boolean> {
	const a = await askWhen(c.host.app, c.it.item.text);
	if (!a) return false;
	if (a.kind === "letgo") return deskLetGo(c);
	return run(c, planDrawer(c.it, normalizePath(c.host.settings.drawerPath), c.today, a.when));
}

export async function deskSplit(c: DeskLineCtx): Promise<boolean> {
	const v = await promptText(c.host.app, "쪼개기", {
		desc: `「${c.it.item.text}」을(를) 더 작은 다음 행동으로 나눠요. 한 줄에 하나씩 적어요.`,
		placeholder: "예: 자료 목록 만들기\n첫 단락 쓰기",
		multiline: true,
		okText: "쪼개기",
	});
	const parts = (v ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
	return parts.length ? run(c, planSplit(c.it, parts, c.today)) : false;
}

export async function deskLetGo(c: DeskLineCtx): Promise<boolean> {
	const why = await promptText(c.host.app, "놓아주기", {
		desc: `「${c.it.item.text}」을(를) 하지 않기로 해요. 이유를 한 줄로 남겨요.`,
		placeholder: "예: 지금 목표와 관계없음",
		okText: "놓아주기",
	});
	return why ? run(c, planLetGo(c.it, why, c.today)) : false;
}

/** 고치기: 제목 · 세부 · 시각 (the paired 이번 주 / 인박스 copies follow the text). */
export async function deskEdit(c: DeskLineCtx, app: App = c.host.app): Promise<boolean> {
	const body = c.it.line.replace(/^\s*[-*+]\s+/, "");
	const cur = contentText(body, TIME_LEAD_RE);
	const parts = splitTitle(cur);
	const lead = splitContent(body, TIME_LEAD_RE).lead.trim();
	const copies = pairedCopies(c.it, c.months);
	const v = await askForm(app, {
		title: `Desk Calendar 줄 고치기 · ${c.it.date}`,
		desc: copies.length ? `배정된 다른 칸(${copies.length}줄)도 같이 고쳐요. 정본은 Desk Calendar예요.` : "정본은 Desk Calendar예요. 거기 줄이 바뀌어요.",
		fields: [
			{ key: "title", label: "제목", type: "text", value: parts.title, desc: `한눈에 보이게 한 줄로 (${TITLE_SOFT_MAX}자 안팎).` },
			{ key: "detail", label: "세부", type: "textarea", value: parts.detail, placeholder: "장소·연락처·메모 (선택). 마우스를 올리면 보여요." },
			{ key: "time", label: "시각", type: "text", value: lead, placeholder: "10:00 또는 10:00~12:00 (비우면 없음)" },
		],
		validate: (x) => {
			const out: string[] = [];
			if (!x.title.trim()) out.push("제목을 적어 주세요.");
			if (normalizeTime(x.time) === null) out.push("시각은 HH:MM 형식이에요 (예: 09:30, 14:00~15:00).");
			return out;
		},
	});
	if (!v) return false;
	const text = joinTitle(v.title, v.detail);
	const time = normalizeTime(v.time) ?? "";
	const change = { text: text !== cur ? text : undefined, time: time !== lead ? time : undefined };
	if (change.text === undefined && change.time === undefined) return false;
	return run(c, planEdit(c.it, change, copies, null, c.today));
}

/** 시간표: set (or clear, "") the leading time of the line — this line only. */
export async function deskSetTime(c: DeskLineCtx, time: string): Promise<boolean> {
	return run(c, planEdit(c.it, { time }, [], null, c.today));
}
