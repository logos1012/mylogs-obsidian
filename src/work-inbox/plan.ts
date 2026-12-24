/**
 * 프로젝트 ↔ 업무함 (05 AGENTS 「11-8」): 프로젝트에는 허브 `### 예비 플랜`(다음 업무 후보)만 두고,
 * 업무는 하나씩 개인·회사 업무함의 건(`project: P-…`)으로 진행한다.
 *
 * Pure module (no Obsidian imports) so it can be unit-tested with `node --test`.
 */

import { splitLinesKeepEol, stripEol } from "../parser.ts";
import { yamlScalar } from "../projects/ops.ts";
import { effectiveReceived, isEnded, sortActive, type WorkRequest } from "./model.ts";

export const PLAN_HEADING = "예비 플랜";
/** 개인 업무함에 동시에 열어 두는 업무 수 (「11-8」 3). 넘으면 알리기만 하고 막지 않는다. */
export const OPEN_LIMIT = 3;

/** 이 프로젝트의 건: 진행 중(마감 빠른 순)과 끝난 것(최신 먼저). */
export function projectRequests(all: WorkRequest[], projectId: string): { open: WorkRequest[]; ended: WorkRequest[] } {
	const mine = projectId ? all.filter((r) => r.project === projectId) : [];
	return {
		open: sortActive(mine.filter((r) => !isEnded(r.status))),
		ended: mine.filter((r) => isEnded(r.status)).sort((a, b) => (effectiveReceived(b) || b.id).localeCompare(effectiveReceived(a) || a.id)),
	};
}

/** `## 메모`의 `- **내일 할 한 줄:** …`. 괄호 안내문만 있으면 빈 것으로 본다. */
export function tomorrowLine(r: Pick<WorkRequest, "sections">): string {
	for (const l of (r.sections.get("메모") ?? "").split("\n")) {
		const m = /^\s*[-*+]\s+(?:\*\*)?내일 할 한 줄\s*[:：]?\s*(?:\*\*)?\s*[:：]?\s*(.*)$/.exec(l);
		if (m) return /^\(.*\)$/.test(m[1].trim()) ? "" : m[1].trim();
	}
	return "";
}

export interface PlanItem {
	/** 0-based line index in the hub text. */
	index: number;
	/** The line as read (conflict check). */
	line: string;
	title: string;
	detail: string;
}

const ITEM_RE = /^(?:\d+[.)]|[-*+])\s+(.*)$/;

/** `## 예비 플랜` or `### 예비 플랜`: the top-level list items, in order. */
export function readPlan(hub: string): PlanItem[] {
	const lines = splitLinesKeepEol(hub).map(stripEol);
	const out: PlanItem[] = [];
	let level = 0, fence = false, comment = false;
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		if (/^\s*(```|~~~)/.test(l)) { fence = !fence; continue; }
		if (fence) continue;
		if (comment || /^\s*<!--/.test(l)) { comment = !l.includes("-->"); continue; }
		const h = /^(#{1,6})\s+(.+?)\s*$/.exec(l);
		if (h) {
			if (level && h[1].length <= level) break;
			if (!level && h[2] === PLAN_HEADING) level = h[1].length;
			continue;
		}
		const m = level ? ITEM_RE.exec(l) : null;
		if (!m) continue;
		const body = m[1].trim();
		const bold = /^\*\*(.+?)\*\*\s*(?:[—–:-]\s*)?(.*)$/.exec(body);
		const plain = /^(.+?)\s+[—–]\s+(.*)$/.exec(body);
		const title = (bold?.[1] ?? plain?.[1] ?? body).trim();
		if (title) out.push({ index: i, line: l, title, detail: (bold?.[2] ?? plain?.[2] ?? "").trim() });
	}
	return out;
}

/** Remove one item (with its nested lines) and renumber the rest. Throws when the line changed. */
export function removePlanItem(hub: string, item: Pick<PlanItem, "index" | "line">): string {
	const lines = splitLinesKeepEol(hub);
	if (stripEol(lines[item.index] ?? "") !== item.line) throw new Error("예비 플랜이 그새 바뀌었어요. 다시 열어 주세요.");
	let end = item.index + 1;
	while (end < lines.length && /^\s+\S/.test(stripEol(lines[end]))) end++;
	lines.splice(item.index, end - item.index);
	const next = lines.join("");
	let n = 0;
	const out = splitLinesKeepEol(next);
	for (const it of readPlan(next)) if (/^\d+[.)]/.test(it.line)) out[it.index] = out[it.index].replace(/^\d+/, String(++n));
	return out.join("");
}

/** `## 현재 상태`의 `- **지금 하는 업무:** …` 줄 (없으면 그 섹션 첫 줄로 더한다). */
export function setCurrentWork(hub: string, id: string, title: string): string {
	const lines = splitLinesKeepEol(hub);
	const eol = hub.includes("\r\n") ? "\r\n" : "\n";
	const line = `- **지금 하는 업무:** [[${title}]] (${id})${eol}`;
	const at = lines.findIndex((l) => /^##\s+현재 상태\s*$/.test(stripEol(l)));
	if (at < 0) return hub;
	let end = at + 1;
	while (end < lines.length && !/^##\s/.test(lines[end])) end++;
	const cur = lines.findIndex((l, i) => i > at && i < end && /^\s*[-*+]\s+\*\*지금 하는 업무:?\*\*/.test(l));
	if (cur >= 0) lines[cur] = line;
	else lines.splice(at + 1, 0, line);
	return lines.join("");
}

/** 그날 다음 순번. 회사·개인을 합쳐 세고, 등록부에만 남은 id도 센다 (「11-3」). */
export function nextRequestId(today: string, texts: string[], ids: string[] = []): string {
	const day = today.replace(/-/g, "");
	const re = new RegExp(`R-${day}-(\\d+)`, "g");
	let max = 0;
	for (const t of [...texts, ...ids]) for (const m of t.matchAll(re)) max = Math.max(max, Number(m[1]));
	return `R-${day}-${max + 1}`;
}

export interface NewWork {
	id: string;
	title: string;
	/** 남길 결과물. */
	outcome: string;
	/** 다시 볼 날. */
	due: string;
	project: string;
	projectTitle: string;
	/** Calendar anchor (`03 Desk Calendar/2026/2026-12#2026-12-31`). */
	calendar: string;
	requester: string;
	detail?: string;
	today: string;
}

/** 내가 정한 업무의 건 노트 (「11-3」 형식, 「11-8」 4·5). */
export function newWorkNote(w: NewWork): string {
	return `---
type: work-request
id: ${w.id}
title: ${yamlScalar(w.title)}
requester: ${yamlScalar(w.requester)}
source: 자체
received: ${w.today}
due: ${w.due}
status: 작성 중
series:
project: ${w.project}
updated: ${w.today}
---

# ${w.title}

## 요청 요약
- **남길 결과물:** ${w.outcome}
- **다시 볼 날:** ${w.due}. 그날까지 못 끝냈으면 계속할지, 줄일지, 멈출지 정한다

## 작성할 것
- ${w.outcome}

## 작성 요령

## 할 일
- [[${w.calendar}]]

## 지난 건

## 메모
- **내일 할 한 줄:** (하루를 마칠 때 적는다)
${w.detail ? `- 예비 플랜에 적어 둔 것: ${w.detail}\n` : ""}
## 원문
`;
}

/** 달력 한 줄 (「11-5」). 회사 건만 `#회사`. */
export function workCalendarText(w: Pick<NewWork, "id" | "title" | "projectTitle">, work: boolean): string {
	return `${w.title} — ${w.projectTitle}, 다시 볼 날 (request:: ${w.id})${work ? " #회사" : ""}`;
}
