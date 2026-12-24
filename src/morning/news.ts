/**
 * 매일경제 A1 (`07 Shelf/매일경제 A1/{YYYY}/{날짜} 매일경제 A1.md`) and the AI 뉴스 브리핑
 * (`07 Shelf/LLM Wiki/raw/articles/ai-news/{날짜}_AI 뉴스 브리핑.md`), read for the morning.
 *
 * Pure module (no Obsidian imports).
 */

import { weekdayMon0 } from "../desk/model.ts";

export interface NewsItem {
	title: string;
	text: string;
}
export interface News {
	/** 한눈에: paragraphs or list lines. */
	lead: string[];
	items: NewsItem[];
}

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
		.replace(/\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)/g, "$1")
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
function paragraphs(lines: string[]): string[] {
	const out: string[] = [];
	let open = false;
	for (const l of lines) {
		if (!l.trim() || /^#{1,6} |^(```|~~~|---)/.test(l)) {
			open = false;
			continue;
		}
		const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(l);
		if (open && !item) out[out.length - 1] += ` ${l.trim()}`;
		else out.push(item ? item[1] : l.replace(/^>\s?/, ""));
		open = true;
	}
	return out.map(plainText).filter(Boolean);
}

export function parseMaeil(text: string): News {
	// (A1·A5): the page of the paper, no use here
	const all = sections(bodyLines(text.replace(/[ \t]*\(A\d+(?:[·,\s]+A\d+)*\)/g, "")), "##");
	const items = all
		.filter((s) => /^기사\s*\d+/.test(s.head))
		.map((s): NewsItem => {
			const subs = sections(s.lines, "###");
			const gist = subs.find(has("요지")) ?? subs.find(has("무슨일"));
			// early files: the gist stands right under the title
			const top = s.lines.slice(0, Math.max(0, s.lines.findIndex((l) => /^#{3,} /.test(l))) || undefined);
			return { title: plainText(s.head.replace(/^기사\s*\d+\s*[.:)]?\s*/, "")), text: paragraphs(gist?.lines ?? top)[0] ?? "" };
		})
		.filter((x) => x.title);
	return { lead: paragraphs(all.find(has("한눈에"))?.lines ?? []), items };
}

/** 「오늘의 셋」: a numbered title, then `**무슨 일**: …` under it. */
export function parseAiNews(text: string): News {
	const all = sections(bodyLines(text), "##");
	const items: NewsItem[] = [];
	for (const l of all.find(has("오늘의셋"))?.lines ?? []) {
		const top = /^(?:\d+[.)]\s+|###\s+(?:\d+[.)]\s*)?)(.*)$/.exec(l);
		if (top) items.push({ title: plainText(top[1]), text: "" });
		else if (items.length && !items[items.length - 1].text) {
			const what = /^\s*[-*+]?\s*\**\s*무슨\s*일\s*\**\s*[:：]\s*\**\s*(.*)$/.exec(l);
			if (what) items[items.length - 1].text = plainText(what[1]);
		}
	}
	// the web page made from it is for reading, not for a slide
	const lead = paragraphs(all.find(has("한눈에"))?.lines ?? []).filter((p) => !/^읽는 판/.test(p));
	return { lead, items };
}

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
