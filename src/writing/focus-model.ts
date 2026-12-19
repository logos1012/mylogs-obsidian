/**
 * 글쓰기 집중 모드 — pure parts (no DOM, no Obsidian): themes, saved preferences, and the 「잉크」
 * bookkeeping that makes newly typed characters fade in like ink on a postcard.
 */

export type FocusTheme = "snow" | "night" | "rain";
export type FocusFont = "pen" | "gaegu" | "myungjo" | "typewriter";
export type FocusPaper = "postcard" | "glass" | "letter" | "typewriter";

export interface ThemeDef {
	id: FocusTheme;
	label: string;
	icon: string;
	/** File name (no extension) looked up in `{요소}/99 작업실/배경/`. */
	image: string;
	/** Used when that image is missing. */
	fallback: string;
	/** Line under the title on the postcard (「… 에」). */
	mood: string;
	stampIcon: string;
}

export const THEMES: ThemeDef[] = [
	{
		id: "snow",
		label: "설원",
		icon: "snowflake",
		image: "설원",
		fallback: "linear-gradient(180deg, #8e9cc4 0%, #b9c3e0 38%, #dfe4f2 70%, #f5f7fc 100%)",
		mood: "눈 내리는 날에",
		stampIcon: "snowflake",
	},
	{
		id: "night",
		label: "별밤",
		icon: "sparkles",
		image: "별밤",
		fallback: "radial-gradient(ellipse at 50% 0%, #2c3a78 0%, #141b40 45%, #070a1c 100%)",
		mood: "별이 빛나는 밤에",
		stampIcon: "moon-star",
	},
	{
		id: "rain",
		label: "비",
		icon: "cloud-rain",
		image: "비",
		fallback: "linear-gradient(180deg, #1d2b36 0%, #2d4150 55%, #3e5664 100%)",
		mood: "비 오는 날에",
		stampIcon: "umbrella",
	},
];

export const FONTS: { id: FocusFont; label: string; family: string }[] = [
	{ id: "pen", label: "펜 손글씨", family: "'Nanum Pen Script', 'Gaegu', cursive" },
	{ id: "gaegu", label: "둥근 손글씨", family: "'Gaegu', 'Nanum Pen Script', cursive" },
	{ id: "myungjo", label: "명조", family: "'Gowun Batang', 'Nanum Myeongjo', serif" },
	{ id: "typewriter", label: "타자기", family: "'Courier Prime', 'Nanum Gothic Coding', monospace" },
];

export interface PaperDef {
	id: FocusPaper;
	label: string;
	icon: string;
	desc: string;
	/** Picking this paper also switches to this font (the user can change it after). */
	font?: FocusFont;
}

export const PAPERS: PaperDef[] = [
	{ id: "postcard", label: "엽서", icon: "mail", desc: "항공 우편 테두리 · 우표 · 소인" },
	{ id: "glass", label: "유리", icon: "panel-top", desc: "반투명 유리에 그림자를 넣어 배경에서 띄움" },
	{ id: "letter", label: "편지지", icon: "scroll-text", desc: "여백 선이 있는 편지지 몇 장" },
	{ id: "typewriter", label: "타자기 종이", icon: "keyboard", desc: "흰 종이에 타자기 글씨", font: "typewriter" },
];

export const themeDef = (t: FocusTheme): ThemeDef => THEMES.find((x) => x.id === t) ?? THEMES[0];

export interface FocusPrefs {
	theme: FocusTheme;
	/** 음악 */
	music: boolean;
	/** 바람 · 빗소리 같은 자연 소리 */
	ambience: boolean;
	/** 타자 소리 */
	keys: boolean;
	/** 0–1, music + ambience. */
	volume: number;
	font: FocusFont;
	paper: FocusPaper;
}

export const DEFAULT_PREFS: FocusPrefs = { theme: "snow", music: true, ambience: true, keys: true, volume: 0.6, font: "pen", paper: "postcard" };

/** Saved preferences (any shape) → valid prefs. */
export function parsePrefs(raw: unknown): FocusPrefs {
	const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const bool = (k: keyof FocusPrefs) => (typeof o[k] === "boolean" ? (o[k] as boolean) : (DEFAULT_PREFS[k] as boolean));
	const vol = typeof o.volume === "number" && isFinite(o.volume) ? Math.min(1, Math.max(0, o.volume)) : DEFAULT_PREFS.volume;
	return {
		theme: THEMES.some((t) => t.id === o.theme) ? (o.theme as FocusTheme) : DEFAULT_PREFS.theme,
		music: bool("music"),
		ambience: bool("ambience"),
		keys: bool("keys"),
		volume: vol,
		font: FONTS.some((f) => f.id === o.font) ? (o.font as FocusFont) : DEFAULT_PREFS.font,
		paper: PAPERS.some((x) => x.id === o.paper) ? (o.paper as FocusPaper) : DEFAULT_PREFS.paper,
	};
}

// ───────────────────────── ink ─────────────────────────

export interface Edit {
	/** First changed index. */
	at: number;
	removed: number;
	inserted: number;
}

/** The single edit that turns `a` into `b` (common prefix + suffix). */
export function diffText(a: string, b: string): Edit {
	let p = 0;
	while (p < a.length && p < b.length && a[p] === b[p]) p++;
	let s = 0;
	while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
	return { at: p, removed: a.length - p - s, inserted: b.length - p - s };
}

/** A run of characters typed at `t` (ms) that is still fading in. */
export interface InkRun {
	start: number;
	len: number;
	t: number;
}

/** How long a typed character keeps fading in (ms). */
export const INK_MS = 650;

/** Move the runs through an edit, drop the ones it touched or that are done, and add what it inserted. */
export function applyInk(runs: InkRun[], e: Edit, now: number): InkRun[] {
	const out: InkRun[] = [];
	const delta = e.inserted - e.removed;
	for (const r of runs) {
		if (now - r.t >= INK_MS) continue;
		if (r.start >= e.at + e.removed) out.push({ ...r, start: r.start + delta });
		else if (r.start + r.len <= e.at) out.push(r);
	}
	if (e.inserted > 0) out.push({ start: e.at, len: e.inserted, t: now });
	return out.sort((a, b) => a.start - b.start);
}

export interface InkPiece {
	text: string;
	/** ms since the run was typed; null = plain text. */
	age: number | null;
}

/** Split `text` into plain parts and fading runs (runs outside the text are clipped). */
export function inkPieces(text: string, runs: InkRun[], now: number): InkPiece[] {
	const out: InkPiece[] = [];
	let i = 0;
	for (const r of runs) {
		const s = Math.max(r.start, i);
		const e = Math.min(r.start + r.len, text.length);
		if (e <= s) continue;
		if (s > i) out.push({ text: text.slice(i, s), age: null });
		out.push({ text: text.slice(s, e), age: Math.max(0, now - r.t) });
		i = e;
	}
	if (i < text.length) out.push({ text: text.slice(i), age: null });
	return out;
}

/** `2026.12.19` for the postmark. */
export function postmarkDate(iso: string): string {
	return iso ? iso.replace(/-/g, ".") : "";
}
