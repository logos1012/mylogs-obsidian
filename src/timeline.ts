/**
 * Daily Pad 시간표 (일 보기, 2026-11-30): the day's lines with a leading time (`10:00`,
 * `10:00~12:00`) as blocks on an hour grid. The time lives on the line itself — the Desk Calendar
 * day line or the Daily Pad 할 일 line (root 「6」: 시각은 줄 내용 맨 앞) — so there is one 정본.
 *
 * Pure module (no Obsidian imports).
 */

export interface TimeRange {
	/** Minutes from 00:00. */
	start: number;
	/** Minutes from 00:00, or null for a start-only time. */
	end: number | null;
}

/** Default length of a block with no end (minutes). */
export const DEFAULT_MINUTES = 60;
/** Grid snap (minutes). */
export const SNAP = 30;
/** Latest writable minute (24:00 is not a valid time; a block reaching midnight ends at 23:59). */
const LAST = 23 * 60 + 59;

/** `09:30` / `9:30~11:00` → minutes. Null when it isn't a time. */
export function parseTimeRange(s: string | null | undefined): TimeRange | null {
	if (!s) return null;
	const m = /^(\d{1,2}):(\d{2})(?:\s*~\s*(\d{1,2}):(\d{2}))?$/.exec(s.trim());
	if (!m) return null;
	const start = +m[1] * 60 + +m[2];
	if (+m[1] > 23 || +m[2] > 59) return null;
	let end: number | null = null;
	if (m[3] !== undefined) {
		end = +m[3] * 60 + +m[4];
		if (+m[3] > 23 || +m[4] > 59) return null;
		if (end <= start) end = null; // past midnight / reversed: shown as start-only
	}
	return { start, end };
}

export function fmtMinutes(min: number): string {
	const m = Math.max(0, Math.min(LAST, Math.round(min)));
	return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** The time written on the line: `10:00~11:30` (an end at/after midnight becomes 23:59). */
export function rangeText(start: number, end: number): string {
	const s = Math.max(0, Math.min(LAST - 1, start));
	const e = Math.max(s + 1, Math.min(LAST, end));
	return `${fmtMinutes(s)}~${fmtMinutes(e)}`;
}

export function snapMinutes(min: number, step = SNAP): number {
	return Math.round(min / step) * step;
}

/** Length of a block (minutes). */
export function blockLength(r: TimeRange): number {
	return r.end === null ? DEFAULT_MINUTES : r.end - r.start;
}

/**
 * Side-by-side columns for overlapping blocks (like a calendar's day view): each block gets a
 * column and the number of columns of the cluster it belongs to.
 */
export function layoutColumns(ranges: TimeRange[]): { col: number; cols: number }[] {
	const order = ranges.map((r, i) => ({ i, s: r.start, e: r.start + blockLength(r) })).sort((a, b) => a.s - b.s || b.e - a.e);
	const out: { col: number; cols: number }[] = ranges.map(() => ({ col: 0, cols: 1 }));
	let cluster: typeof order = [];
	let colEnds: number[] = [];
	let clusterEnd = -1;
	const close = () => {
		for (const x of cluster) out[x.i].cols = colEnds.length;
		cluster = [];
		colEnds = [];
	};
	for (const x of order) {
		if (x.s >= clusterEnd && cluster.length) close();
		let col = colEnds.findIndex((e) => e <= x.s);
		if (col === -1) {
			col = colEnds.length;
			colEnds.push(x.e);
		} else colEnds[col] = x.e;
		out[x.i].col = col;
		cluster.push(x);
		clusterEnd = Math.max(clusterEnd, x.e);
	}
	if (cluster.length) close();
	return out;
}
