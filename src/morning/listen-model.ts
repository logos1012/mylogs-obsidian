/**
 * 「아침 시작」 영어 「듣기」: 교재 (a lesson) a clip, made on the Mac from a YouTube link the user
 * gave (`tools/listen/make.py`): the sound in the private S3 folder, and in the vault one note with
 * the clip's sentences, when each begins and ends, what it means and how it is said.
 *
 *   목록   `{영어 요소}/99 작업실/듣기 목록.md`: 「넣을 링크」 (links waiting for the Mac) and 「교재」
 *          (one line a lesson, in the order they are heard). A video is known by its id. A finished
 *          lesson's line has `(heard:: YYYY-MM-DD)`, so the web app and the Mac know it too.
 *   교재   `{영어 요소}/02 산출물/듣기/{제목} ({id}).md`
 *
 * Pure module (no Obsidian imports).
 */

export const REGISTRY_FILE = "99 작업실/듣기 목록.md";
export const QUEUE_HEAD = "## 넣을 링크";
export const LIST_HEAD = "## 교재";

const ID = "[A-Za-z0-9_-]{11}";
const ID_RE = new RegExp(`^${ID}$`);
const LINK_RE = new RegExp(`(?:youtu\\.be/|youtube(?:-nocookie)?\\.com/(?:watch\\?(?:[^\\s#]*&)?v=|embed/|shorts/|live/|v/))(${ID})(?![A-Za-z0-9_-])`);

/** The one video a link is of, whatever else it carries (a list, a time, a share tag); null when it is none. */
export function videoId(link: string): string | null {
	const s = link.trim().replace(/^<|>$/g, "");
	if (ID_RE.test(s)) return s;
	return LINK_RE.exec(s)?.[1] ?? null;
}

export interface Lesson {
	id: string;
	title: string;
	sec: number;
	added: string;
	/** Vault path of the lesson's note, "" when the line has no link to it. */
	note: string;
	/** The day the lesson was finished (`(heard:: …)` on its line), "" while it was not. */
	heard: string;
}

export interface Registry {
	lessons: Lesson[];
	/** Links waiting to be made into lessons, as written. */
	queue: string[];
}

const field = (line: string, k: string) => new RegExp(`\\(${k}::\\s*([^)]*?)\\s*\\)`).exec(line)?.[1] ?? "";
const isItem = (l: string) => /^\s*[-*+]\s/.test(l);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseRegistry(text: string | null): Registry {
	const out: Registry = { lessons: [], queue: [] };
	let sec = "";
	const seen = new Set<string>();
	for (const l of (text ?? "").split(/\r?\n/)) {
		if (/^##\s/.test(l)) {
			sec = l.startsWith(QUEUE_HEAD) ? "queue" : l.startsWith(LIST_HEAD) ? "list" : "";
			continue;
		}
		if (!isItem(l)) continue;
		if (sec === "queue") out.queue.push(l.replace(/^\s*[-*+]\s+/, "").trim());
		else if (sec === "list") {
			const id = LINK_RE.exec(l)?.[1];
			if (!id || seen.has(id) || (field(l, "state") && field(l, "state") !== "ready")) continue;
			seen.add(id);
			const note = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/.exec(l)?.[1].trim() ?? "";
			out.lessons.push({ id, title: /\[([^\]]+)\]\(/.exec(l)?.[1].trim() ?? "", sec: Number(field(l, "sec")) || 0, added: field(l, "added"), note: note ? (note.endsWith(".md") ? note : `${note}.md`) : "", heard: DATE_RE.test(field(l, "heard")) ? field(l, "heard") : "" });
		}
	}
	return out;
}

/** What giving a link comes to: a lesson there already, a link waiting already, a new one, or no link at all. */
export type LinkState = { kind: "bad" } | { kind: "have"; lesson: Lesson } | { kind: "queued"; id: string } | { kind: "new"; id: string };
export function linkState(link: string, r: Registry): LinkState {
	const id = videoId(link);
	if (!id) return { kind: "bad" };
	const lesson = r.lessons.find((x) => x.id === id);
	if (lesson) return { kind: "have", lesson };
	return r.queue.some((q) => videoId(q) === id) ? { kind: "queued", id } : { kind: "new", id };
}

export function registrySkeleton(today: string): string {
	return ["---", "type: listen-registry", `updated: ${today}`, "---", "# 듣기 목록", "", "「아침 시작」 영어 「듣기」의 교재 목록이다. 「넣을 링크」에 유튜브 링크를 적어 두면 맥에서 교재로 만든다.", "", QUEUE_HEAD, "", `${LIST_HEAD} (0개)`, ""].join("\n");
}

/** The registry with one more link waiting (as `https://youtu.be/{id}`), at the end of 「넣을 링크」. */
export function withQueued(text: string, id: string): string {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = text.split(/\r?\n/);
	const line = `- https://youtu.be/${id}`;
	const head = lines.findIndex((l) => l.startsWith(QUEUE_HEAD));
	if (head < 0) {
		const list = lines.findIndex((l) => l.startsWith(LIST_HEAD));
		const at = list < 0 ? lines.length : list;
		lines.splice(at, 0, QUEUE_HEAD, "", line, "");
		return lines.join(eol);
	}
	let end = head + 1;
	while (end < lines.length && !/^##\s/.test(lines[end])) end++;
	let at = end;
	while (at > head + 1 && !lines[at - 1].trim()) at--;
	const add = at === head + 1 ? ["", line] : [line];
	lines.splice(at, 0, ...add);
	if (lines[at + add.length]?.trim()) lines.splice(at + add.length, 0, "");
	return lines.join(eol);
}

/**
 * The registry with the lesson of `id` marked finished on `date`: `(heard:: …)` goes before the link
 * to the note, the rest of the line stays. A line that has the mark already keeps its own day.
 */
export function withHeard(text: string, id: string, date: string): string {
	if (!DATE_RE.test(date)) return text;
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = text.split(/\r?\n/);
	let inList = false;
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		if (/^##\s/.test(l)) inList = l.startsWith(LIST_HEAD);
		else if (inList && isItem(l) && LINK_RE.exec(l)?.[1] === id) {
			// the first line of a video is the one that is read
			if (field(l, "heard") || (field(l, "state") && field(l, "state") !== "ready")) return text;
			const at = l.indexOf(" [[");
			lines[i] = at < 0 ? `${l.trimEnd()} (heard:: ${date})` : `${l.slice(0, at)} (heard:: ${date})${l.slice(at)}`;
			return lines.join(eol);
		}
	}
	return text;
}

// ───────────────────────── 교재 노트 ─────────────────────────

export interface Sentence {
	from: number;
	to: number;
	text: string;
	ko?: string;
	sound?: string;
	pattern?: string;
	nuance?: string;
	/** A word the transcription may have got wrong. */
	check?: string;
	/** Seconds the cut was moved by hand: at its start and at its end. */
	lead?: number;
	tail?: number;
	/** The words were corrected by hand. */
	fixed?: boolean;
}

export interface KeyPhrase {
	en: string;
	ko: string;
	kind: string;
	/** 1-based number of the sentence it is in; 0 = none. */
	ex: number;
}

export interface LessonNote {
	id: string;
	title: string;
	/** `s3://…` */
	audio: string;
	seconds: number;
	sentences: Sentence[];
	keys: KeyPhrase[];
}

const round = (n: number) => Math.round(n * 100) / 100;
const num = (n: number) => String(round(n));
const LINE_RE = /^[-*+]\s+(\d+(?:\.\d+)?)\s*(?:→|->)\s*(\d+(?:\.\d+)?)\s*\|\s*(.*)$/;
const CUT_RE = /\s*\((lead|tail|fixed)::\s*(-?\d+(?:\.\d+)?)\s*\)/g;
const NOTES: Record<string, "ko" | "sound" | "pattern" | "nuance" | "check"> = { 뜻: "ko", 소리: "sound", 패턴: "pattern", 뉘앙스: "nuance", 확인: "check" };

export function sentenceLine(s: Sentence): string {
	const more = [s.lead ? ` (lead:: ${num(s.lead)})` : "", s.tail ? ` (tail:: ${num(s.tail)})` : "", s.fixed ? " (fixed:: 1)" : ""].join("");
	return `- ${num(s.from)} → ${num(s.to)} | ${s.text.replace(/\s+/g, " ").trim()}${more}`;
}

export function parseLesson(text: string | null): LessonNote | null {
	if (!text) return null;
	const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
	const of = (k: string) => {
		const v = new RegExp(`^${k}:\\s*(.*)$`, "m").exec(fm)?.[1].trim() ?? "";
		try {
			return v.startsWith('"') ? (JSON.parse(v) as string) : v;
		} catch {
			return v;
		}
	};
	const id = of("id");
	if (!ID_RE.test(id)) return null;
	const sentences: Sentence[] = [];
	const keys: KeyPhrase[] = [];
	let sec = "";
	let cur: Sentence | null = null;
	for (const l of text.split(/\r?\n/)) {
		if (/^##\s/.test(l)) {
			sec = /^##\s+문장/.test(l) ? "s" : /^##\s+핵심 표현/.test(l) ? "k" : "";
			cur = null;
			continue;
		}
		if (sec === "s") {
			const m = LINE_RE.exec(l);
			if (m) {
				const s: Sentence = { from: Number(m[1]), to: Number(m[2]), text: "" };
				s.text = m[3]
					.replace(CUT_RE, (_all, k: string, v: string) => {
						if (k === "fixed") s.fixed = true;
						else if (Number(v)) s[k as "lead" | "tail"] = Number(v);
						return "";
					})
					.trim();
				cur = s.text && s.to > s.from ? s : null;
				if (cur) sentences.push(cur);
				continue;
			}
			const sub = /^\s+[-*+]\s+([^:：]+)[:：]\s*(.+)$/.exec(l);
			if (sub && cur && NOTES[sub[1].trim()]) cur[NOTES[sub[1].trim()]] = sub[2].trim();
		} else if (sec === "k" && isItem(l)) {
			const m = /^\s*[-*+]\s+(.+?)\s+(?:—|–|-)\s+(.+)$/.exec(l.replace(/\s*\((?:kind|ex)::[^)]*\)/g, ""));
			if (m) keys.push({ en: m[1].trim(), ko: m[2].trim(), kind: field(l, "kind") || "표현", ex: Number(field(l, "ex")) || 0 });
		}
	}
	if (!sentences.length) return null;
	return { id, title: of("title"), audio: of("audio"), seconds: Number(of("seconds")) || 0, sentences, keys };
}

/** The note with one sentence's own line changed (its words, or where it is cut); every other line, its notes too, as it is. */
export function withSentence(text: string, index: number, next: Sentence): string {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = text.split(/\r?\n/);
	let sec = false;
	let n = -1;
	for (let i = 0; i < lines.length; i++) {
		if (/^##\s/.test(lines[i])) sec = /^##\s+문장/.test(lines[i]);
		else if (sec && LINE_RE.test(lines[i]) && ++n === index) {
			lines[i] = sentenceLine(next);
			return lines.join(eol);
		}
	}
	return text;
}

// ───────────────────────── 한 문장 틀기 ─────────────────────────

/** A breath before the first word and after the last (the cuts are set to the silences already). */
export const PAD_LEAD = 0.05;
export const PAD_TAIL = 0.05;
export const NUDGE = 0.2;
const NUDGE_MAX = 2;

/** What is played for a sentence, with the hand's corrections. */
export function spanOf(s: Sentence, total = 0): { from: number; to: number } {
	const from = Math.max(0, s.from - PAD_LEAD + (s.lead ?? 0));
	const to = Math.max(from + 0.3, s.to + PAD_TAIL + (s.tail ?? 0));
	return { from: round(from), to: round(total > 0 ? Math.min(total, to) : to) };
}

export function nudged(s: Sentence, side: "lead" | "tail", by: number): Sentence {
	const v = Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, round((s[side] ?? 0) + by)));
	const out = { ...s };
	if (v) out[side] = v;
	else delete out[side];
	return out;
}

/** The sentence being said at `time` (the last one begun); -1 before the first. */
export function sentenceAt(sentences: readonly Sentence[], time: number): number {
	let hit = -1;
	for (let i = 0; i < sentences.length; i++) {
		if (spanOf(sentences[i]).from <= time + 0.02) hit = i;
		else break;
	}
	return hit;
}

export const REPEATS = [1, 3, 5, 0] as const;
/** 0 = until stopped. */
export type Repeat = (typeof REPEATS)[number];
export const nextRepeat = (r: Repeat): Repeat => REPEATS[(REPEATS.indexOf(r) + 1) % REPEATS.length];

/** The note lines a card of the sentence gets. */
export function cardNotes(s: Sentence): string[] {
	return [s.sound ? `소리: ${s.sound}` : "", s.pattern ? `패턴: ${s.pattern}` : "", s.nuance ? `뉘앙스: ${s.nuance}` : ""].filter(Boolean);
}

// ───────────────────────── 오늘 들을 것 ─────────────────────────

/**
 * Today's lesson: the one chosen (the day began with it, or it was gone to) while it is in the list,
 * else the one finished today, else the first not finished.
 */
export function lessonOfDay(lessons: readonly Lesson[], today: string, chosen?: string): Lesson | null {
	const mine = chosen ? lessons.find((c) => c.id === chosen) : undefined;
	return mine ?? [...lessons].reverse().find((c) => c.heard === today) ?? lessons.find((c) => !c.heard) ?? null;
}

/** The lesson finished last, other than the one on show (어제 것 한 번 더). */
export function lessonBefore(lessons: readonly Lesson[], now: Lesson | null): Lesson | null {
	let hit: Lesson | null = null;
	for (const c of lessons) if (c.heard && c.id !== now?.id && (!hit || c.heard >= hit.heard)) hit = c;
	return hit;
}

/**
 * 「다음 회차로」: the next lesson not finished after `at`, going round the list; when every other one
 * was, simply the next. null when there is no other.
 */
export function lessonAfter(lessons: readonly Lesson[], at: Lesson | null): Lesson | null {
	const i = at ? lessons.findIndex((c) => c.id === at.id) : -1;
	const round = [...lessons.slice(i + 1), ...lessons.slice(0, Math.max(0, i))];
	return round.find((c) => !c.heard) ?? round[0] ?? null;
}
