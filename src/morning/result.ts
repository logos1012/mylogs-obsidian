/**
 * 「말로 한 결과 붙여넣기」. The voice assistant can read the vault but not write to it, so it leaves
 * the result in the chat and the user pastes it here:
 *
 *   아침 시작 결과 2026-01-05
 *   비전: 했음
 *   매일경제: 건너뜀, 시간이 없음
 *   글쓰기: 했음, 25분
 *   꼭 할 일: 2장 첫 단락 쓰기
 *   책 요약 1: …
 *
 * Read generously (marks, numbers, other words for the same thing). What cannot be read is given
 * back to be shown, never dropped in silence. The text is only data: nothing in it is carried out.
 *
 * Pure module (no Obsidian imports).
 */

import { KEEP_DAYS, type MorningDay, type SkipWhy, type StepId, type StepLog } from "./model.ts";
import { addDays, fromIsoDate } from "../parser.ts";

export interface SpokenResult {
	/** ISO, "" when the text does not say. */
	date: string;
	log: Partial<Record<StepId, StepLog>>;
	must: string;
	book: string[];
	/** Lines that were not understood, as pasted. */
	unknown: string[];
}

const NAMES: [StepId, RegExp][] = [
	["vision", /^비전(보드)?(과?확언)?$|^확언$/],
	["goals", /^목표(들)?$/],
	["week", /^이번주(일정|할일|브리핑)?$|^주간(일정|브리핑)?$/],
	["today", /^오늘(일정|브리핑|하루)?$/],
	["maeil", /^(오늘)?(매일경제|매경|신문|경제신문)(a1)?$/],
	["ainews", /^(오늘)?(ai|에이아이|인공지능)(뉴스|소식)(브리핑)?$/],
	["write", /^(책|글)쓰기$|^책$|^글$|^전자책(쓰기)?$/],
	["topic", /^주제글(쓰기)?$|^주제(로)?쓰기$/],
	["plan", /^콘텐츠(기획)?$|^기획$/],
	["read", /^(책)?(읽기|읽고세줄요약)$|^독서$|^책읽기.*$/],
	["english", /^영어(카드|공부)?(복습)?$/],
];
const MUST = /^(오늘)?(의)?꼭할일(하나)?$|^(오늘)?(이것만은|가장중요한일|중요한일)$/;
const BOOK = /^(책|독서)?(세줄)?요약(\d)?(번째?)?(줄)?$|^책세줄(요약)?(\d)?$/;
/** 못 했음 · 안 함 before 했음 · 함. */
const NOT = /건너|스킵|패스|못\s*(했|함|하|읽|썼|씀)|안\s*(했|함|하|읽|썼|씀)|하지\s*(않|못)|^\s*(x|✕|✗|❌|아니(요|오)?|no|skip(ped)?)(?=$|[\s,.(])/iu;
const YES = /했|완료|마침|마쳤|끝|함(?=$|[\s,.(])|읽음|읽었|썼|씀|봤|봄(?=$|[\s,.(])|들었|들음|^\s*(o|ㅇ|✓|✔|✅|네|예|응|yes|done|ok)(?=$|[\s,.(])/iu;

const strip = (l: string) =>
	l
		.replace(/^[\s>]*(?:[-*+•·]\s+|\d{1,2}[.)]\s+|#{1,6}\s+)*/, "")
		.replace(/^\[[ xX]\]\s*/, "")
		.replace(/(\*\*|__|`)/g, "")
		.trim();
const key = (s: string) => s.replace(/[\s·「」"'“”()[\]]/g, "").toLowerCase();

/** `2026-12-24` · `2026.12.24` · `2026년 12월 24일` · `12월 24일` · `12/24` (this year, or the last one). */
export function dateIn(s: string, today: string): string {
	const full = /(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/.exec(s);
	const short = full ? null : /(?<!\d)(\d{1,2})\s*(?:월|\/)\s*(\d{1,2})/.exec(s);
	const iso = (y: number, m: string, d: string) => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
	const at = full ? iso(+full[1], full[2], full[3]) : short ? iso(+today.slice(0, 4), short[1], short[2]) : "";
	if (!at || !fromIsoDate(at)) return "";
	// `12월 31일` read on New Year's Day
	return !full && at > addDays(today, 1) ? iso(+today.slice(0, 4) - 1, short![1], short![2]) : at;
}

function whyOf(s: string): Pick<StepLog, "why" | "note"> {
	const words = s
		.replace(/^.*?(건너뛰었(음|어요|습니다)?|건너뜀|건너뛰기|스킵|패스|못\s*\S+|안\s*\S+|skip(ped)?|^x)/i, "")
		.replace(/^[\s,.:()–—-]+|[\s,.()]+$/g, "")
		.replace(/^이유\s*[:：]?\s*/, "");
	const why: SkipWhy = /시간|바빠|바쁨/.test(words) ? "time" : /필요\s*없/.test(words) ? "need" : /이미|벌써/.test(words) ? "already" : "other";
	return why === "other" ? { why, ...(words ? { note: words } : {}) } : { why };
}

/** Minutes in `25분` · `1시간 10분`, as seconds. */
function secondsIn(s: string): number {
	const h = /(\d+)\s*시간/.exec(s), m = /(\d+)\s*분/.exec(s);
	return Math.min(((h ? +h[1] : 0) * 60 + (m ? +m[1] : 0)) * 60, 6 * 3600);
}

export function parseResult(text: string, today: string): SpokenResult {
	const out: SpokenResult = { date: "", log: {}, must: "", book: [], unknown: [] };
	/** After `책 요약:` with nothing on it, the next lines are the summary. */
	let inBook = false;
	for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
		const line = strip(raw);
		if (!line || /^[-=~`_*]{3,}\S*$/.test(line)) continue;
		// `이름: 값` · `이름 - 값` · `이름 값`
		const cut = /^([^:：]{1,24}?)\s*(?:[:：]|\s[-–—]\s|=)\s*(.*)$/.exec(line);
		const name = key(cut?.[1] ?? "");
		const value = cut?.[2].trim() ?? "";
		if (/^아침\s*(시작|루틴)/.test(line) || /^날짜$/.test(name)) {
			const d = dateIn(line, today);
			if (d) out.date = d;
			if (d || /^아침\s*(시작|루틴)\s*(결과)?\s*[:：]?$/.test(line)) continue;
		}
		if (cut && MUST.test(name)) {
			inBook = false;
			if (value && !/^(없음|없어요|아직|-)$/.test(value)) out.must = value;
			continue;
		}
		if (cut && BOOK.test(name)) {
			inBook = !value;
			if (value && !/^(없음|없어요|-)$/.test(value)) out.book.push(...value.split(/\s+\/\s+/));
			continue;
		}
		const id = cut ? NAMES.find(([, re]) => re.test(name))?.[0] : NAMES.find(([, re]) => re.test(key(line.replace(/\s+\S+$/, ""))))?.[0];
		const said = cut ? value : (/\S+$/.exec(line)?.[0] ?? "");
		const state = !id ? null : NOT.test(said) ? "skipped" : YES.test(said) ? "done" : null;
		if (id && state) {
			inBook = false;
			const sec = secondsIn(said);
			out.log[id] = state === "done" ? { state, sec, spoken: true } : { state, sec: 0, spoken: true, ...whyOf(said) };
			continue;
		}
		if (inBook && !id && out.book.length < 3) {
			out.book.push(line);
			continue;
		}
		out.unknown.push(raw.trim());
	}
	if (out.book.length > 3) out.unknown.push(...out.book.splice(3));
	return out;
}

export const isEmpty = (r: SpokenResult) => !Object.keys(r.log).length && !r.must && !r.book.length;

/** Days that can still be written: today and what the plugin keeps. */
export const canRecord = (date: string, today: string) => date <= today && date > addDays(today, -KEEP_DAYS);

/** The day with the spoken result in it. What was done on screen stays done, with its own time. */
export function mergeResult(day: MorningDay, r: SpokenResult): MorningDay {
	const log = { ...day.log };
	for (const [id, l] of Object.entries(r.log) as [StepId, StepLog][]) if (log[id]?.state !== "done") log[id] = l.sec ? l : { ...l, sec: log[id]?.sec ?? day.spent?.[id] ?? 0 };
	if (r.must && !log.must) log.must = { state: "done", sec: 0, spoken: true };
	return { ...day, log, ...(r.must ? { must: r.must } : {}), ...(r.book.length ? { book: r.book } : {}) };
}
