/**
 * The morning in sentences: what the 「오늘」 slide says, and 「오늘 브리핑.md」, the one note a voice
 * assistant reads aloud. Sentences are put together by rule; no AI is called and nothing leaves the vault.
 *
 * Pure module (no Obsidian imports).
 */

import type { MorningDay, StepId, StepSetting } from "./model.ts";
import { type Due, type GoalCard, type Line, type Schedule, scheduleOf, workCount, workRows, type WorkPart } from "./collect.ts";
import { firstSentences, type News, type NewsState } from "./news.ts";
import { weekdayMon0 } from "../desk/model.ts";
import { T } from "./strings.ts";
import type { VisionBoard } from "../vision/model.ts";

export interface NewsRead {
	state: NewsState;
	/** The day of the file shown, "" when there is none. */
	date: string;
	path: string;
	news: News;
}
export interface Morning {
	date: string;
	vision: VisionBoard;
	goals: GoalCard[];
	schedule: Schedule;
	maeil: NewsRead;
	ainews: NewsRead;
	/** Steps whose notes could not be read. */
	failed?: StepId[];
}

// ───────────────────────── Korean ─────────────────────────

/** The word with the ending that fits its last letter: `josa("회의", "이", "가")` → `회의가`. */
export function josa(word: string, closed: string, opened: string): string {
	// 킬로미터 · 킬로그램
	if (/\d\s*[kcm]?m$/i.test(word)) return word + opened;
	if (/\d\s*k?g$/i.test(word)) return word + closed;
	const last = /([\p{L}\p{N}])[^\p{L}\p{N}]*$/u.exec(word)?.[1] ?? "";
	const c = last.charCodeAt(0);
	const shut = c >= 0xac00 && c <= 0xd7a3 ? (c - 0xac00) % 28 > 0 : /[0136-8lmnr]/i.test(last);
	return word + (shut ? closed : opened);
}
const quote = (s: string) => `「${s}」`;
const be = (s: string) => josa(s, "이에요", "예요");

export const dateWord = (iso: string) => `${+iso.slice(5, 7)}월 ${+iso.slice(8, 10)}일 ${T.dayNames[weekdayMon0(iso)]}요일`;

/** `17:30~22:00` → `오후 5시 30분부터 10시까지` */
export function timeWord(time: string): string {
	const at = (s: string, before = "") => {
		const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
		if (!m) return { half: "", text: s.trim() };
		const h = +m[1];
		const half = h < 12 ? "오전" : "오후";
		return { half, text: `${half === before ? "" : `${half} `}${h % 12 || 12}시${+m[2] ? ` ${+m[2]}분` : ""}` };
	};
	const [a, b] = time.split("~");
	const from = at(a);
	return b ? `${from.text}부터 ${at(b, from.half).text}까지` : from.text;
}

/** When a 마감 is, to someone: `오늘` · `내일` · `3일 뒤` · `2일 지남`. */
export function leftWord(left: number): string {
	if (left === 0) return "오늘";
	if (left === 1) return "내일";
	return left > 0 ? `${left}일 뒤` : `${-left}일 지남`;
}
const sideWord = (s: { side: string }) => (s.side === "회사" ? "회사 일 " : "");
const listWords = (xs: string[], max: number) => xs.slice(0, max).join(", ") + (xs.length > max ? ` 그리고 ${xs.length - max}개 더` : "");

// ───────────────────────── 「오늘」 ─────────────────────────

/** The one thing to look at first: late 업무함, then the nearest 마감 of the next three days. */
export function urgent(s: Schedule): Due | null {
	return s.overdue.find((d) => d.from === "업무함") ?? s.soon.find((d) => d.left <= 3) ?? null;
}

/** 회사 업무 in one plain sentence ("" when there is none left to do): a count, and what cannot wait. */
export function workSentence(all: Schedule, parts: readonly WorkPart[], today = ""): string {
	const seen = new Set<string>();
	const rows = parts.flatMap((p) => workRows(all, p, today)).filter((r) => !r.done && !seen.has(r.title) && !!seen.add(r.title));
	if (!rows.length) return "";
	const c = workCount(rows);
	const more = [c.today ? `오늘까지가 ${c.today}개` : "", c.late ? `밀린 것이 ${c.late}개` : ""].filter(Boolean).join(", ");
	return `회사 업무는 ${rows.length}개예요.${more ? ` ${more}예요.` : ""}`;
}

/**
 * The short spoken briefing of the day, a sentence each: the person's own day, then 회사 업무 as
 * one sentence of its own.
 */
export function todaySentences(all: Schedule): string[] {
	const s = scheduleOf(all, "개인");
	const out: string[] = [];
	const { events, tasks } = s.today;
	const ahead = events.filter((e) => !e.done);
	const line = (e: Line) => `${e.time ? `${timeWord(e.time)} ` : ""}${e.title}`;
	out.push(ahead.length ? `오늘 일정은 ${ahead.length}개예요. ${be(listWords(ahead.map(line), 3))}.` : "오늘 잡아 둔 일정은 없어요.");
	const open = tasks.filter((t) => !t.done);
	const done = tasks.length - open.length;
	if (open.length) out.push(`할 일은 ${open.length}개 남았어요. ${be(listWords(open.map(line), 3))}.`);
	else out.push(done ? `오늘 적어 둔 할 일 ${done}개는 벌써 다 했어요.` : "오늘 적어 둔 할 일은 없어요.");
	const u = urgent(s);
	if (u) {
		const when = u.left < 0 ? `마감이 ${-u.left}일 지났어요` : `마감이 ${be(leftWord(u.left))}`;
		out.push(`가장 급한 건 ${sideWord(u)}${josa(quote(u.title), "이고", "고")}, ${when}.`);
	}
	const rest = s.overdue.filter((d) => d !== u).length;
	if (rest) out.push(`밀린 일이 ${rest}개 있어요. 오늘 하나만 정리해도 충분해요.`);
	const work = workSentence(all, ["today"]);
	if (work) out.push(work);
	return out;
}

// ───────────────────────── 오늘 브리핑.md ─────────────────────────

/** For the ear: no links, marks or page numbers. */
export function speak(s: string): string {
	return s
		.replace(/https?:\/\/\S+/g, "")
		.replace(/\s*\((?:공식|AI 판단)[^)]*\)/g, "")
		.replace(/\s+[—–]\s+/g, ", ")
		.replace(/\s+[·∙]\s+/g, " ")
		.replace(/[·∙]/g, ", ")
		.replace(/&/g, " ")
		.replace(/([\d,.]+[가-힣]*)\/(월|주|일)(?![가-힣])/g, "$2 $1")
		.replace(/\s*[…]\s*/g, ", ")
		.replace(/→/g, "에서 ")
		.replace(/[[\]【】「」『』“”"'‘’<>*#|_`]/g, "")
		.replace(/(\d)~(\d)/g, "$1에서 $2")
		.replace(/\s+([,.])/g, "$1")
		.replace(/\s+/g, " ")
		.trim();
}
const stop = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

interface Part {
	say: string[];
	ask: string;
	/** Vault paths with the rest. */
	from: string[];
}

export interface Sources {
	vision: string;
	goals: string;
	desk: string;
	pad: string;
	inbox: string[];
	book: string;
	english: string;
	studio: string;
}

const goalWords = (g: GoalCard): string => {
	const subs = g.subs.slice(0, 3).map((x) => {
		const value = x.now && x.target ? `지금 ${x.now}, 목표는 ${x.target}` : x.now ? `지금 ${x.now}` : "";
		return `${josa(x.title, "은", "는")} ${[value, x.dday ? dueWord(x.dday) : value ? "" : "아직 하는 중"].filter(Boolean).join(", ")}${x.dday ? "" : value ? be(value).slice(value.length) : "이에요"}.`;
	});
	return [stop(g.title), ...subs, ...(g.subs.length > 3 ? [`하위 목표가 ${g.subs.length - 3}개 더 있어요.`] : [])].join(" ");
};
const dueWord = (d: string) => (d === "D-DAY" ? "마감이 오늘이에요" : d.startsWith("D-") ? `마감까지 ${d.slice(2)}일 남았어요` : `마감이 ${d.slice(2)}일 지났어요`);
const dueLine = (d: Due) => `${sideWord(d)}${josa(d.title, "은", "는")} ${d.left < 0 ? `${-d.left}일 지났어요` : be(leftWord(d.left))}.`;

function newsPart(n: NewsRead, kind: "maeil" | "ainews", ask: string): Part {
	const say: string[] = [];
	if (n.state !== "today") {
		say.push(n.state === "none" ? `${T.newsNone}.` : `${T.newsLate[kind]}.`);
		if (n.date) say.push(`가장 최근 것은 ${dateWord(n.date)} 것이에요. 오늘 소식이 아니에요.`);
	} else {
		if (kind === "maeil") say.push(...n.news.lead.slice(0, 1).map((l) => firstSentences(l, 220)));
		else say.push(...n.news.lead.slice(0, 3).map(stop));
		if (kind === "maeil") say.push(...n.news.items.slice(0, 5).map((i, k) => `${k + 1}번 기사. ${stop(i.title)} ${firstSentences(i.text, 130)}`));
	}
	return { say, ask, from: [n.path] };
}

/** One step for the voice. */
export function stepPart(id: StepId, m: Morning, src: Sources): Part {
	const p = partOf(id, m, src);
	return { ...p, say: m.failed?.includes(id) ? [T.failed] : p.say, from: p.from.filter(Boolean) };
}
function partOf(id: StepId, m: Morning, src: Sources): Part {
	const s = scheduleOf(m.schedule, "개인");
	switch (id) {
		case "vision":
			return {
				say: [...m.vision.cards.map((c) => stop(c.text.replace(/\s*\n\s*/g, " ") || c.title)), ...(m.vision.affirmation ? [`확언을 함께 읽어요. ${m.vision.affirmation.replace(/\s*\n\s*/g, " ")}`] : [])],
				ask: "오늘은 어느 장면이 가장 마음에 남나요?",
				from: [src.vision],
			};
		case "goals":
			return { say: m.goals.length ? m.goals.map(goalWords) : [T.noGoals], ask: "이 가운데 오늘 한 걸음 갈 목표는 무엇인가요?", from: [src.goals] };
		case "week": {
			const say: string[] = [];
			for (const d of s.week) {
				const open = d.lines.filter((l) => !l.done).map((l) => l.title);
				if (open.length) say.push(`${josa(dateWord(d.date), "은", "는")} ${be(listWords(open, 3))}.`);
			}
			if (!say.length) say.push(T.weekEmpty);
			if (s.unassigned.length) say.push(`날짜를 아직 안 정한 일은 ${be(listWords(s.unassigned.map((l) => l.title), 3))}.`);
			if (s.overdue.length) say.push(`밀린 것은 ${s.overdue.length}개예요. ${s.overdue.slice(0, 3).map(dueLine).join(" ")}`);
			if (s.soon.length) say.push(`마감이 가까운 것은 ${s.soon.length}개예요. ${s.soon.slice(0, 3).map(dueLine).join(" ")}`);
			const work = workSentence(m.schedule, ["week", "dues"], m.date);
			if (work) say.push(work);
			return { say, ask: "이번 주에 옮기거나 놓아줄 일이 있나요?", from: [src.desk] };
		}
		case "today":
			return { say: todaySentences(m.schedule), ask: "오늘 일정에서 걱정되는 것이 있나요?", from: [src.desk, src.pad, ...src.inbox] };
		case "maeil":
			return newsPart(m.maeil, "maeil", "글감으로 쓸 만한 기사가 있었나요?");
		case "ainews":
			return newsPart(m.ainews, "ainews", "써 보고 싶은 것이 있었나요?");
		case "must": {
			const picks = mustPicks(s).slice(0, 4);
			return { say: ["오늘 꼭 할 일을 하나만 골라요.", ...(picks.length ? [`적어 둔 일로는 ${josa(listWords(picks, 4), "이", "가")} 있어요.`] : [])], ask: "오늘 이것만은 꼭 하겠다 싶은 일 하나는 무엇인가요?", from: [src.desk] };
		}
		case "write":
			return { say: ["책을 쓸 시간이에요. 대신 써 주지 않고, 쓸 거리를 함께 꺼내요."], ask: "오늘 쓸 이야기는 무엇이고, 첫 문장은 어떻게 시작할까요?", from: [src.book] };
		case "topic":
			return { say: ["오늘의 주제로 짧은 글을 쓸 시간이에요."], ask: "오늘 주제에 대해 떠오르는 생각은 무엇인가요?", from: [] };
		case "plan":
			return { say: ["콘텐츠를 기획할 시간이에요. 하나만 정해요."], ask: "누구에게 무엇을 말하고 싶은가요?", from: [src.studio] };
		case "read":
			return { say: ["책을 읽고 세 줄로 요약해요."], ask: "기억나는 것을 세 줄로 말해 줄래요?", from: [] };
		case "english":
			return { say: ["영어 카드를 복습할 시간이에요."], ask: "카드를 소리 내어 읽어 볼까요?", from: [src.english] };
	}
}

const picksOf = (s: Schedule): string[] => {
	const u = urgent(s);
	return [...new Set([...(u ? [u.title] : []), ...s.today.tasks.filter((t) => !t.done).map((t) => t.title), ...s.soon.map((d) => d.title), ...s.overdue.map((d) => d.title), ...s.unassigned.map((t) => t.title)])];
};
/** The person's own lines to pick 「꼭 할 일」 from: the urgent one, today's, then near dates. */
export function mustPicks(all: Schedule): string[] {
	return picksOf(scheduleOf(all, "개인")).slice(0, 6);
}
/** 「회사 업무에서」: the same, from 회사 업무, for the day one of those has to come first. */
export function mustWorkPicks(all: Schedule): string[] {
	const own = new Set(picksOf(scheduleOf(all, "개인")));
	return picksOf(scheduleOf(all, "회사")).filter((t) => !own.has(t)).slice(0, 4);
}

const STAMP = "만든 시각: ";

export interface BriefInput {
	morning: Morning;
	plan: StepSetting[];
	day: MorningDay;
	src: Sources;
	now: Date;
}

export function briefNote({ morning, plan, day, src, now }: BriefInput): string {
	const d = morning.date;
	const clock = timeWord(`${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`);
	const out = [
		"---",
		"type: morning-brief",
		`date: ${d}`,
		"---",
		"# 오늘 브리핑",
		"",
		`날짜: ${d.slice(0, 4)}년 ${dateWord(d)}`,
		`${STAMP}${clock}`,
		"",
		`MyLogs 플러그인이 날마다 이 파일 하나를 새로 써요. 오늘 단계는 ${plan.length}개예요. 볼트에 적은 일정만 있고 구글 캘린더는 들어 있지 않아요.`,
	];
	if (day.must) out.push("", `오늘 꼭 할 일로 이미 정한 것: ${speak(day.must)}`);
	plan.forEach((step, i) => {
		const p = stepPart(step.id, morning, src);
		const log = day.log[step.id];
		out.push("", `## ${i + 1}. ${T.steps[step.id]}`, "");
		if (log) {
			out.push(log.state === "done" ? "이미 한 단계예요. 다음으로 넘어가요." : log.why ? `오늘은 건너뛴 단계예요. 이유: ${speak(log.note || T.whys[log.why])}` : "오늘은 건너뛴 단계예요.");
			return;
		}
		out.push(`시간: 약 ${step.minutes}분`, "");
		for (const s of p.say.map(speak).filter(Boolean)) out.push(s, "");
		out.push(`물어볼 것: ${p.ask}`);
		if (p.from.length) out.push(`자세한 내용: ${p.from.join(", ")}`);
	});
	return `${out.join("\n")}\n`;
}

/** The same but for the time it was made: then the file is left alone. */
export function sameBrief(a: string | null, b: string): boolean {
	const cut = (s: string) => s.replace(/\r\n/g, "\n").split("\n").filter((l) => !l.startsWith(STAMP)).join("\n");
	return a !== null && cut(a) === cut(b);
}
