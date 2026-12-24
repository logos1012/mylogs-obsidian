/**
 * The pictures, the charts and the big numbers a news note may bring (`docs/news-visual-format.md`).
 *
 *   ```news-picture          ```news-chart                    ```news-number
 *   파일: s3://…             모양: 막대 | 선 | 비교 | 연표    출처: …
 *   설명: …                  제목: …                          링크: https://…
 *   출처: …                  단위: …                          - 라벨 | 67%
 *   링크: https://…          출처: …                          ```
 *   종류: 캡처               - 라벨 | 값
 *   ```                      ```
 *
 * Strict where it matters: a value that is not a plain number, a missing source or a picture from
 * the web drops that whole block, never a part of it, so a chart is never half true. The rest of
 * the note reads on as if the block were not there.
 *
 * Pure module (no Obsidian imports).
 */

export interface NewsPicture {
	/** `s3://버킷/private/projects/…` */
	link: string;
	caption: string;
	source: string;
	url: string;
	/** `종류: 캡처`: a capture of a post, mostly words. Shown from its top and in its own shape. */
	shot?: true;
}
export type ChartKind = "bar" | "line" | "compare" | "timeline";
export interface ChartRow {
	label: string;
	values: number[];
	/** The values as the note writes them; for a 연표 what happened. */
	shown: string[];
}
export interface NewsChart {
	kind: ChartKind;
	title: string;
	unit: string;
	source: string;
	url: string;
	/** 비교: the names of the two values. */
	series: string[];
	rows: ChartRow[];
}
/** One to three figures as the source writes them, each with a few words on what it counts. */
export interface NewsNumber {
	title: string;
	source: string;
	url: string;
	rows: { label: string; value: string }[];
}
export type Visual = { picture: NewsPicture } | { chart: NewsChart } | { number: NewsNumber };

export const MAX_CHARTS = 2;
/** Pictures of one article: the first leads, the others stand in a row under it. */
export const MAX_PICTURES = 3;
const MOST: Record<ChartKind, number> = { bar: 10, line: 24, compare: 8, timeline: 8 };
const KINDS: Record<string, ChartKind> = { 막대: "bar", bar: "bar", 선: "line", line: "line", 비교: "compare", compare: "compare", 연표: "timeline", timeline: "timeline" };
/** Figures in one box. */
export const MAX_NUMBERS = 3;
const KEYS = ["모양", "제목", "단위", "출처", "링크", "파일", "설명", "항목", "종류"] as const;
type Key = (typeof KEYS)[number];

const OPEN = /^\s*(`{3,}|~{3,})\s*(news-picture|news-chart|news-number)\b/i;
/** Longer than any good block: the closing line was forgotten. */
const LONGEST = 40;

interface Body {
	keys: Partial<Record<Key, string>>;
	rows: string[][];
	/** Lines that are neither. */
	odd: number;
}
function readBody(lines: string[]): Body {
	const out: Body = { keys: {}, rows: [], odd: 0 };
	for (const l of lines) {
		if (!l.trim()) continue;
		const k = /^\s*(?:[-*]\s+)?([가-힣]{2})\s*[:：]\s*(.*?)\s*$/.exec(l);
		if (k && (KEYS as readonly string[]).includes(k[1])) out.keys[k[1] as Key] ??= k[2];
		else if (l.includes("|")) out.rows.push(l.replace(/^\s*[-*]\s+/, "").replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((x) => x.trim()));
		// a key we do not know is for a later version
		else if (!/^\s*[가-힣A-Za-z ]{1,12}[:：]/.test(l)) out.odd++;
	}
	return out;
}

const webUrl = (s = "") => (/^https?:\/\/[^\s<>"'`]+$/.test(s) ? s : "");
/** A link written as `[글](주소)` or `<주소>` is read too. */
const bareUrl = (s = "") => webUrl(/^\[[^\]]*\]\((.+)\)$/.exec(s)?.[1] ?? s.replace(/^<(.*)>$/, "$1"));

function pictureOf({ keys: k }: Body): NewsPicture | null {
	const link = k.파일 ?? "";
	const url = bareUrl(k.링크);
	if (!/^s3:\/\/[a-z0-9][a-z0-9.-]+\/private\/projects\/\S+\.(?:jpe?g|png|webp|gif|avif)$/i.test(link) || link.includes("..")) return null;
	if (!k.설명 || !k.출처 || !url) return null;
	return { link, caption: k.설명, source: k.출처, url, ...(/^(?:캡처|게시물|capture|shot)$/i.test(k.종류 ?? "") ? { shot: true as const } : {}) };
}

/** A plain number, with or without the unit of the chart behind it. NaN for anything else. */
export function chartNumber(s: string, unit: string): number {
	const t = (unit && s.endsWith(unit) ? s.slice(0, -unit.length) : s).trim().replace(/^[−–]/, "-");
	return /^[-+]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(t) ? Number(t.replace(/,/g, "")) : NaN;
}

function chartOf({ keys: k, rows, odd }: Body): NewsChart | null {
	const kind = KINDS[(k.모양 ?? "").toLowerCase()];
	const unit = k.단위 ?? "";
	if (!kind || !k.제목 || !k.출처 || (kind !== "timeline" && !unit) || odd) return null;
	const series = kind === "compare" ? (k.항목 ?? "").split("|").map((x) => x.trim()) : [];
	if (kind === "compare" && (series.length !== 2 || series.some((x) => !x))) return null;
	if (rows.length < 2 || rows.length > MOST[kind]) return null;
	const want = kind === "compare" ? 3 : 2;
	const out: ChartRow[] = [];
	for (const [label, ...cells] of rows) {
		if (cells.length !== want - 1 || !label || label.length > 60 || cells.some((c) => !c)) return null;
		if (kind === "timeline") {
			out.push({ label, values: [], shown: cells });
			continue;
		}
		const values = cells.map((c) => chartNumber(c, unit));
		if (values.some(Number.isNaN)) return null;
		out.push({ label, values, shown: cells.map((c) => (c.endsWith(unit) ? c : c + unit)) });
	}
	return { kind, title: k.제목, unit, source: k.출처, url: bareUrl(k.링크), series, rows: out };
}

/** A figure is short and has a digit in it; it is shown as written, never counted with. */
const VALUE_MAX = 14;
const WORDS_MAX = 30;
function numberOf({ keys: k, rows, odd }: Body): NewsNumber | null {
	if (!k.출처 || odd || !rows.length || rows.length > MAX_NUMBERS) return null;
	const out: NewsNumber["rows"] = [];
	for (const cells of rows) {
		const [label, value] = cells;
		if (cells.length !== 2 || !label || label.length > WORDS_MAX || !value || value.length > VALUE_MAX || !/\d/.test(value)) return null;
		out.push({ label, value });
	}
	return { title: k.제목 ?? "", source: k.출처, url: bareUrl(k.링크), rows: out };
}

/** Stands in the text where a block was. A NUL is in no note. */
const MARK = "\u0000";
export const isMark = (line: string) => line.startsWith(MARK);

/** The lines with every block of ours taken out, a mark in its place, and what each mark stands for. */
export function takeVisuals(lines: string[]): { lines: string[]; at: (line: string) => Visual | null } {
	const seen: (Visual | null)[] = [];
	const out: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		const open = OPEN.exec(lines[i]);
		if (!open) {
			out.push(lines[i].split(MARK).join(""));
			continue;
		}
		const close = new RegExp(`^\\s*${open[1][0] === "~" ? "~~~" : "```"}[\`~]*\\s*$`);
		let end = i + 1;
		while (end < lines.length && end - i <= LONGEST && !close.test(lines[end]) && !/^#{1,6}\s/.test(lines[end]) && !OPEN.test(lines[end])) end++;
		const closed = end < lines.length && close.test(lines[end]);
		// never closed: only the lines right under it belong to it
		if (!closed) for (end = i + 1; end < lines.length && lines[end].trim() && !/^#{1,6}\s/.test(lines[end]) && !OPEN.test(lines[end]); ) end++;
		const body = readBody(lines.slice(i + 1, end));
		const picture = closed && /picture/i.test(open[2]) ? pictureOf(body) : null;
		const chart = closed && /chart/i.test(open[2]) ? chartOf(body) : null;
		const number = closed && /number/i.test(open[2]) ? numberOf(body) : null;
		seen.push(picture ? { picture } : chart ? { chart } : number ? { number } : null);
		out.push(`${MARK}${seen.length - 1}`);
		i = closed ? end : end - 1;
	}
	return { lines: out, at: (l) => (isMark(l) ? (seen[Number(l.slice(MARK.length))] ?? null) : null) };
}

/** A chart in words, for the AI that is asked about the article. */
export function chartWords(c: NewsChart): string {
	const rows = c.rows.map((r) => `${r.label}: ${r.shown.map((v, i) => (c.series[i] ? `${c.series[i]} ${v}` : v)).join(", ")}`);
	return `${c.title} (출처: ${c.source}) ${rows.join(" / ")}`;
}
/** The figures in words, for the same. */
export function numberWords(n: NewsNumber): string {
	return `${n.title ? `${n.title} ` : ""}(출처: ${n.source}) ${n.rows.map((r) => `${r.label}: ${r.value}`).join(" / ")}`;
}
