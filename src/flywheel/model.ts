/**
 * Flywheel model. Since v3 (`12 Flywheel/AGENTS.md` 3.0) an element lives in its own hub and
 * `Flywheel.md` is the registry (`./wheel.ts`, `./store.ts`). This file keeps the element type, the
 * old one-file format (`## F-N …` blocks, read as a fallback) and the old Daily Pad line helpers
 * (`(flywheel:: F-N)` lines from before 2026-10-28 are still read as history).
 *
 *   ## F-1 몸 만들기
 *   - 최소:: 걷기 15분
 *   - status:: 사용
 *
 * becomes `- [ ] F-1 몸 만들기 — 걷기 15분 (flywheel:: F-1)` at the top of `## 오늘 할 일`. The
 * parser and the line format are a faithful port of the Python so a day made by the plugin is
 * byte-identical to one made by `new_day.py`. There is no Flywheel view (계획 「10」): the user
 * checks the line or leaves it; Tear-off counts and marks `(missed:: N)` (「4-3」).
 *
 * Pure module (no Obsidian imports).
 */

import { TASK_LINE_RE } from "../parser.ts";

export interface FlywheelElement {
	/** `F-N`, never reused (「3」). */
	id: string;
	name: string;
	/** Every `- 키:: 값` line of the block, keys as written (정체성, 최소, 보통, 다음, 선행지표, goal, status, since). */
	fields: Record<string, string>;
	/**
	 * `status::` — 사용 / 쉼 / 폐기; `""` when the field is missing. Like `new_day.py`, a missing
	 * status is not 사용: the element is left out (treated as 쉼) and the caller warns (`missingStatus`).
	 */
	status: string;
	/** `since` (start date) — "" when unknown. */
	since: string;
	/** Linked Pinboard Sub Goal ids (hub `goals`). Related work only; never moves progress. */
	goals: string[];
	/** Channels (`02 산출물/{채널}/`). */
	channels: string[];
	/** Hub `cover` — the card image, a link target without `[[ ]]` ("" or absent = none). */
	cover?: string;
	/** Hub `workspace` — `studio` opens the 콘텐츠 스튜디오 (퍼스널 브랜딩), `english` the 영어 스튜디오, `youtube` the Wake Up Jake 스튜디오, `writing` the 글쓰기 스튜디오. */
	workspace?: string;
	/** Vault path of the element folder ("" for the old one-file format). */
	folder: string;
	/** Vault path of the hub ("" for the old format). */
	hubPath: string;
	hasHub: boolean;
}

export const FLYWHEEL_FILE = "Flywheel.md";

/** `<folder>/Flywheel.md` */
export function flywheelPath(folder: string): string {
	const f = folder.trim().replace(/^\/+|\/+$/g, "");
	return f ? `${f}/${FLYWHEEL_FILE}` : FLYWHEEL_FILE;
}

/**
 * Elements of `Flywheel.md` in file order. Mirrors `new_day.py`: a block starts at `## F-`,
 * ends at the next `## ` heading, and any `- 키:: 값` line inside is a field. `null` (no file) → [].
 */
export function parseFlywheel(text: string | null): FlywheelElement[] {
	if (text === null) return [];
	const out: FlywheelElement[] = [];
	let cur: FlywheelElement | null = null;
	for (const raw of text.split(/\r?\n/)) {
		if (raw.startsWith("## F-")) {
			if (cur) out.push(cur);
			const rest = raw.slice(3);
			const sp = rest.indexOf(" ");
			const id = sp === -1 ? rest : rest.slice(0, sp);
			const name = sp === -1 ? "" : rest.slice(sp + 1).trim();
			cur = { id, name, fields: {}, status: "", since: "", goals: [], channels: [], folder: "", hubPath: "", hasHub: false };
		} else if (cur && raw.startsWith("- ") && raw.includes("::")) {
			const body = raw.slice(2);
			const k = body.slice(0, body.indexOf("::")).trim();
			const v = body.slice(body.indexOf("::") + 2).trim();
			cur.fields[k] = v;
			if (k === "status") cur.status = v;
			if (k === "since") cur.since = v;
			if (k === "goal") cur.goals = v.split(/[,\s]+/).map((x) => x.replace(/^\[\[|\]\]$/g, "")).filter((x) => /^G-/.test(x));
		} else if (raw.startsWith("## ") && cur) {
			out.push(cur);
			cur = null;
		}
	}
	if (cur) out.push(cur);
	return out;
}

/** Elements without a `status::` field — left out of the Daily Pad; `new_day.py` warns on stderr. */
export function missingStatus(elements: FlywheelElement[]): FlywheelElement[] {
	return elements.filter((e) => !("status" in e.fields));
}

/** Elements that go into today's Daily Pad: `status:: 사용` only (쉼·폐기·no status are skipped). */
export function activeElements(elements: FlywheelElement[]): FlywheelElement[] {
	return elements.filter((e) => e.status === "사용");
}

/**
 * `- [ ] F-1 이름 — 최소 (flywheel:: F-1)`; without ` — ` when 최소 is empty. Exactly the
 * Python f-string plus its `.replace(" —  (", " (")`.
 */
export function flywheelLine(e: FlywheelElement): string {
	const min = e.fields["최소"] ?? "";
	return `- [ ] ${e.id} ${e.name} — ${min} (flywheel:: ${e.id})`.replaceAll(" —  (", " (");
}

/** `new_day.py` → `flywheel_lines()`: one line per `사용` element, in file order. */
export function flywheelLines(elements: FlywheelElement[]): string[] {
	return activeElements(elements).map(flywheelLine);
}

// ───────────────────────── Daily Pad lines ─────────────────────────

const FLYWHEEL_FIELD_RE = /\(\s*flywheel\s*::\s*(F-\d+)\s*\)/;
const MISSED_FIELD_RE = /\(\s*missed\s*::\s*(\d+)\s*\)/;

/** The `F-N` of a Daily Pad line carrying `(flywheel:: F-N)`, else null. */
export function flywheelIdOf(line: string): string | null {
	return FLYWHEEL_FIELD_RE.exec(line)?.[1] ?? null;
}

/** A Flywheel line is checked or left — it never gets the 못 한 일 menu (「4-2」 3, 「4-3」 4). */
export function isFlywheelLine(line: string): boolean {
	return FLYWHEEL_FIELD_RE.test(line);
}

/** `(missed:: N)` — Tear-off's "two days in a row" mark (「4-3」 3); null when absent. */
export function missedCount(line: string): number | null {
	const m = MISSED_FIELD_RE.exec(line);
	return m ? parseInt(m[1], 10) : null;
}

/**
 * Completions per element across one week's Daily Pad texts (null = no file that day): a day
 * counts once for `F-N` when a `(flywheel:: F-N)` task line is `[x]`. Feeds the `n/7` badge.
 */
export function weeklyDone(texts: (string | null)[]): Map<string, number> {
	const done = new Map<string, number>();
	for (const text of texts) {
		if (text === null || !text.includes("flywheel")) continue;
		const seen = new Set<string>();
		for (const line of text.split(/\r?\n/)) {
			const id = flywheelIdOf(line);
			if (!id || seen.has(id)) continue;
			const m = TASK_LINE_RE.exec(line);
			if (m && m[2].toLowerCase() === "x") {
				seen.add(id);
				done.set(id, (done.get(id) ?? 0) + 1);
			}
		}
	}
	return done;
}
