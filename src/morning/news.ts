/**
 * 매일경제 A1 (`07 Shelf/매일경제 A1/{YYYY}/{날짜} 매일경제 A1.md`) and the AI 뉴스 브리핑
 * (`07 Shelf/LLM Wiki/raw/articles/ai-news/{날짜}_AI 뉴스 브리핑.md`), read for the morning.
 *
 * Pure module (no Obsidian imports).
 */

import { weekdayMon0 } from "../desk/model.ts";
import { splitDash, startDate } from "./news-text.ts";
import { chartWords, isMark, MAX_CHARTS, MAX_PICTURES, type NewsChart, type NewsNumber, type NewsPicture, numberWords, takeVisuals, type Visual } from "./news-visual.ts";

export interface Para {
	/** 「왜 지금」 · 「먼저 단어부터」, or "". */
	label: string;
	text: string;
}
export interface NewsLink {
	text: string;
	url: string;
}
/** 쉽게 읽기 · 배경 · 이전 맥락 · 왜 중요한가 · 앞으로 볼 것 · 글감 씨앗 */
export type PartKind = "easy" | "back" | "before" | "why" | "next" | "seed";
export interface NewsPart {
	kind: PartKind;
	paras: Para[];
	/** 배경 in numbered steps. */
	steps: { title: string; paras: Para[] }[];
}
export interface NewsItem {
	title: string;
	/** The gist in one paragraph (what the voice reads). */
	text: string;
	/** All of the gist. */
	gist: string[];
	/** `공식` · `써볼 것` */
	marks: string[];
	parts: NewsPart[];
	links: NewsLink[];
	/** The first of `pictures`: the one of the card. */
	picture: NewsPicture | null;
	/** Up to three; each one only once. */
	pictures: NewsPicture[];
	charts: NewsChart[];
	/** The first box of big figures, when the note brings one. */
	number: NewsNumber | null;
	/** Questions the note itself suggests. */
	asks: string[];
	/** The article as text, for the AI that is asked about it. */
	raw: string;
}
/** Small news under one heading. */
export interface NewsGroup {
	title: string;
	/** One picture, one box of figures and one chart a small item may bring; each is not there when it has none. */
	items: { title: string; mark: string; paras: Para[]; links: NewsLink[]; picture?: NewsPicture; number?: NewsNumber; chart?: NewsChart }[];
}
export interface News {
	/** 한눈에: paragraphs or list lines. */
	lead: string[];
	/** 그 밖의 핵심, a line each. */
	also: string[];
	items: NewsItem[];
	groups: NewsGroup[];
}
export const NO_NEWS: News = { lead: [], also: [], items: [], groups: [] };

export const MAEIL_DIR = "매일경제 A1";
export const AI_DIR = "LLM Wiki/raw/articles/ai-news";
export const maeilPath = (shelf: string, date: string) => `${shelf}/${MAEIL_DIR}/${date.slice(0, 4)}/${date} 매일경제 A1.md`;
export const aiPath = (shelf: string, date: string) => `${shelf}/${AI_DIR}/${date}_AI 뉴스 브리핑.md`;

/** The date in the name of a news file under `shelf`, or "". */
export function newsDate(shelf: string, path: string, kind: "maeil" | "ainews"): string {
	const d = /(\d{4}-\d{2}-\d{2})[ _][^/]*\.md$/.exec(path)?.[1] ?? "";
	return d && path === (kind === "maeil" ? maeilPath : aiPath)(shelf, d) ? d : "";
}

/** `today`: today's is there. `late`: not yet. `none`: the paper has no Sunday edition. */
export type NewsState = "today" | "late" | "none";
/** Which day's file to show, and what to say about it. Never a file from the future. */
export function pickNews(dates: string[], today: string, kind: "maeil" | "ainews"): { state: NewsState; date: string } {
	const last = dates.filter((d) => d && d <= today).sort().pop() ?? "";
	if (last === today) return { state: "today", date: last };
	return { state: kind === "maeil" && weekdayMon0(today) === 6 ? "none" : "late", date: last };
}

/** Markdown as it reads: links by their label, no marks. */
export function plainText(s: string): string {
	return s
		.replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
		.replace(/\[\[([^\]]+)\]\]/g, (_, t: string) => t.split("/").pop()!)
		.replace(/\[((?:[^\[\]]|\[[^\]]*\])+)\]\((?:[^()]|\([^)]*\))*\)/g, "$1")
		.replace(/<!--[\s\S]*?-->|<[^>]+>/g, "")
		.replace(/(\*\*|__|~~|==|`)/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

interface Section {
	head: string;
	lines: string[];
}
function sections(lines: string[], mark: string): Section[] {
	const out: Section[] = [];
	for (const l of lines) {
		if (l.startsWith(`${mark} `)) out.push({ head: l.slice(mark.length + 1).trim(), lines: [] });
		else out[out.length - 1]?.lines.push(l);
	}
	return out;
}
const bodyLines = (text: string) => text.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---\r?\n/, "").split(/\r?\n/);
const has = (word: string) => (s: Section) => s.head.replace(/\s/g, "").includes(word);

/** Paragraphs; a list line is one of its own. */
function paragraphs(lines: string[], marks = false): string[] {
	const out: string[] = [];
	let open = false;
	for (const l of lines) {
		if (isMark(l) || !l.trim() || /^#{1,6} |^(```|~~~|---)/.test(l)) {
			open = false;
			continue;
		}
		const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(l);
		if (open && !item) out[out.length - 1] += ` ${l.trim()}`;
		else out.push(item ? item[1] : l.replace(/^>\s?/, ""));
		open = true;
	}
	return (marks ? out : out.map(plainText)).filter(Boolean);
}

// ───────────────────────── one article ─────────────────────────

const URL_PART = String.raw`\((?:[^()]|\([^)]*\))*\)`;
const REF = /\s*\((?:[^()[\]]*\[\[[^\]]*\]\][^()[\]]*)+\)/g;
const ENDING = new RegExp(String.raw`(?:\s*[·/]?\s*(?:\[\[[^\[\]]*\]\]|\[(?:[^\[\]]|\[[^\]]*\])*\](?:${URL_PART})?))+\s*$`);

/** A line as it reads on a slide: no `(지난 노트)` asides, no links hanging at the end. */
function clean(s: string): string {
	const t = s.replace(REF, "");
	const cut = t.replace(ENDING, "").trim();
	return cut ? cut : t;
}

export function linksIn(lines: string[]): NewsLink[] {
	const out: NewsLink[] = [];
	for (const m of lines.join("\n").matchAll(new RegExp(String.raw`(?:\[([^\[\]]*)\]\s*)?\[((?:[^\[\]]|\[[^\]]*\])*)\]\((https?:\/\/(?:[^\s()]|\([^)\s]*\))+)\)`, "g"))) {
		if (out.some((x) => x.url === m[3])) continue;
		// `[X · 누구] [링크](주소)`: the name is in front
		const text = plainText(m[2]);
		out.push({ text: (/^(?:링크|link)$/i.test(text) && m[1] ? plainText(m[1]) : text) || "원문", url: m[3] });
	}
	return out;
}

/** Paragraphs with the bold word in front of them taken apart. */
function paras(lines: string[]): Para[] {
	return paragraphs(lines.map((l) => (/^\s*\*\*/.test(l) ? `- ${l.trim()}` : l)).map((l) => (isMark(l) ? l : clean(l))), true)
		.map((p): Para => {
			const m = /^\*\*([^*]{1,24}?)[.:：]?\*\*\s*[:：.]?\s*(\S.*)$/.exec(p) ?? /^([^:：.()"'“‘0-9]{1,16}|각도|왜 지금)[:：]\s+(\S.*)$/.exec(p);
			return m ? { label: plainText(m[1]), text: plainText(m[2]) } : { label: "", text: plainText(p) };
		})
		.filter((p) => p.text);
}

type FieldKind = PartKind | "gist" | "from" | "mark";
/** What a heading or a label is about, by the words the notes have used so far. */
function fieldOf(head: string): FieldKind | null {
	const h = head.replace(/[\s*]/g, "");
	const has = (...words: string[]) => words.some((w) => h.includes(w));
	if (has("요지", "무슨일")) return "gist";
	if (has("맥락", "여기까지온과정", "시작점")) return "before";
	if (has("배경", "이해하려면")) return "back";
	if (has("왜중요", "의미")) return "why";
	if (has("볼것", "읽는법")) return "next";
	if (has("씨앗", "글감")) return "seed";
	if (has("원문", "위치", "지면")) return "from";
	if (has("확인수준", "AI판단")) return "mark";
	return null;
}
interface Field {
	kind: FieldKind;
	lines: string[];
	steps: { title: string; lines: string[] }[];
}

/**
 * An article cut by its `###` headings, or (early papers and the AI news) by the labels of its list:
 * `- 배경: …`, `- **무슨 일**: …`.
 */
function fieldsOf(lines: string[]): Field[] {
	const tight = Math.min(...lines.filter((l) => l.trim() && !isMark(l)).map((l) => /^\s*/.exec(l)![0].length), 9);
	const out: Field[] = [{ kind: "gist", lines: [], steps: [] }];
	let listed = true;
	for (const raw of lines) {
		if (isMark(raw)) continue;
		const l = raw.slice(tight);
		const cur = out[out.length - 1];
		const head = /^###\s+(.*)$/.exec(l);
		if (head) {
			listed = false;
			const kind = fieldOf(head[1]);
			// a heading of another kind is not lost: it reads on in the part before it
			if (kind) out.push({ kind, lines: [], steps: [] });
			continue;
		}
		const step = /^#{4,6}\s+(.*)$/.exec(l);
		if (step) {
			cur.steps.push({ title: plainText(step[1].replace(/^\d+\s*단계\s*[·.:：-]?\s*/, "")), lines: [] });
			continue;
		}
		const item = listed ? /^[-*+]\s+([^:：[\]]{1,30})[:：]\**\s*(.*)$/.exec(l) : null;
		const kind = item ? fieldOf(item[1]) : null;
		if (item && kind) {
			out.push({ kind, lines: [kind === "mark" ? l : item[2]], steps: [] });
			continue;
		}
		// a line of links only
		if (listed && /^[-*+]\s+\[/.test(l) && !clean(l.replace(/^[-*+]\s+/, "x ")).slice(1).trim()) continue;
		(cur.steps[cur.steps.length - 1] ?? cur).lines.push(l);
	}
	return out;
}

/** The order they are opened in, easiest first. */
const PART_ORDER: PartKind[] = ["easy", "back", "before", "why", "next", "seed"];
/** Letters of one article the AI is given. */
const RAW_MAX = 12_000;

function askOf(title: string): string {
	if (/[?？]$/.test(title)) return title;
	return /(?:나|까|인가|는가|은가)$/.test(title) ? `${title}요?` : `「${title}」, 쉽게 풀어서 알려 주세요`;
}

function articleOf(title: string, lines: string[], at: (l: string) => Visual | null, easy?: { ask: string; lines: string[] }): NewsItem {
	const fields = fieldsOf(lines);
	const gist = fields.filter((f) => f.kind === "gist").flatMap((f) => paras(f.lines)).map((p) => (p.label ? `${p.label}: ${p.text}` : p.text));
	const parts: NewsPart[] = [];
	for (const kind of PART_ORDER) {
		const own = kind === "easy" ? (easy ? [{ lines: easy.lines, steps: [] }] : []) : fields.filter((f) => f.kind === kind);
		const part: NewsPart = {
			kind,
			paras: own.flatMap((f) => paras(f.lines)).filter((p) => p.label !== "재사용"),
			steps: own.flatMap((f) => f.steps).map((s) => ({ title: s.title, paras: paras(s.lines) })).filter((s) => s.paras.length),
		};
		if (part.paras.length || part.steps.length) parts.push(part);
	}
	const visuals = lines.map(at).filter((v) => v !== null);
	const charts = visuals.flatMap((v) => ("chart" in v ? [v.chart] : [])).slice(0, MAX_CHARTS);
	const pictures: NewsPicture[] = [];
	for (const v of visuals) if ("picture" in v && pictures.length < MAX_PICTURES && !pictures.some((p) => p.link === v.picture.link)) pictures.push(v.picture);
	const number = visuals.flatMap((v) => ("number" in v ? [v.number] : []))[0] ?? null;
	const steps = parts.find((p) => p.kind === "back")?.steps ?? [];
	const asks = [...(easy?.ask ? [easy.ask] : []), ...steps.slice(0, 2).map((s) => askOf(s.title))];
	if (!asks.length && parts.some((p) => p.kind === "back")) asks.push("배경을 더 쉽게 알려 주세요");
	if (parts.some((p) => p.kind === "why")) asks.push("나한테는 어떤 영향이 있나요?");
	const raw = [title, ...lines.filter((l) => !isMark(l)), ...(number ? [numberWords(number)] : []), ...charts.map(chartWords), ...(easy?.lines ?? [])].map((l) => plainText(l.replace(REF, "").replace(/^\s*(?:#+|[-*+]|>)\s+/, ""))).filter(Boolean);
	return {
		title,
		text: gist[0] ?? "",
		gist,
		marks: fields.filter((f) => f.kind === "mark").flatMap((f) => plainText(f.lines[0].replace(/^[-*+]\s+/, "")).split(/\s+·\s+/)).map((x) => x.replace(/^(?:확인 수준|AI 판단)\s*[:：]\s*/, "")).filter(Boolean),
		parts,
		links: linksIn(lines),
		picture: pictures[0] ?? null,
		pictures,
		charts,
		number,
		asks: asks.slice(0, 3),
		raw: raw.join("\n").slice(0, RAW_MAX),
	};
}

// ───────────────────────── 매일경제 ─────────────────────────

export function parseMaeil(text: string): News {
	const { lines, at } = takeVisuals(bodyLines(text));
	// (A1·A5): the page of the paper, no use here
	const pages = /[ \t]*\((?:A\d+(?:[·,\s]+A\d+)*)?(?:,?\s*관련기사 표시 없음)?\)/g;
	const all = sections(lines.map((l) => l.replace(pages, (m) => (m.trim() === "()" ? m : ""))), "##");
	const items = all
		.filter((s) => /^기사\s*\d+/.test(s.head))
		.map((s) => articleOf(plainText(s.head.replace(/^기사\s*\d+\s*[.:)]?\s*/, "")), s.lines, at))
		.filter((x) => x.title);
	const front = all.find(has("1면안내"));
	const small = front ? listItems(front.lines).filter((x) => !/광고(?:다|입니다|이다)/.test(x.title)) : [];
	return { lead: paragraphs((all.find(has("한눈에"))?.lines ?? []).map((l) => l.replace(REF, ""))), also: [], items, groups: small.length ? [{ title: "1면 안내", items: small }] : [] };
}

// ───────────────────────── AI 뉴스 ─────────────────────────

/** Split where ` · ` stands outside brackets. */
function byDot(s: string): string[] {
	const out = [""];
	let depth = 0;
	for (const x of s.split(/(\s+·\s+|[()])/)) {
		if (x === "(") depth++;
		if (x === ")") depth = Math.max(0, depth - 1);
		if (!depth && /^\s+·\s+$/.test(x)) out.push("");
		else out[out.length - 1] += x;
	}
	return out.map((x) => x.trim()).filter(Boolean);
}

/** `- **제목** (공식) — 배경: … / 의미: … [링크](…)`, and lists written more loosely. */
function listItems(lines: string[], at?: (l: string) => Visual | null): NewsGroup["items"] {
	const own: string[][] = [];
	/** What is written under an item, by the place of the item: the first of each kind. */
	const pics = new Map<number, NewsPicture>();
	const nums = new Map<number, NewsNumber>();
	const charts = new Map<number, NewsChart>();
	for (const l of lines) {
		if (isMark(l)) {
			const v = at?.(l);
			const i = own.length - 1;
			if (!v || i < 0) continue;
			if ("picture" in v) pics.set(i, pics.get(i) ?? v.picture);
			else if ("chart" in v) charts.set(i, charts.get(i) ?? v.chart);
			else nums.set(i, nums.get(i) ?? v.number);
			continue;
		}
		if (!l.trim()) continue;
		const top = /^[-*+]\s+(.*)$/.exec(l);
		if (top) own.push([top[1]]);
		else own[own.length - 1]?.push(l.trim().replace(/^[-*+]\s+/, ""));
	}
	return own.map((ls, i) => {
		const all = ls.join(" ");
		const m = /^\*\*(.+?)\*\*\s*(?:\(([^)]{1,12})\))?\s*(?:[—–:-]\s*)?(.*)$/.exec(all) ?? /^()?()?(.*)$/.exec(all)!;
		const rest = m[3].split(/\s+\/\s+(?=의미\s*[:：])/);
		const body = rest.map((r): Para => {
			const k = /^(배경|의미)\s*[:：]\s*(.*)$/.exec(r);
			return { label: k?.[1] ?? "", text: plainText(clean(k ? k[2] : r)) };
		}).filter((p) => p.text);
		let title = plainText(m[1] ?? "");
		if (!title && body[0]) {
			// no bold title: what stands before the first colon, else the first words
			const cut = /^([^:：]{2,40})[:：]\s*(.+)$/.exec(body[0].text);
			title = cut ? cut[1] : body[0].text;
			if (cut) body[0].text = cut[2];
			else body.shift();
		}
		const [picture, number, chart] = [pics.get(i), nums.get(i), charts.get(i)];
		return { title, mark: m[2] ?? "", paras: body, links: linksIn(ls), ...(picture ? { picture } : {}), ...(number ? { number } : {}), ...(chart ? { chart } : {}) };
	}).filter((x) => x.title);
}

const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}.]{2,}/gu) ?? []);
/** 「입문자를 위한 다시 읽기」: the same news in easy words, found again by its number and its title. */
function easyOf(lines: string[], n: number, title: string): { ask: string; lines: string[] } | undefined {
	const s = sections(lines, "###")[n];
	const m = s && /^\d+[.)]\s*(.+)$/.exec(s.head);
	if (!m) return undefined;
	const own = words(title);
	if (![...words(m[1])].some((w) => own.has(w))) return undefined;
	const ask = /^["“](.+?[?？])["”]/.exec(m[1])?.[1] ?? "";
	return { ask: plainText(ask), lines: s.lines.filter((l) => !/^>?\s*👉/u.test(l)).map((l) => l.replace(/^>\s*/, "").replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, "")) };
}

/** 「오늘의 셋」: a numbered title, then `**무슨 일**: …` under it. */
export function parseAiNews(text: string): News {
	const { lines, at } = takeVisuals(bodyLines(text));
	const all = sections(lines, "##");
	const own: Section[] = [];
	for (const l of all.find(has("오늘의셋"))?.lines ?? []) {
		const top = /^(?:\d+[.)]\s+|###\s+(?:\d+[.)]\s*)?)(.*)$/.exec(l);
		if (top) own.push({ head: top[1], lines: [] });
		else own[own.length - 1]?.lines.push(l);
	}
	const beginner = all.find(has("다시읽기"))?.lines ?? [];
	const items = own.map((s, i) => {
		const title = plainText(s.head);
		return articleOf(title, s.lines, at, easyOf(beginner, i, title));
	});
	// the web page made from it is for reading, not for a slide
	const lead = paragraphs((all.find(has("한눈에"))?.lines ?? []).map((l) => l.replace(REF, ""))).filter((p) => !/^읽는 판/.test(p));
	const rest = lead.findIndex((p) => /^그 밖의 핵심/.test(p));
	const also = rest < 0 ? [] : lead.slice(rest).flatMap((p) => byDot(p.replace(/^그 밖의 핵심\s*[:：]?\s*/, "")));
	const groups = all
		.filter((s) => /흐름|기술|변화|쓰는\s*모습|한국/.test(s.head))
		.map((s) => ({ title: plainText(s.head), items: listItems(s.lines, at) }))
		.filter((g) => g.items.length);
	return { lead, also, items, groups };
}

/** What a card says under its title. */
export function cardLine(x: NewsItem): string {
	return splitDash(x.title).rest || firstSentences(x.text, 90);
}
/** Whether an article has more than its title. */
export const hasMore = (x: NewsItem) => !!(x.gist.length || x.parts.length || x.picture || x.charts.length || x.number || x.links.length);
/** Sentences that start from a date, enough of them to be read as a course of events. */
export const isCourse = (list: string[]) => list.filter(startDate).length >= 2;

/** The first sentences, for a voice: about `max` letters, never cut inside one. */
export function firstSentences(s: string, max = 160): string {
	const parts = s.match(/.+?(?:[.!?…](?=\s|$)|$)/g) ?? [s];
	let out = "";
	for (const p of parts) {
		if (out && out.length + p.length > max) break;
		out += p;
	}
	return out.trim();
}
