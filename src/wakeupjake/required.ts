/**
 * 필수 장면 보드 (PRD 「9-2」): one file shared by every 한 달 실험 — a reminder, not a checklist.
 * Not copied into the experiment notes, not counted. Each line may carry a Higgsfield frame:
 *
 *   ---
 *   type: wj-required-shots
 *   sb_ref:            ← Higgsfield job id of the character reference (optional)
 *   ---
 *   ## 필수 장면
 *   - 01 시작 선언 — 설명 (day:: 1) (sb:: https://…) (job:: <id>)
 *
 * Lines may also start with a checkbox (`- [ ] 01 …`); it is kept as written. No Obsidian imports.
 */

import { readFm } from "../studio/model.ts";
import { dueOn } from "../studio/youtube-model.ts";

export interface ReqShot {
	num: string;
	title: string;
	desc: string;
	day: string;
	sb: string;
	job: string;
	/** The line as in the file (identity for edits). */
	raw: string;
}

const LINE = /^(\s*[-*+]\s+(?:\[[ xX]\]\s+)?)(\d{1,3})\s+(.*)$/;
const TAIL = /\s*\(([A-Za-z_][\w-]*)::\s*([^()]*?)\s*\)\s*$/;

function split(rest: string): { body: string; fields: [string, string][] } {
	const fields: [string, string][] = [];
	let b = rest;
	for (let f = TAIL.exec(b); f; f = TAIL.exec(b)) {
		fields.unshift([f[1], f[2]]);
		b = b.slice(0, f.index);
	}
	return { body: b.trim(), fields };
}

export function parseReqLine(line: string): ReqShot | null {
	const m = LINE.exec(line);
	if (!m) return null;
	const { body, fields } = split(m[3]);
	const dash = body.indexOf(" — ");
	const get = (k: string) => fields.find((x) => x[0] === k)?.[1] ?? "";
	return { num: m[2].padStart(2, "0"), title: (dash >= 0 ? body.slice(0, dash) : body).trim(), desc: dash >= 0 ? body.slice(dash + 3).trim() : "", day: get("day"), sb: get("sb"), job: get("job"), raw: line };
}

/** Every numbered list line of the body (HTML comments and frontmatter skipped), and `sb_ref`. */
export function parseRequired(text: string): { shots: ReqShot[]; ref: string } {
	const fm = readFm(text);
	const ref = typeof fm.sb_ref === "string" ? fm.sb_ref.trim() : "";
	const lines = text.split(/\r?\n/);
	let i = 0;
	if (lines[0]?.trim() === "---") {
		i = lines.findIndex((l, k) => k > 0 && l.trim() === "---") + 1;
		if (i <= 0) i = 0;
	}
	const shots: ReqShot[] = [];
	let inC = false;
	for (; i < lines.length; i++) {
		const l = lines[i];
		if (inC) {
			if (l.includes("-->")) inC = false;
			continue;
		}
		if (l.includes("<!--")) {
			if (!l.slice(l.indexOf("<!--")).includes("-->")) inC = true;
			continue;
		}
		const s = parseReqLine(l);
		if (s) shots.push(s);
	}
	return { shots, ref };
}

/** Set `sb` · `job` on one line (found by its raw text, else by number); other text and fields kept. */
export function editRequired(text: string, ref: Pick<ReqShot, "raw" | "num">, change: { sb?: string; job?: string }): string {
	const lines = text.split("\n");
	let at = lines.findIndex((l) => l === ref.raw);
	if (at < 0) {
		const by = lines.map((l, k) => [k, parseReqLine(l)] as const).filter(([, s]) => s && s.num === ref.num);
		if (by.length !== 1) throw new Error("그 필수 장면 줄을 찾지 못했어요. 파일이 바뀌었을 수 있어요 — 화면을 새로 열어 주세요.");
		at = by[0][0];
	}
	const m = LINE.exec(lines[at])!;
	const { body, fields } = split(m[3]);
	const set = (k: string, v: string | undefined) => {
		if (v === undefined) return;
		const clean = v.replace(/[()]/g, "").trim();
		const i = fields.findIndex((f) => f[0] === k);
		if (!clean) {
			if (i >= 0) fields.splice(i, 1);
		} else if (i >= 0) fields[i] = [k, clean];
		else fields.push([k, clean]);
	};
	set("sb", change.sb);
	set("job", change.job);
	lines[at] = `${m[1]}${m[2]} ${body}${fields.length ? ` ${fields.map(([k, v]) => `(${k}:: ${v})`).join(" ")}` : ""}`;
	return lines.join("\n");
}

/** Numbers of the 필수 장면 due on any of these experiment days (진행 중 실험의 오늘 일차). */
export function dueRequired(shots: ReqShot[], days: number[]): Set<string> {
	return new Set(shots.filter((s) => days.some((n) => n >= 1 && dueOn(s.day, n))).map((s) => s.num));
}
