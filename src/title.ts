/**
 * 제목과 세부 (2026-11-30): a line's content is `제목 — 세부`. Lists show only the 제목 on one
 * line; the 세부 (place, contacts, notes) is on hover and in the item popover. The file keeps the
 * whole line — this is display only.
 *
 * Pure module (no Obsidian imports).
 */

/** The separator written between 제목 and 세부 (an em dash with spaces). */
export const DETAIL_SEP = " — ";

const SEP_RE = /\s+—\s+/;

export interface TitleParts {
	title: string;
	/** "" when the line has no 세부. */
	detail: string;
}

/** `부산 출장 — KTX 07:30, 숙소 해운대` → { title: "부산 출장", detail: "KTX 07:30, 숙소 해운대" }. */
export function splitTitle(text: string): TitleParts {
	const t = text.trim();
	const m = SEP_RE.exec(t);
	if (!m || m.index === 0) return { title: t, detail: "" };
	return { title: t.slice(0, m.index).trim(), detail: t.slice(m.index + m[0].length).trim() };
}

/** The inverse: `제목 — 세부`, or just the 제목. Line breaks in the 세부 become `; `. */
export function joinTitle(title: string, detail: string): string {
	const t = title.replace(/[\r\n]+/g, " ").trim();
	const d = detail.replace(/\s*[\r\n]+\s*/g, "; ").trim();
	return d ? `${t}${DETAIL_SEP}${d}` : t;
}

/** Recommended 제목 length (characters); longer ones get a gentle hint in the edit form. */
export const TITLE_SOFT_MAX = 25;
