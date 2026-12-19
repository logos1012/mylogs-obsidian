/**
 * 마인드맵 테마 — pure parts. A theme is the whole look: background, how a node is drawn, the
 * ink, how rough the strokes are, and the font it starts with (the font can be changed after).
 *
 *   종이 테마      paper you write on: 크림 카드 · 연필 스케치 · 오선지 · 만년필 노트 · 목탄
 *   풍경 테마      the 글쓰기 집중 모드's 설원 · 별밤 · 비 picture and weather, with cards on top
 *
 * Saved per device with the sound switches.
 */

import { FONTS, type FocusFont, type FocusTheme } from "../writing/focus-model.ts";

export type MapMood = "paper" | "sketch" | "score" | "pen" | "charcoal" | "snow" | "night" | "rain";

/**
 *   card    filled cream box, solid black border
 *   sketch  hand-drawn double-stroke box
 *   ink     no box: the words on the paper (center circled, main branches underlined)
 */
export type NodeStyle = "card" | "sketch" | "ink";

export interface MoodDef {
	id: MapMood;
	label: string;
	icon: string;
	desc: string;
	group: "paper" | "scene";
	node: NodeStyle;
	/** Text and box ink. */
	ink: string;
	/** Paper color behind the words (hides the lines that start under the center). */
	paper: string;
	/** Branch lines. */
	line: string;
	/** Line width multiplier (1 = 2px main / 1.6px sub). */
	weight: number;
	/** none · wobble (pencil, pen) · grain (charcoal). */
	rough: "" | "wobble" | "grain";
	font: MapFont;
	/** Dark picture (cards stay light). */
	dark: boolean;
	/** Which 집중 모드 music · ambience plays. */
	sound: FocusTheme;
}

export const MOODS: MoodDef[] = [
	{ id: "paper", paper: "#fffaf0", label: "크림 카드", icon: "square", desc: "크림색 종이에 검은 테두리 카드", group: "paper", node: "card", ink: "#1f1b16", line: "#2a2520", weight: 1, rough: "", font: "gaegu", dark: false, sound: "night" },
	{ id: "sketch", paper: "#f5f3ec", label: "연필 스케치", icon: "pencil", desc: "드로잉지에 연필로 휘갈긴 박스와 선", group: "paper", node: "sketch", ink: "#2c2c30", line: "#3c3c42", weight: 0.8, rough: "wobble", font: "pen", dark: false, sound: "snow" },
	{ id: "score", paper: "#f2eadb", label: "오선지", icon: "music", desc: "작곡가의 악보 노트에 잉크로 적은 메모", group: "paper", node: "ink", ink: "#1a1511", line: "#2a221c", weight: 0.75, rough: "wobble", font: "brush", dark: false, sound: "night" },
	{ id: "pen", paper: "#f7f3e8", label: "만년필 노트", icon: "pen-tool", desc: "줄 노트에 청흑색 만년필 잉크", group: "paper", node: "ink", ink: "#1b2a52", line: "#24365f", weight: 0.65, rough: "wobble", font: "myungjo", dark: false, sound: "rain" },
	{ id: "charcoal", paper: "#c6a477", label: "목탄", icon: "brush", desc: "크라프트지에 목탄으로 굵게 그은 스케치", group: "paper", node: "sketch", ink: "#1a1612", line: "#1f1a15", weight: 1.25, rough: "grain", font: "marker", dark: false, sound: "rain" },
	{ id: "snow", paper: "#fffaf0", label: "설원", icon: "snowflake", desc: "눈 내리는 설원 (집중 모드 배경)", group: "scene", node: "card", ink: "#1f1b16", line: "#2a2520", weight: 1, rough: "", font: "gaegu", dark: false, sound: "snow" },
	{ id: "night", paper: "#fffaf0", label: "별밤", icon: "sparkles", desc: "별이 빛나는 밤 (집중 모드 배경)", group: "scene", node: "card", ink: "#1f1b16", line: "rgba(255, 250, 240, 0.85)", weight: 1, rough: "", font: "gaegu", dark: true, sound: "night" },
	{ id: "rain", paper: "#fffaf0", label: "비", icon: "cloud-rain", desc: "비 오는 창가 (집중 모드 배경)", group: "scene", node: "card", ink: "#1f1b16", line: "rgba(255, 250, 240, 0.85)", weight: 1, rough: "", font: "gaegu", dark: true, sound: "rain" },
];

export const moodDef = (m: MapMood): MoodDef => MOODS.find((x) => x.id === m) ?? MOODS[0];

export type MapFont = FocusFont | "brush" | "marker" | "plain";

/** `scale` evens out how big each looks. */
export const MAP_FONTS: { id: MapFont; label: string; family: string; scale: number }[] = [
	...FONTS.map((f) => ({ id: f.id as MapFont, label: f.label, family: f.family, scale: f.id === "pen" ? 1.3 : f.id === "gaegu" ? 1.12 : f.id === "typewriter" ? 0.95 : 1 })),
	{ id: "brush", label: "붓펜", family: "'Nanum Brush Script', 'Nanum Pen Script', cursive", scale: 1.32 },
	{ id: "marker", label: "마커", family: "'East Sea Dokdo', 'Nanum Pen Script', cursive", scale: 1.38 },
	{ id: "plain", label: "기본", family: "var(--font-interface)", scale: 1 },
];

export const mapFontDef = (f: MapFont) => MAP_FONTS.find((x) => x.id === f) ?? MAP_FONTS[1];

export interface MapPrefs {
	mood: MapMood;
	font: MapFont;
	music: boolean;
	ambience: boolean;
	keys: boolean;
	/** 0–1 */
	volume: number;
}

export const DEFAULT_MAP_PREFS: MapPrefs = { mood: "sketch", font: "pen", music: true, ambience: true, keys: true, volume: 0.5 };

/** Saved preferences (any shape) → valid prefs. */
export function parseMapPrefs(raw: unknown): MapPrefs {
	const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const bool = (k: "music" | "ambience" | "keys") => (typeof o[k] === "boolean" ? (o[k] as boolean) : DEFAULT_MAP_PREFS[k]);
	return {
		mood: MOODS.some((m) => m.id === o.mood) ? (o.mood as MapMood) : DEFAULT_MAP_PREFS.mood,
		font: MAP_FONTS.some((f) => f.id === o.font) ? (o.font as MapFont) : DEFAULT_MAP_PREFS.font,
		music: bool("music"),
		ambience: bool("ambience"),
		keys: bool("keys"),
		volume: typeof o.volume === "number" && isFinite(o.volume) ? Math.min(1, Math.max(0, o.volume)) : DEFAULT_MAP_PREFS.volume,
	};
}

/** Cards are cream paper with a black border. */
export const CARD = "#fffaf0";
export const lineColor = (m: MapMood) => moodDef(m).line;
