/**
 * 콘텐츠 스튜디오 data (`12 Flywheel/AGENTS.md` 「2-1」「3-5」; v5 「콘텐츠 원고 PRD」).
 *
 *   <요소>/02 산출물/원고/날짜 제목.md     원고 — `./draft.ts`
 *   <요소>/02 산출물/{채널}/날짜 제목.md   게시물 — 파일 하나 = 보드 카드 하나, 단계는 `stage` 한 칸
 *                                         (뉴스레터는 `YYYY-Www 제목.md`)
 *   <요소>/03 글감/글감 YYYY-MM.md        옛 글감 (v5부터 읽기만 — 옛 게시물의 출처)
 *   <요소>/99 작업실/글감 소스.md          옛 소스 등록부 (v5부터 쓰지 않음; 파서는 남김)
 *
 * md is the only source of truth. Media live in S3 (only their https addresses are written here).
 * 「예약 보내기」 posts the payload to the channel webhook. Results come back in the same bucket,
 * outside the upload prefix: LinkedIn `studio/results/{id}.json`, Threads `…/threads/{id}.json`,
 * Instagram `…/instagram/{id}.json`. Manual and automatic reads use one key function.
 *
 * Pure module (no Obsidian imports).
 */

import { resultObjectKey } from "./s3.ts";

export type ChannelKey = "li" | "th" | "ig" | "yt" | "nl";
/** Channels with an intake (「예약 보내기」·「지금 발행」·발행 결과). 유튜브·뉴스레터 are posted by hand (「발행했어요…」). */
export type SendKey = "li" | "th" | "ig";
export const SEND_KEYS: readonly SendKey[] = ["li", "th", "ig"];
export const canSend = (key: string): key is SendKey => (SEND_KEYS as readonly string[]).includes(key);

export interface ChannelDef {
	key: ChannelKey;
	/** Folder name under `02 산출물/` and the label. */
	name: string;
	/** Payload `channel`. */
	api: string;
	/** Characters per post (Threads: per post of the 타래; Instagram: caption). */
	limit: number;
	/** Body sections the editor owns. */
	section: string;
}

export const CHANNELS: ChannelDef[] = [
	{ key: "li", name: "링크드인", api: "linkedin", limit: 3000, section: "본문" },
	{ key: "th", name: "스레드", api: "threads", limit: 500, section: "" },
	{ key: "ig", name: "인스타그램", api: "instagram", limit: 2200, section: "캡션" },
	{ key: "yt", name: "유튜브", api: "youtube", limit: 5000, section: "대본" },
	{ key: "nl", name: "뉴스레터", api: "newsletter", limit: 20000, section: "본문" },
];

export const channelByName = (name: string): ChannelDef | undefined => CHANNELS.find((c) => c.name === name);
export const channelByKey = (key: string): ChannelDef => CHANNELS.find((c) => c.key === key) ?? CHANNELS[0];

export const STAGES = ["초안", "다듬기", "미디어", "예약", "발행"] as const;
export type Stage = (typeof STAGES)[number];
export const isStage = (s: string): s is Stage => (STAGES as readonly string[]).includes(s);

export const FORMATS: Record<ChannelKey, string[]> = {
	li: ["글만", "링크", "이미지", "문서", "영상"],
	th: ["타래"],
	ig: ["피드", "캐러셀", "릴스"],
	yt: ["쇼츠", "롱폼"],
	nl: ["주간"],
};

/** Sections the editor shows below the main text (`## 카드` · `## 대본` · `## 설명`, AGENTS 「3-5」). */
export function extraSections(ch: ChannelKey, format: string): string[] {
	if (ch === "ig") return format === "캐러셀" ? ["카드"] : format === "릴스" ? ["대본"] : [];
	if (ch === "yt") return ["설명"];
	return [];
}

export const HASHTAG_MAX = 30;

export const GLGAM_DIR = "03 글감";
export const OUTPUT_DIR = "02 산출물";
export const WORK_DIR = "99 작업실";
export const SOURCES_FILE = "글감 소스.md";
export const STRATEGY_DIR = "채널 전략";

export const glgamPath = (root: string, ym: string) => `${root}/${GLGAM_DIR}/글감 ${ym}.md`;
export const sourcesPath = (root: string) => `${root}/${WORK_DIR}/${SOURCES_FILE}`;
export const strategyPath = (root: string, ch: ChannelDef) => `${root}/${WORK_DIR}/${STRATEGY_DIR}/${ch.name}.md`;
export const channelDir = (root: string, ch: ChannelDef) => `${root}/${OUTPUT_DIR}/${ch.name}`;

// ───────────────────────── frontmatter (studio keys) ─────────────────────────

export type FmValue = string | string[];

/** Frontmatter block → its lines and the body. No frontmatter → `fm: null`. */
export function splitFm(text: string): { fm: string[] | null; body: string } {
	const t = text.replace(/^﻿/, "");
	const lines = t.split(/\r?\n/);
	if (lines[0]?.trim() !== "---") return { fm: null, body: t };
	const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
	if (end === -1) return { fm: null, body: t };
	return { fm: lines.slice(1, end), body: lines.slice(end + 1).join("\n") };
}

function unquote(v: string): string {
	const s = v.trim();
	if (s.length >= 2 && s[0] === s[s.length - 1] && (s[0] === '"' || s[0] === "'")) {
		const inner = s.slice(1, -1);
		return s[0] === '"' ? inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\") : inner.replace(/''/g, "'");
	}
	const c = /\s+#/.exec(s);
	return c ? s.slice(0, c.index).trim() : s;
}

/** `[a, "b, c", [[x]]]` → items; quotes respected, `[[…]]` kept whole. */
export function parseFlowList(raw: string): string[] {
	const inner = raw.trim().replace(/^\[/, "").replace(/\]$/, "");
	const out: string[] = [];
	let cur = "";
	let q = "";
	let depth = 0;
	for (let i = 0; i < inner.length; i++) {
		const ch = inner[i];
		if (q) {
			cur += ch;
			if (ch === "\\" && q === '"') {
				cur += inner[++i] ?? "";
				continue;
			}
			if (ch === q) q = "";
			continue;
		}
		if (ch === '"' || ch === "'") {
			q = ch;
			cur += ch;
		} else if (ch === "[") {
			depth++;
			cur += ch;
		} else if (ch === "]") {
			depth--;
			cur += ch;
		} else if (ch === "," && depth === 0) {
			out.push(cur);
			cur = "";
		} else cur += ch;
	}
	if (cur.trim()) out.push(cur);
	return out.map(unquote).filter((x) => x !== "");
}

/** Every top-level key → value (flow and block lists become arrays). */
export function readFm(text: string): Record<string, FmValue> {
	const { fm } = splitFm(text);
	const out: Record<string, FmValue> = {};
	if (!fm) return out;
	let last = "";
	for (const line of fm) {
		const item = /^\s+-\s+(.*)$/.exec(line) ?? (last && /^-\s+(.*)$/.exec(line));
		if (item && last) {
			const cur = out[last];
			const list = Array.isArray(cur) ? cur : [];
			const v = unquote(item[1]);
			if (v) list.push(v);
			out[last] = list;
			continue;
		}
		const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
		if (!m) continue;
		last = m[1];
		const raw = m[2].trim();
		out[m[1]] = raw.startsWith("[") ? parseFlowList(raw) : unquote(raw);
	}
	return out;
}

const NEEDS_QUOTE = /^$|^[\s\-?:,[\]{}#&*!|>'"%@`]|: |\s#|\s$/;

/** One scalar as YAML; quoted when YAML would misread it. */
export function yamlScalar(v: string): string {
	if (/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(v)) return v.includes(" ") ? `"${v}"` : v;
	return NEEDS_QUOTE.test(v) || /^(true|false|null|~|-?\d+(\.\d+)?)$/.test(v) ? JSON.stringify(v) : v;
}

export function yamlValue(v: FmValue): string {
	if (Array.isArray(v)) return `[${v.map((x) => JSON.stringify(x)).join(", ")}]`;
	return v === "" ? "" : yamlScalar(v);
}

/**
 * Set (or remove, `null`) frontmatter keys, keeping every other line as it is. New keys go after
 * `after` (or at the end). A file without frontmatter gets one.
 */
export function setFm(text: string, patch: Record<string, FmValue | null>, order: string[] = []): string {
	const { fm, body } = splitFm(text);
	const lines = fm ? [...fm] : [];
	const keyAt = (k: string) => lines.findIndex((l) => new RegExp(`^${k}\\s*:`).test(l));
	const blockEnd = (i: number) => {
		let j = i + 1;
		while (j < lines.length && /^\s+-\s|^-\s/.test(lines[j]) && !/^[A-Za-z0-9_-]+\s*:/.test(lines[j])) j++;
		return j;
	};
	for (const [k, v] of Object.entries(patch)) {
		const i = keyAt(k);
		if (v === null) {
			if (i >= 0) lines.splice(i, blockEnd(i) - i);
			continue;
		}
		const rendered = k === "now" && v === "true" ? "true" : yamlValue(v);
		const line = `${k}: ${rendered}`.replace(/\s+$/, "");
		if (i >= 0) {
			lines.splice(i, blockEnd(i) - i, line);
			continue;
		}
		// after the nearest earlier key of `order` that exists
		let at = lines.length;
		const pos = order.indexOf(k);
		for (let p = pos - 1; p >= 0; p--) {
			const j = keyAt(order[p]);
			if (j >= 0) {
				at = blockEnd(j);
				break;
			}
		}
		if (pos === 0) {
			const j = order.slice(1).map(keyAt).find((x) => x >= 0);
			if (j !== undefined) at = j;
		}
		lines.splice(at, 0, line);
	}
	return `---\n${lines.join("\n")}\n---\n${body.replace(/^\n*/, fm ? body.match(/^\n*/)![0] : "\n")}`;
}

// ───────────────────────── body sections ─────────────────────────

export interface Section {
	/** `null` = the part before the first `## `. */
	heading: string | null;
	lines: string[];
}

export function splitSections(body: string): Section[] {
	const out: Section[] = [{ heading: null, lines: [] }];
	let fence = false;
	for (const line of body.split(/\r?\n/)) {
		if (/^\s*(```|~~~)/.test(line)) fence = !fence;
		const m = fence ? null : /^##\s+(.+?)\s*$/.exec(line);
		if (m) out.push({ heading: m[1], lines: [] });
		else out[out.length - 1].lines.push(line);
	}
	return out;
}

export function joinSections(secs: Section[]): string {
	const parts: string[] = [];
	for (const s of secs) {
		if (s.heading === null) {
			const pre = trimBlank(s.lines);
			if (pre.length) parts.push(pre.join("\n"));
		} else parts.push([`## ${s.heading}`, "", ...trimBlank(s.lines)].join("\n"));
	}
	return parts.join("\n\n") + "\n";
}

function trimBlank(lines: string[]): string[] {
	let a = 0;
	let b = lines.length;
	while (a < b && !lines[a].trim()) a++;
	while (b > a && !lines[b - 1].trim()) b--;
	return lines.slice(a, b);
}

const sectionText = (s: Section | undefined) => (s ? trimBlank(s.lines).join("\n") : "");

/** Replace (or add, after the last section) one `## heading` section; `match` finds it by name or `name …` prefix. `null` removes it. */
export function setSection(text: string, heading: string, lines: string[] | null, match = heading): string {
	const { fm, body } = splitFm(text);
	const head = fm ? `---\n${fm.join("\n")}\n---\n` : "";
	const secs = splitSections(body);
	const i = secs.findIndex((s) => s.heading !== null && (s.heading === match || s.heading.startsWith(`${match} `)));
	if (lines === null) {
		if (i >= 0) secs.splice(i, 1);
	} else if (i >= 0) secs[i] = { heading, lines };
	else secs.push({ heading, lines });
	return head + "\n" + joinSections(secs);
}

const IMG_LINE = /^!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)\s*$/;

/** One post of a Threads 타래: its text and the media lines inside its section. */
export interface ThreadPart {
	text: string;
	media: string[];
}

export function partOf(lines: string[]): ThreadPart {
	const media: string[] = [];
	const text: string[] = [];
	for (const l of lines) {
		const m = IMG_LINE.exec(l.trim());
		if (m) media.push(m[1]);
		else text.push(l);
	}
	return { text: trimBlank(text).join("\n"), media };
}

// ───────────────────────── posts ─────────────────────────

export interface Post {
	path: string;
	channel: ChannelDef;
	/** File name without `YYYY-MM-DD ` and `.md`. */
	title: string;
	/** Date in the file name ("" if none). */
	date: string;
	/** ISO week in the file name (뉴스레터 `YYYY-Www 제목.md`), else "". */
	week: string;
	id: string;
	stage: Stage;
	format: string;
	/** `YYYY-MM-DD HH:mm` ("" = not scheduled). */
	scheduled: string;
	sent: string;
	published: string;
	url: string;
	/** Publish-result failure reason, cleared on a new send or a 취소 result. */
	error: string;
	/** Set when a schedule was cancelled (`YYYY-MM-DD HH:mm`). Empty on older posts. */
	cancelled: string;
	/** Immediate publish (`now: true` in frontmatter). */
	now: boolean;
	/** Intake warning, shown once and kept until the next send. */
	warning: string;
	media: string[];
	/** 기사 주소 (링크드인 「링크」). */
	link: string;
	linkTitle: string;
	linkDescription: string;
	linkThumbnail: string;
	from: string[];
	topic: string;
	hashtags: string[];
	ratio: string;
	alt: string[];
	/** Single-text channels (링크드인 본문 · 인스타그램 캡션). */
	text: string;
	/** Threads 타래 (`## 1`, `## 2` …); one part for the other channels. */
	parts: ThreadPart[];
	/** Every `## ` section's text (카드 · 대본 · 설명 · old 글 증폭 sections …). */
	sections: Record<string, string>;
}

export const FM_ORDER = ["id", "channel", "format", "stage", "from", "topic", "media", "link", "link_title", "link_description", "link_thumbnail", "ratio", "alt", "hashtags", "scheduled", "sent", "published", "url", "error", "cancelled", "now", "warning"];

const str = (v: FmValue | undefined) => (Array.isArray(v) ? v.join(", ") : (v ?? "")).trim();
const list = (v: FmValue | undefined) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => x.trim()).filter(Boolean);

/** `YYYY-MM-DD 제목` (posts, 원고) or `YYYY-Www 제목` (뉴스레터). */
export function fileTitle(path: string): { date: string; title: string; week: string } {
	const base = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
	const m = /^(\d{4}-\d{2}-\d{2})\s+(.*)$/.exec(base);
	if (m) return { date: m[1], title: m[2], week: "" };
	const w = /^(\d{4}-W\d{2})\s+(.*)$/.exec(base);
	return w ? { date: "", title: w[2], week: w[1] } : { date: "", title: base, week: "" };
}

export function parsePost(path: string, text: string, ch: ChannelDef): Post {
	const fm = readFm(text);
	const { body } = splitFm(text);
	const secs = splitSections(body);
	const { date, title, week } = fileTitle(path);
	const published = str(fm.published);
	const st = str(fm.stage);
	const stage: Stage = published ? "발행" : isStage(st) ? st : "초안";
	let parts: ThreadPart[];
	let textOut = "";
	if (ch.key === "th") {
		const nums = secs.filter((s) => s.heading !== null && /^\d+$/.test(s.heading));
		parts = nums.length ? nums.map((s) => partOf(s.lines)) : [partOf((secs.find((s) => s.heading === "본문") ?? secs[0]).lines)];
		if (!parts.length) parts = [{ text: "", media: [] }];
	} else {
		const own = secs.find((s) => s.heading === ch.section) ?? secs.find((s) => s.heading === "본문") ?? (secs.length === 1 ? secs[0] : undefined);
		textOut = sectionText(own);
		parts = [{ text: textOut, media: [] }];
	}
	return {
		path,
		channel: ch,
		title,
		date,
		week,
		id: str(fm.id),
		stage,
		format: str(fm.format) || (ch.key === "li" ? (list(fm.media).length ? "이미지" : "글만") : FORMATS[ch.key][0] === "피드" ? "캐러셀" : FORMATS[ch.key][0]),
		scheduled: str(fm.scheduled),
		sent: str(fm.sent),
		published,
		url: str(fm.url),
		error: str(fm.error),
		cancelled: str(fm.cancelled),
		now: str(fm.now) === "true",
		warning: str(fm.warning),
		media: list(fm.media),
		link: str(fm.link),
		linkTitle: str(fm.link_title),
		linkDescription: str(fm.link_description),
		linkThumbnail: str(fm.link_thumbnail),
		from: list(fm.from),
		topic: str(fm.topic),
		hashtags: list(fm.hashtags).map((h) => h.replace(/^#/, "")),
		ratio: str(fm.ratio) || (ch.key === "ig" ? "4:5" : ""),
		alt: Array.isArray(fm.alt) ? fm.alt : [],
		text: textOut,
		parts,
		sections: Object.fromEntries(secs.filter((s) => s.heading !== null).map((s) => [s.heading as string, sectionText(s)])),
	};
}

/** The editor's text back into the file: only the sections the channel owns change. */
export function setPostBody(text: string, ch: ChannelDef, value: { text?: string; parts?: ThreadPart[] }): string {
	const { fm, body } = splitFm(text);
	const head = fm ? `---\n${fm.join("\n")}\n---\n` : "";
	const secs = splitSections(body);
	if (ch.key === "th") {
		const parts = value.parts ?? [];
		const isNum = (s: Section) => s.heading !== null && /^\d+$/.test(s.heading);
		let at = secs.findIndex(isNum);
		if (at < 0) {
			at = secs.findIndex((s) => s.heading === "본문");
			if (at >= 0) secs.splice(at, 1);
			else {
				// the whole old text was the one post: keep a title line (`# …`) only
				secs[0].lines = secs[0].lines.filter((l) => /^#\s/.test(l));
				at = secs.length;
			}
		}
		const rest = secs.filter((s) => !isNum(s));
		const before = rest.slice(0, Math.min(at, rest.length));
		const after = rest.slice(before.length);
		const mine: Section[] = parts.map((p, i) => ({ heading: String(i + 1), lines: [...(p.text ? p.text.split("\n") : []), ...(p.media.length ? ["", ...p.media.map((u) => `![](${u})`)] : [])] }));
		return head + "\n" + joinSections([...before, ...mine, ...after]);
	}
	const own = secs.find((s) => s.heading === ch.section) ?? secs.find((s) => s.heading === "본문");
	const lines = (value.text ?? "").split("\n");
	if (own) own.lines = lines;
	else {
		// no owned section yet: keep a `# title` line, the rest of the old preamble becomes the text
		const pre = secs[0];
		const keep = pre.lines.filter((l) => /^#\s/.test(l));
		pre.lines = keep;
		secs.splice(1, 0, { heading: ch.section, lines });
	}
	return head + "\n" + joinSections(secs);
}

export function postSkeleton(ch: ChannelDef, id: string, from: string[], format = ""): string {
	const fm: Record<string, FmValue> = { id, channel: ch.name, format: format || FORMATS[ch.key][0], stage: "초안", from };
	if (ch.key === "ig") fm.ratio = "4:5";
	const lines = Object.entries(fm).map(([k, v]) => `${k}: ${yamlValue(v)}`);
	lines.push("scheduled:", "sent:", "published:", "url:");
	const body = ch.key === "th" ? "## 1\n\n" : `## ${ch.section}\n\n`;
	return `---\n${lines.join("\n")}\n---\n\n${body}`;
}

/** A new post's whole file made from another post (「새 글로 옮기기」): skeleton + extra frontmatter + body. */
export function seededPostText(ch: ChannelDef, id: string, seed: { from: string[]; parts: ThreadPart[]; fm: Record<string, FmValue> }): string {
	let text = postSkeleton(ch, id, seed.from);
	if (Object.keys(seed.fm).length) text = setFm(text, seed.fm, FM_ORDER);
	return setPostBody(text, ch, ch.key === "th" ? { parts: seed.parts } : { text: seed.parts[0]?.text ?? "" });
}

/** `C-YYYYMMDD-NN` — the key that matches `studio/results/{id}.json` to a post. */
export function newPostId(date: string, taken: Iterable<string>): string {
	const base = `C-${date.replace(/-/g, "")}-`;
	const used = new Set(taken);
	for (let n = 1; n < 1000; n++) {
		const id = `${base}${String(n).padStart(2, "0")}`;
		if (!used.has(id)) return id;
	}
	return `${base}${Date.now()}`;
}

/** File-name safe title. */
export function safeTitle(t: string): string {
	return t.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "제목 없음";
}

/** Characters as the channels count them (code points). */
export const charCount = (s: string) => [...s].length;

/** Text actually sent: Instagram caption + hashtags at the end. */
export function captionOut(p: Post): string {
	if (p.channel.key !== "ig" || !p.hashtags.length) return p.text;
	return `${p.text.replace(/\s+$/, "")}\n\n${p.hashtags.map((h) => `#${h}`).join(" ")}`;
}

export interface Problem {
	level: "block" | "warn";
	text: string;
}

/** What stops 「예약 보내기」 (and what only warns). */
export const NO_INTAKE_NOTE = "유튜브·뉴스레터는 아직 예약 보내기 통로가 없어요. 직접 올린 뒤 「발행했어요…」로 주소를 넣어 주세요.";

export function postProblems(p: Post, ctx?: { now?: number; mediaPrefix?: string }): Problem[] {
	const out: Problem[] = [];
	const ch = p.channel;
	if (!canSend(ch.key)) return [{ level: "block", text: NO_INTAKE_NOTE }];
	if (ch.key === "th") {
		for (const text of threadsProblems(threadsDraft(p), ctx)) out.push({ level: "block", text });
		// 일부 발행 · 결과 불명: same id is refused by the server (fully 발행 posts already have the send button off).
		if (isPartialNote(p.warning) || isUnknownNote(p.warning) || isCancelPending(p)) out.push({ level: "block", text: threadsResendBlock(p) });
	} else {
		if (!p.text.trim()) out.push({ level: "block", text: ch.key === "ig" ? "캡션이 비어 있어요." : "본문이 비어 있어요." });
		const n = charCount(captionOut(p));
		if (n > ch.limit) out.push({ level: "block", text: `${ch.limit.toLocaleString()}자를 넘어요 (${n.toLocaleString()}자).` });
	}
	if (ch.key === "ig") {
		if (!p.media.length) out.push({ level: "block", text: "인스타그램은 사진이나 영상이 있어야 해요." });
		if (p.format === "피드" && p.media.length > 1) out.push({ level: "warn", text: "피드 1장인데 미디어가 여러 개예요. 첫 장만 올라가요." });
		if (p.format === "캐러셀" && p.media.length < 2) out.push({ level: "block", text: "캐러셀은 2장 이상이어야 해요." });
		if (p.format === "릴스" && !p.media.some(isVideo)) out.push({ level: "block", text: "릴스에는 영상이 있어야 해요." });
		if (p.hashtags.length > HASHTAG_MAX) out.push({ level: "block", text: `해시태그가 ${HASHTAG_MAX}개를 넘어요.` });
	}
	if (ch.key === "li" && (p.format === "이미지" || p.format === "영상" || p.format === "문서") && !p.media.length) out.push({ level: "warn", text: `형식이 「${p.format}」인데 미디어가 없어요.` });
	if (ch.key === "li" && p.format === "링크") {
		const link = p.link.trim();
		if (!link) out.push({ level: "block", text: "기사 주소를 넣어 주세요." });
		else if (!isHttpUrl(link)) out.push({ level: "block", text: "기사 주소가 올바르지 않아요." });
	}
	if ((ch.key === "li" || ch.key === "ig") && p.scheduled) {
		const lead = leadProblem(ch.key, p.scheduled, ctx?.now ?? Date.now(), p.format);
		if (lead) out.push({ level: "block", text: lead });
	}
	if (!p.scheduled) out.push({ level: "block", text: "예약 날짜와 시각을 정해 주세요." });
	return out;
}

/** Editor 「지금 발행」: same hue as 「예약 보내기」 (`mod-cta`), lighter fill. Not `is-ghost`. */
export const SEND_NOW_BUTTON_CLASS = "st-btn st-now st-wide";
/** Board-menu row class so 「지금 발행…」 reads as a button. */
export const SEND_NOW_MENU_CLASS = "st-now-menu";

/** 「지금 발행」 ignores a missing time and a time that is too soon — it picks its own `at`. */
export function blocksNow(problems: Problem[]): boolean {
	return problems.some((x) => x.level === "block" && !x.text.startsWith("예약 날짜") && !x.text.includes("1분 뒤") && !x.text.includes("2분 뒤") && !x.text.includes("10분 뒤"));
}

/** LinkedIn/Threads 60s; Instagram 120s; LinkedIn 「영상」 10분. Null when far enough or unset. */
export function leadProblem(channel: ChannelKey, scheduled: string, now = Date.now(), format = ""): string | null {
	if (!scheduled || channel === "th") return null;
	const at = scheduledInstant(scheduled);
	if (at == null) return null;
	const need = channelMinLeadMs(channel, format);
	if (at >= now + need) return null;
	if (channel === "ig") return "예약 시각은 지금보다 2분 뒤여야 해요.";
	if (channel === "li" && format === "영상") return "예약 시각은 지금보다 10분 뒤여야 해요.";
	return "예약 시각은 지금보다 1분 뒤여야 해요.";
}

/** http(s) URL with a host. */
export function isHttpUrl(s: string): boolean {
	try {
		const u = new URL(s);
		return (u.protocol === "http:" || u.protocol === "https:") && !!u.hostname;
	} catch {
		return false;
	}
}

export const isVideo = (u: string) => /\.(mp4|mov|m4v|webm)(\?|$)/i.test(u);

// ───────────────────────── Threads intake (same rules as studio-threads-intake) ─────────────────────────

export const THREADS_MEDIA_EXT = new Set(["jpg", "jpeg", "png", "gif", "mp4", "mov", "webp"]);
export const THREADS_MAX_TEXT = 500;
export const THREADS_MAX_LINKS = 5;
export const THREADS_MAX_MEDIA = 20;
export const THREADS_MAX_ALT = 1000;
export const THREADS_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const THREADS_MAX_VIDEO_BYTES = 1024 * 1024 * 1024;
export const THREADS_MIN_LEAD_MS = 60_000;
const THREADS_ID_RE = /^[A-Za-z0-9_-]{1,61}$/;
const THREADS_LINK_RE = /https?:\/\/[^\s<>"']+/gi;

/** Threads length: 1 per character, except emoji / ZWJ / the BMP symbol block, which count as UTF-8 bytes. */
export function threadsTextLength(text: string): number {
	let n = 0;
	for (const ch of text) {
		const cp = ch.codePointAt(0) ?? 0;
		if (cp >= 0x10000 || (cp >= 0x2000 && cp <= 0x2bff) || (cp >= 0xfe00 && cp <= 0xfe0f) || cp === 0x200d) n += new TextEncoder().encode(ch).length;
		else n += 1;
	}
	return n;
}

export function threadsUniqueLinks(text: string): string[] {
	return [...new Set([...text.matchAll(THREADS_LINK_RE)].map((m) => m[0].replace(/[.,!?)\]}>\'\"]+$/, "").toLowerCase()))];
}

export function mediaExtOf(ref: string): string | null {
	const path = ref.split("?")[0].split("#")[0];
	const last = path.replace(/\/+$/, "").split("/").pop() ?? "";
	if (!last.includes(".")) return null;
	return last.split(".").pop()!.toLowerCase();
}

/** Local file gate before upload. Null means the file may go up. */
export function threadsUploadProblem(name: string, size: number): string | null {
	const ext = mediaExtOf(name);
	if (!ext || !THREADS_MEDIA_EXT.has(ext)) return `지원하지 않는 미디어: ${ext || "알 수 없음"} (jpg/jpeg/png/gif/mp4/mov/webp만 가능)`;
	const video = ext === "mp4" || ext === "mov";
	if (video && size > THREADS_MAX_VIDEO_BYTES) return "영상이 1GB를 넘어요.";
	if (!video && size > THREADS_MAX_IMAGE_BYTES) return "이미지가 8MB를 넘어요.";
	return null;
}

export type ThreadsMedia = string | { url: string; alt?: string };

export interface ThreadsDraftPart {
	text: string;
	media: ThreadsMedia[];
}

export interface ThreadsDraft {
	/** Part 1 (the first post). */
	text: string;
	media: ThreadsMedia[];
	partsCount: number;
	/** Every part in order, part 1 included (internal; the payload sends 2..N). Absent = one post made of `text`/`media`. */
	parts?: ThreadsDraftPart[];
	topic: string;
	scheduled: string;
	id: string;
}

/** Threads 타래: at most this many posts (part 1 + 19 replies). */
export const THREADS_MAX_PARTS = 20;

/**
 * 타래 → draft. One part: as before (the first non-empty section).
 * Two or more `## n` sections: all kept in order, empty ones included, so the check can name them.
 * Frontmatter `alt` belongs to part 1's media, by index.
 */
export function threadsDraft(p: Post): ThreadsDraft {
	const withAlt = (urls: string[]): ThreadsMedia[] =>
		urls.map((url, i) => {
			const alt = (p.alt[i] ?? "").trim();
			return alt ? { url, alt } : url;
		});
	const base = { topic: p.topic.trim(), scheduled: p.scheduled, id: p.id.trim() };
	if (p.parts.length > 1) {
		const parts = p.parts.map((x, i) => ({ text: x.text.trim(), media: i === 0 ? withAlt(x.media) : [...x.media] }));
		return { ...base, text: parts[0].text, media: parts[0].media, partsCount: parts.length, parts };
	}
	const first = p.parts.find((x) => x.text.trim() || x.media.length);
	const text = (first?.text ?? p.text).trim();
	const media = withAlt(first ? first.media : p.media);
	return { ...base, text, media, partsCount: first ? 1 : 0, parts: [{ text, media }] };
}

/** A post (or 타래 part) needs text or media — either one is enough, so a media-only part is fine. */
export const THREADS_EMPTY_PART = "글과 미디어가 모두 비어 있어요.";

/** Text, link, and media checks for one post (one 타래 part). */
function threadsPartProblems(part: ThreadsDraftPart, prefix: string): string[] {
	const out: string[] = [];
	if (!part.text && !part.media.length) out.push(THREADS_EMPTY_PART);
	const n = threadsTextLength(part.text);
	if (n > THREADS_MAX_TEXT) out.push(`본문이 500자를 넘어요: ${n}/${THREADS_MAX_TEXT} (이모티콘은 바이트 수로 셈)`);
	const links = threadsUniqueLinks(part.text);
	if (links.length > THREADS_MAX_LINKS) out.push(`링크가 너무 많음: ${links.length}/${THREADS_MAX_LINKS}`);
	if (part.media.length > THREADS_MAX_MEDIA) out.push(`미디어가 너무 많음: ${part.media.length}/${THREADS_MAX_MEDIA}`);
	for (const item of part.media) {
		const url = typeof item === "string" ? item : item.url;
		const alt = typeof item === "string" ? "" : (item.alt ?? "");
		if (!url) {
			out.push("미디어 항목에 url이 없어요.");
			continue;
		}
		if (prefix && (!url.startsWith(prefix) || url.includes(".."))) out.push("허용되지 않은 미디어 주소예요. 설정의 S3 폴더 공개 주소만 보낼 수 있어요.");
		const ext = mediaExtOf(url);
		if (!ext || !THREADS_MEDIA_EXT.has(ext)) out.push(`지원하지 않는 미디어: ${ext || "알 수 없음"} (jpg/jpeg/png/gif/mp4/mov/webp만 가능)`);
		if (alt && [...alt].length > THREADS_MAX_ALT) out.push("alt는 1000자 이하여야 해요.");
	}
	return out;
}

/** Korean block messages. `mediaPrefix` is `https://{bucket}.s3.{region}.amazonaws.com/{prefix}/` from settings — never a hard-coded host. */
export function threadsProblems(d: ThreadsDraft, ctx: { now?: number; mediaPrefix?: string } = {}): string[] {
	const out: string[] = [];
	const prefix = (ctx.mediaPrefix ?? "").trim();
	const parts: ThreadsDraftPart[] = d.parts && d.parts.length ? d.parts : [{ text: d.text, media: d.media }];
	if (parts.length > THREADS_MAX_PARTS) out.push(`타래는 글 ${THREADS_MAX_PARTS}개까지 보낼 수 있어요 (지금 ${parts.length}개).`);
	if (parts.length > 1) {
		// Each part: text or media (or both). Same per-post rules as a single post, named by part.
		parts.forEach((part, i) => {
			for (const x of threadsPartProblems(part, prefix)) out.push(`${i + 1}번째 글: ${x}`);
		});
	} else out.push(...threadsPartProblems(parts[0], prefix));
	if (parts.some((x) => x.media.length) && !prefix) out.push("S3 버킷과 리전을 설정해야 스레드 미디어 주소를 확인할 수 있어요.");
	if (d.topic && (d.topic.length < 1 || d.topic.length > 50 || d.topic.includes(".") || d.topic.includes("&"))) out.push("주제는 1~50자이고 . 와 & 는 쓸 수 없어요.");
	if (d.id && !THREADS_ID_RE.test(d.id)) out.push("글 id는 영문·숫자·_·- 만, 61자 이하여야 해요.");
	if (!d.id) out.push("글을 보낼 id가 없어요.");
	if (d.scheduled) {
		const at = scheduledInstant(d.scheduled);
		const now = ctx.now ?? Date.now();
		if (at == null) out.push("예약 시각을 읽을 수 없어요.");
		else if (at < now + THREADS_MIN_LEAD_MS) out.push("예약 시각은 지금보다 1분 뒤여야 해요.");
	}
	return out;
}

/** One Threads reply in `Payload.parts`: same field names and shapes as the top-level `text` / `media`. */
export interface PayloadPart {
	text: string;
	media: ThreadsMedia[];
}

export interface Payload {
	id: string;
	action: "schedule" | "cancel";
	channel: string;
	format: string;
	at: string;
	title: string;
	/** Threads: part 1 (kept for intakes that read one post). */
	text: string;
	/** Threads 타래: parts 2..N in order (top-level `text`/`media` is part 1). Omitted for a single post. */
	parts?: PayloadPart[];
	/** URL string, or `{url, alt}` for Threads. */
	media: (string | { url: string; alt?: string })[];
	alt?: string[];
	ratio?: string;
	topic?: string;
	/** LinkedIn article card. Omitted when absent so older intakes keep the same JSON. */
	article?: { source: string; title?: string; description?: string; thumbnail?: string };
}

/** `2026-01-16 08:00` (Asia/Seoul) → `2026-01-16T08:00:00+09:00`. */
export function atIso(scheduled: string): string {
	const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/.exec(scheduled);
	return m ? `${m[1]}T${m[2]}:${m[3]}:00+09:00` : "";
}

export function buildPayload(p: Post, action: "schedule" | "cancel" = "schedule"): Payload {
	const base: Payload = { id: p.id, action, channel: p.channel.api, format: p.format, at: atIso(p.scheduled), title: p.title, text: "", media: [] };
	if (action === "cancel") return base;
	if (p.channel.key === "th") {
		const d = threadsDraft(p);
		// Top-level `text`/`media` = part 1, exactly as a single post. `parts` = parts 2..N, only when there are any. Title is not published.
		const parts = d.parts && d.parts.length > 1 ? d.parts.slice(1).map((x): PayloadPart => ({ text: x.text, media: x.media })) : undefined;
		return { ...base, text: d.text, media: d.media, ...(parts ? { parts } : {}), ...(d.topic ? { topic: d.topic } : {}) };
	}
	// Only 「링크」 sends an article: a link left over after switching to 이미지/영상 must not drop their media.
	if (p.channel.key === "li" && p.format === "링크") {
		const source = p.link.trim();
		// Never put empty-string keys on article; no source → no article block (send still blocked by postProblems).
		if (!source) return { ...base, text: captionOut(p), media: [] };
		const article: NonNullable<Payload["article"]> = { source };
		if (p.linkTitle.trim()) article.title = p.linkTitle.trim();
		if (p.linkDescription.trim()) article.description = p.linkDescription.trim();
		if (p.linkThumbnail.trim()) article.thumbnail = p.linkThumbnail.trim();
		return { ...base, text: captionOut(p), media: [], article };
	}
	return { ...base, text: captionOut(p), media: p.media, ...(p.channel.key === "ig" ? { ratio: p.ratio, alt: p.alt } : {}) };
}

/** Cancel wording for a 타래 (2+ posts); "" otherwise. Cancelling after part 1 is up stops only the rest. */
export function threadsCancelNote(p: Pick<Post, "channel" | "parts">): string {
	if (p.channel.key !== "th" || p.parts.length < 2) return "";
	return "타래가 이미 올라가기 시작했다면 남은 글만 멈춰요. 이미 올라간 글은 지워지지 않아요.";
}

// ───────────────────────── 발행 결과 (S3 studio/results/{id}.json) ─────────────────────────

export interface ResultRow {
	id: string;
	status: string;
	url: string;
	error: string;
	/** KST `YYYY-MM-DD HH:mm` (older ISO strings still compare). */
	at: string;
	/** Soft server note (e.g. LinkedIn article posted without thumbnail). Absent/empty = ignore. */
	warning?: string;
	/** Threads 타래: number of posts. Absent in older / single-post results. */
	total?: number;
	/** Threads 타래: how many posts went up. */
	publishedCount?: number;
	/** Threads 타래: per-post outcome, as written by the server. */
	parts?: ResultPartRow[];
}

export interface ResultPartRow {
	/** 1-based post number as the server writes it (`index: 1` = part 1, part 1 included). 0-based files are still read. */
	index: number;
	status: string;
	id: string;
	url: string;
	error: string;
}

const PUBLISHED = /^(발행|published|success|ok|done)$/i;
const PARTIAL = /^(partial|부분|일부)$/i;
const FAILED = /^(실패|failed|fail|error)$/i;
const CANCELLED = /^취소$/;
/** Server could not tell whether it went up (a person has to look on Threads). Not 실패, not 발행. */
const UNKNOWN = /^(결과 불명|unknown)$/i;
/** A 타래 post the server stopped (only inside `parts`). */
const PART_CANCELLED = /^(취소|cancelled|canceled|skipped)$/i;

const resultStr = (v: unknown) => (v == null ? "" : String(v)).trim();
const resultInt = (v: unknown): number | undefined => {
	const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
	return Number.isInteger(n) && n >= 0 ? n : undefined;
};

/**
 * `parts` of a result file. The server writes `index` 1-based with part 1 included (`index: 1` = part 1).
 * Bad entries are skipped; a missing / bad index falls back to the 1-based array position.
 */
function resultParts(v: unknown): ResultPartRow[] | undefined {
	if (!Array.isArray(v)) return undefined;
	const out: ResultPartRow[] = [];
	v.forEach((x, i) => {
		if (!x || typeof x !== "object" || Array.isArray(x)) return;
		const o = x as Record<string, unknown>;
		out.push({ index: resultInt(o.index) ?? i + 1, status: resultStr(o.status), id: resultStr(o.id), url: resultStr(o.url), error: resultStr(o.error) });
	});
	return out;
}

/** One result file. Null when the body is not a result object. */
export function parseResultJson(text: string): ResultRow | null {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return null;
	}
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const o = raw as Record<string, unknown>;
	const id = resultStr(o.id);
	if (!id) return null;
	const row: ResultRow = { id, status: resultStr(o.status), url: resultStr(o.url), error: resultStr(o.error), at: resultStr(o.at) };
	// Optional fields: a file with only status + url reads exactly as before.
	const warning = resultStr(o.warning);
	const total = resultInt(o.total);
	const publishedCount = resultInt(o.published_count);
	const parts = resultParts(o.parts);
	if (warning) row.warning = warning;
	if (total !== undefined) row.total = total;
	if (publishedCount !== undefined) row.publishedCount = publishedCount;
	if (parts) row.parts = parts;
	return row;
}

/**
 * 타래 summary for a result, or "" when there is nothing to add (single post, or every post up).
 * `타래 3개 중 2개 게시 · 3번째 글 실패: 이유 · 나머지는 취소됨`.
 * Part numbers: `index` is 1-based (server contract: `index: 1` = part 1). A file with some `index: 0`
 * is read as 0-based (older / fallback writers).
 */
export function threadsResultNote(r: ResultRow): string {
	const parts = r.parts ?? [];
	const total = r.total ?? (parts.length || undefined);
	const ok = resultUpCount(r);
	const bits: string[] = [];
	if (total !== undefined && total > 1 && ok !== undefined && ok < total) bits.push(`타래 ${total}개 중 ${ok}개 게시`);
	for (const x of parts) if (FAILED.test(x.status)) bits.push(`${partNumber(parts, x)}번째 글 실패: ${x.error || "이유 없음"}`);
	for (const x of parts) if (UNKNOWN.test(x.status)) bits.push(`${partNumber(parts, x)}번째 글 결과 불명`);
	if (parts.some((x) => PART_CANCELLED.test(x.status)) || (CANCELLED.test(r.status) && bits.length)) bits.push("나머지는 취소됨");
	return bits.join(" · ");
}

/** Human part number (1 = part 1). `index` is 1-based by default; 0-based only when some entry has index 0. */
function partNumber(parts: ResultPartRow[], x: ResultPartRow): number {
	return parts.some((y) => y.index === 0) ? x.index + 1 : x.index;
}

/** Posts that went up: `published_count`, else counted from `parts`; undefined when the file says neither. */
function resultUpCount(r: ResultRow): number | undefined {
	const parts = r.parts ?? [];
	return r.publishedCount ?? (parts.length ? parts.filter((x) => PUBLISHED.test(x.status)).length : undefined);
}

/** A `warning` written by `resultPatch` for a 타래 that did not fully go up. */
export const isPartialNote = (s: string) => /^타래 \d+개 중 \d+개 게시/.test(s) || /^\d+번째 글 실패:/.test(s) || s.startsWith(THREADS_PARTIAL_NOTE);

/** Badge detail while a late cancel waits for the server's result. */
export const CANCEL_PENDING_NOTE = "예약 시각이 지난 뒤 취소했어요. 이미 올라간 글이 있는지 발행 결과를 기다리는 중이에요.";

/** Fallback `warning` when a result says posts went up but not how many of how many (e.g. `취소` + `published_count`). */
export const THREADS_PARTIAL_NOTE = "타래 일부 게시";

/** How long before `scheduled` a cancel is still treated as possibly too late (clock skew, intake lead). */
export const CANCEL_LATE_MS = 60_000;

/**
 * 「예약 취소」 on a sent Threads post whose time has come (or is within `CANCEL_LATE_MS`): the server may already
 * be posting the 타래. Unparseable `scheduled` counts as late (the safe side).
 */
export function cancelMayBeLate(p: Pick<Post, "channel" | "sent" | "scheduled">, now = Date.now()): boolean {
	if (p.channel.key !== "th" || !p.sent) return false;
	const at = scheduledInstant(p.scheduled);
	return at == null || at - now <= CANCEL_LATE_MS;
}

/**
 * Frontmatter for 「예약 취소」 (after the cancel POST succeeded).
 * Early (before the time): as always — 다듬기, `sent` cleared.
 * Late (Threads, time has come): 다듬기 + `cancelled`, but `sent` and the id are KEPT, so the result reads go on
 * reading `results/threads/{id}.json` and a later 「n개 중 m개 게시」 / 결과 불명 still lands on this post.
 */
export function cancelPatch(p: Pick<Post, "channel" | "sent" | "scheduled">, stamp: string, now = Date.now()): Record<string, FmValue | null> {
	if (cancelMayBeLate(p, now)) return { stage: "다듬기", error: null, cancelled: stamp, now: null };
	return { stage: "다듬기", sent: null, error: null, cancelled: stamp, now: null };
}

/** Cancelled after the time came, and no result has settled it yet (`sent` kept on purpose by `cancelPatch`). */
export function isCancelPending(p: { sent?: string; cancelled?: string; published?: string; stage?: string }): boolean {
	return !!p.sent && !!p.cancelled && !p.published && p.stage !== "발행";
}

/** Badge / message for a `결과 불명` result. Also the start of the stored `warning`. */
export const THREADS_UNKNOWN_NOTE = "결과 불명 · Threads에서 직접 확인해 주세요";
/** A `warning` written by `resultPatch` for a `결과 불명` result. */
export const isUnknownNote = (s: string) => s.startsWith(THREADS_UNKNOWN_NOTE);

/** Part 1 went up: a top-level `url`, or part 1 (`index` 1, or 0 in a 0-based file) published. */
function firstPartUrl(r: ResultRow, anyStatus = false): string {
	if (r.url) return r.url;
	const parts = r.parts ?? [];
	const zeroBased = parts.some((x) => x.index === 0);
	const first = parts.find((x) => x.index === (zeroBased ? 0 : 1));
	return first && (anyStatus || PUBLISHED.test(first.status)) ? first.url : "";
}

/**
 * Why this Threads post must not be sent again under the same id, or "".
 * Once any part is up (일부 발행 · 발행 · 결과 불명), the server refuses the id (「이미 일부 게시됨」), and a fresh id
 * would post part 1 a second time. So the studio blocks; it never mints a new id on its own.
 */
export function threadsResendBlock(p: Pick<Post, "channel" | "stage" | "published" | "warning"> & Partial<Pick<Post, "sent" | "cancelled">>): string {
	if (p.channel.key !== "th") return "";
	if (isUnknownNote(p.warning))
		return "결과 불명인 글은 다시 보낼 수 없어요. 이미 올라갔을 수 있어서 다시 보내면 같은 글이 두 번 올라갈 수 있어요. Threads에서 확인한 뒤 올라갔으면 「발행했어요…」로 주소를 넣고, 안 올라갔으면 「새 글로 옮기기」로 새 글을 만들어 보내 주세요.";
	if (isPartialNote(p.warning))
		return "타래 일부가 이미 Threads에 올라가서 같은 글을 다시 보낼 수 없어요(받는 쪽이 거절해요). 남은 글을 올리려면 「새 글로 옮기기」로 새 글을 만들어 그 부분만 옮겨 보내 주세요.";
	if (p.published || p.stage === "발행") return "이미 발행된 글이라 다시 보낼 수 없어요. 다시 올리려면 새 글을 만들어 주세요.";
	if (isCancelPending(p))
		return "예약 시각이 지난 뒤 취소해서, 이미 올라가기 시작했을 수 있어요. 발행 결과가 올 때까지 같은 글은 다시 보낼 수 없어요. 기다리기 어렵다면 「새 글로 옮기기」로 새 글을 만들어 보내 주세요.";
	return "";
}

/** 「새 글로 옮기기」 is offered: a Threads post that can no longer be sent under its id (partial · 결과 불명 · late cancel). */
export function canMoveToNewPost(p: Pick<Post, "channel" | "stage" | "published" | "warning"> & Partial<Pick<Post, "sent" | "cancelled">>): boolean {
	if (p.channel.key !== "th") return false;
	return isPartialNote(p.warning) || isUnknownNote(p.warning) || isCancelPending(p);
}

export interface CarryOver {
	/** Parts for the new post, in order. */
	parts: ThreadPart[];
	/** `remaining`: only parts the result says did not go up. `all`: per-part state unknown, everything copied. */
	mode: "remaining" | "all";
	/** Original part numbers (1-based) that were carried. */
	from: number[];
	/** Korean explanation for the notice. */
	note: string;
	/** Frontmatter `alt` for the new part 1 (only when the original part 1 is part 1 again). */
	alt: string[];
}

export interface MovePlan {
	title: string;
	/** New post: `from` (the original's sources + a link back to the original), body parts, extra frontmatter. */
	seed: { from: string[]; parts: ThreadPart[]; fm: Record<string, FmValue> };
	carry: CarryOver;
}

/**
 * 「새 글로 옮기기」 → what the new post holds. The original is not touched; the new post links back to it in `from`.
 * `r` is this post's result file (null if none / unreadable). A result older than `sent` is ignored (another send's).
 * Null = nothing left to move (every part is up).
 */
export function movePlan(p: Pick<Post, "path" | "title" | "parts" | "alt" | "topic" | "from" | "sent" | "id">, r: ResultRow | null): MovePlan | null {
	const fresh = r && r.id === p.id && !(r.at && p.sent && r.at.slice(0, 16).replace("T", " ") < p.sent.slice(0, 16)) ? r : null;
	const carry = threadsCarryOver(p, fresh);
	if (!carry.parts.length) return null;
	const back = `[[${p.path.replace(/\.md$/, "")}|${p.title} (원본)]]`;
	const fm: Record<string, FmValue> = {};
	if (p.topic) fm.topic = p.topic;
	if (carry.alt.length) fm.alt = carry.alt;
	return { title: `${p.title} 이어서`, seed: { from: [...p.from.filter((x) => x !== back), back], parts: carry.parts, fm }, carry };
}

/**
 * Which 타래 parts go to the new post. Only when EVERY part's state is known from the result file
 * (발행 / 실패 · 취소 · skipped) are the posted ones left out. Anything unclear (no result, 결과 불명, a missing entry,
 * a part count that differs from the body) → copy everything and say so. Never guesses from counts alone.
 */
export function threadsCarryOver(p: Pick<Post, "parts" | "alt">, r: ResultRow | null): CarryOver {
	const all = (why: string): CarryOver => ({
		parts: p.parts.map((x) => ({ text: x.text, media: [...x.media] })),
		mode: "all",
		from: p.parts.map((_, i) => i + 1),
		note: `${why} 어느 글이 올라갔는지 알 수 없어서 타래 전체(${p.parts.length}개)를 복사했어요. 이미 올라간 글은 지우고 보내 주세요.`,
		alt: [...p.alt],
	});
	if (!r) return all("발행 결과 파일을 읽지 못했어요.");
	if (UNKNOWN.test(r.status.trim())) return all("결과 불명이에요.");
	const parts = r.parts ?? [];
	if (!parts.length) return all("결과에 글별 상태가 없어요.");
	if (r.total !== undefined && r.total !== p.parts.length) return all(`결과의 글 수(${r.total})와 지금 글 수(${p.parts.length})가 달라요.`);
	const left: number[] = [];
	for (let n = 1; n <= p.parts.length; n++) {
		const hit = parts.filter((x) => partNumber(parts, x) === n);
		if (hit.length !== 1) return all(`${n}번째 글의 결과가 없어요.`);
		const st = hit[0].status;
		if (PUBLISHED.test(st)) continue;
		if (FAILED.test(st) || PART_CANCELLED.test(st)) left.push(n);
		else return all(`${n}번째 글의 결과가 「${st || "없음"}」이에요.`);
	}
	if (parts.some((x) => partNumber(parts, x) < 1 || partNumber(parts, x) > p.parts.length)) return all("결과에 지금 글에 없는 번호가 있어요.");
	const out = left.map((n) => ({ text: p.parts[n - 1].text, media: [...p.parts[n - 1].media] }));
	return {
		parts: out,
		mode: "remaining",
		from: left,
		note: left.length ? `아직 안 올라간 ${left.join(", ")}번째 글(${left.length}개)만 옮겼어요.` : "",
		alt: left[0] === 1 ? [...p.alt] : [],
	};
}

/**
 * Missing result object.
 * Without `s3:ListBucket` on `studio/results/`, S3 answers **403 AccessDenied** (sometimes
 * `NoSuchKey`) instead of 404. Both mean "no result yet".
 */
export function isAbsentResult(status: number, body: string): boolean {
	if (status === 404) return true;
	if (status !== 403) return false;
	const code = /<Code>\s*([^<]+?)\s*<\/Code>/.exec(body)?.[1] ?? "";
	return code === "AccessDenied" || code === "NoSuchKey";
}

export type ResultRead = { kind: "missing" } | { kind: "ok"; row: ResultRow } | { kind: "error"; message: string };

/** Classify one results GetObject. 404 and 403 AccessDenied/NoSuchKey are "not yet". */
export function interpretResultGet(status: number, body: string): ResultRead {
	if (isAbsentResult(status, body)) return { kind: "missing" };
	if (status !== 200) {
		const code = s3Code(body);
		return { kind: "error", message: `S3 발행 결과 읽기 실패 (${status}${code ? ` ${code}` : ""})` };
	}
	const row = parseResultJson(body);
	if (!row) return { kind: "error", message: "발행 결과 JSON을 읽지 못했어요" };
	return { kind: "ok", row };
}

export const s3Code = (body: string) => /<Code>\s*([^<]+?)\s*<\/Code>/.exec(body)?.[1] ?? "";

/** Use `text` when it has a body; otherwise `requestUrl`'s parsed `json`. */
export function resultBody(res: { text?: string | null; json?: unknown }): string {
	const text = (res.text ?? "").replace(/^\uFEFF/, "");
	if (text.trim()) return text;
	let j: unknown;
	try {
		j = res.json;
	} catch {
		return "";
	}
	if (j == null || j === "") return "";
	if (typeof j === "string") return j.replace(/^\uFEFF/, "");
	try {
		return JSON.stringify(j);
	} catch {
		return "";
	}
}

/** Five minutes. Not started by an all-miss round. */
export const POLL_THROTTLE_MS = 5 * 60_000;
/** While a sent post is past its scheduled time and still has no result. */
export const FAST_POLL_MS = 90_000;

/** `bypass` is a forced read or the fast overdue timer. */
export function shouldThrottlePoll(lastPoll: number, now: number, bypass: boolean): boolean {
	if (bypass || lastPoll <= 0) return false;
	return now - lastPoll < POLL_THROTTLE_MS;
}

/**
 * Remember `lastPoll` only after a real result file, or when nothing was eligible.
 * An all-miss round (404 / 403 AccessDenied / NoSuchKey) must not start the throttle.
 */
export function shouldRememberPoll(eligible: number, found: number): boolean {
	if (eligible <= 0) return true;
	return found > 0;
}

export type PollHitKind = "applied" | "missing" | "error" | "unchanged";

export interface PollHit {
	id: string;
	kind: PollHitKind;
	/** `발행 반영`, `403 AccessDenied`, `500 …`, … */
	detail: string;
}

export function appliedLabel(patch: Record<string, FmValue | null>): string {
	if (patch.stage === "발행" && typeof patch.warning === "string" && isPartialNote(patch.warning)) return `일부 발행 반영 (${patch.warning})`;
	if (patch.stage === "발행") return "발행 반영";
	if (patch.stage === "다듬기") return "취소 반영";
	if (typeof patch.error === "string") return "실패 반영";
	if (patch.sent === null && !("stage" in patch)) return "취소 확인 (올라간 글 없음)";
	return "반영";
}

export function formatPollHit(h: PollHit): string {
	// 403/404 are "no result yet" (no ListBucket). On a manual read the notice still names the post.
	if (h.kind === "missing") return `${h.id}: 결과 파일 없음(또는 권한 없음)${h.detail ? ` (${h.detail})` : ""}`;
	if (h.kind === "error") return `${h.id}: 오류 ${h.detail}`;
	return `${h.id}: ${h.detail}`;
}

export function formatPollSummary(hits: PollHit[]): string {
	return hits.map(formatPollHit).join("\n");
}

export interface ResultReadPost {
	id: string;
	/** Channel key (`li` · `th` · `ig`) or the API name (`instagram`). */
	channel: string;
	stage: string;
	sent: string;
	published: string;
	/** Ignored. A time already past still qualifies. */
	scheduled?: string;
	/** A `결과 불명` warning keeps the post out of fast (90s) rounds. */
	warning?: string;
	/** Set with `sent` still there = cancelled late (`cancelPatch`): keep reading until a result settles it. */
	cancelled?: string;
}

/**
 * Who a result read fetches, and the S3 key. Manual (button, 글 증폭, command) and the
 * timer share this. A past `scheduled` time does not drop the post. Every channel is included.
 * `fast` (the 90s timer): `결과 불명` posts are skipped — they are re-read only by the normal
 * 5-minute-throttled rounds and manual reads (low frequency, in case the server later settles it).
 */
export function resultReadPlan(posts: ResultReadPost[], opts: { fast?: boolean } = {}): { id: string; channel: string; key: string }[] {
	const out: { id: string; channel: string; key: string }[] = [];
	for (const p of posts) {
		if (!p.sent || p.published || !p.id) continue;
		if (p.stage !== "예약" && !isCancelPending(p)) continue;
		if (opts.fast && p.warning && isUnknownNote(p.warning)) continue;
		const key = resultObjectKey(p.id, p.channel);
		if (!key) continue;
		out.push({ id: p.id, channel: p.channel, key });
	}
	return out;
}

export function pollFoundCount(hits: { kind: string }[]): number {
	return hits.filter((h) => h.kind === "applied" || h.kind === "unchanged").length;
}

/** `YYYY-MM-DD HH:mm` read as Asia/Seoul. */
export function scheduledInstant(scheduled: string): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(scheduled.trim());
	if (!m) return null;
	return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) - 9 * 3600_000;
}

/** Soonest minute-precision `at` the intake will accept. LinkedIn·Threads +70s, Instagram +130s, LinkedIn 「영상」 +610s, then round up to the next minute (KST). */
export function immediateAt(channel: ChannelKey, now: Date = new Date(), format = ""): string {
	const lead = channel === "ig" ? 130_000 : channel === "li" && format === "영상" ? 610_000 : 70_000;
	const kst = new Date(now.getTime() + lead + 9 * 3600_000);
	let ms = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate(), kst.getUTCHours(), kst.getUTCMinutes());
	if (kst.getUTCSeconds() > 0 || kst.getUTCMilliseconds() > 0) ms += 60_000;
	const out = new Date(ms);
	const p = (n: number) => String(n).padStart(2, "0");
	return `${out.getUTCFullYear()}-${p(out.getUTCMonth() + 1)}-${p(out.getUTCDate())} ${p(out.getUTCHours())}:${p(out.getUTCMinutes())}`;
}

export interface IntakeRead {
	ok: boolean;
	/** HTTP 200 whose body says the intake rejected the post. */
	failed: boolean;
	error: string;
	warning: string;
	schedule: string;
	at: string;
}

/** What an intake POST means. A 200 with `status: "failed"` is not a success. 400 text is kept as-is. */
export function interpretIntake(status: number, body: string): IntakeRead {
	let json: Record<string, unknown> | null = null;
	const raw = body.trim().replace(/^\uFEFF/, "");
	if (raw) {
		try {
			const parsed = JSON.parse(raw) as unknown;
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) json = parsed as Record<string, unknown>;
		} catch {
			json = null;
		}
	}
	const strField = (k: string) => (json && typeof json[k] === "string" ? (json[k] as string).trim() : "");
	const warning = strField("warning");
	const schedule = strField("schedule");
	const at = strField("at");
	const bodyStatus = strField("status").toLowerCase();
	const errField = json && json.error != null && json.error !== "" ? String(json.error).trim() : "";
	if (status === 200 && bodyStatus === "failed") return { ok: false, failed: true, error: errField || "이유 없음", warning, schedule, at };
	if (status >= 200 && status < 300) return { ok: true, failed: false, error: "", warning, schedule, at };
	const message = errField || raw.slice(0, 300) || `보내지 못했어요 (${status})`;
	return { ok: false, failed: false, error: message, warning, schedule, at };
}

export type PostStateKind = "before" | "scheduled" | "going" | "published" | "unknown" | "failed" | "cancelled";

export interface PostState {
	kind: PostStateKind;
	/** 예약 전 · 예약됨 · 발행 중 · 발행됨 · 결과 불명 · 실패 · 취소됨 */
	name: string;
	detail: string;
	cls: "wait" | "sent" | "going" | "pub" | "unknown" | "fail" | "cancel";
}

const shortWhen = (scheduled: string) => {
	const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(scheduled.trim());
	return m ? `${Number(m[2])}/${Number(m[3])} ${m[4]}:${m[5]}` : "";
};

/** Board / editor status. 발행 중 is computed (scheduled time has passed, no result yet) and is not stored. */
export function postState(p: { stage: string; sent: string; published: string; scheduled: string; url: string; error: string; cancelled: string; warning?: string }, now = Date.now()): PostState {
	if (p.published || p.stage === "발행") {
		if (p.warning && isPartialNote(p.warning)) return { kind: "published", name: "일부 발행", detail: p.warning, cls: "pub" };
		return { kind: "published", name: "발행됨", detail: p.url, cls: "pub" };
	}
	// Before 취소됨 / 실패: still unknown whether it went up, even after a later cancel.
	if (p.warning && isUnknownNote(p.warning)) return { kind: "unknown", name: "결과 불명", detail: p.warning, cls: "unknown" };
	if (p.cancelled && p.sent) return { kind: "cancelled", name: "취소 · 결과 확인 중", detail: CANCEL_PENDING_NOTE, cls: "going" };
	if (p.cancelled) return { kind: "cancelled", name: "취소됨", detail: "", cls: "cancel" };
	if (p.error) return { kind: "failed", name: "실패", detail: p.error.split("\n")[0] ?? "", cls: "fail" };
	const at = p.scheduled ? scheduledInstant(p.scheduled) : null;
	if (p.sent && at != null && at <= now) return { kind: "going", name: "발행 중", detail: "", cls: "going" };
	if (p.sent) return { kind: "scheduled", name: "예약됨", detail: shortWhen(p.scheduled), cls: "sent" };
	return { kind: "before", name: "예약 전", detail: "", cls: "wait" };
}

export interface FastPollPost {
	stage: string;
	sent: string;
	published: string;
	id: string;
	scheduled: string;
	error: string;
	warning?: string;
}

/**
 * Eligible, scheduled time has come, and no failure result has been written yet.
 * No deadline on purpose: a long 타래 writes its one result file only after the last part (minutes),
 * so "overdue with no file" stays 발행 중 and keeps the fast check; only a result file marks failure.
 * A `결과 불명` result stops the fast check (a person settles it on Threads; slow rounds still re-read it).
 */
export function needsFastPoll(p: FastPollPost, now = Date.now()): boolean {
	if (p.stage !== "예약" || !p.sent || p.published || !p.id || p.error) return false;
	if (p.warning && isUnknownNote(p.warning)) return false;
	const at = scheduledInstant(p.scheduled);
	return at != null && at <= now;
}

/** Interval while any post needs a fast re-check; null stops the timer. */
export function fastPollEvery(posts: FastPollPost[], now = Date.now()): number | null {
	return posts.some((p) => needsFastPoll(p, now)) ? FAST_POLL_MS : null;
}

/** A result → the post's frontmatter patch (null = nothing to change). */
export function resultPatch(p: Post, r: ResultRow | undefined): Record<string, FmValue | null> | null {
	if (!r || !p.sent) return null;
	if (r.at && p.sent && r.at.slice(0, 16).replace("T", " ") < p.sent.slice(0, 16)) return null; // an older send's result
	const status = r.status.trim();
	const note = threadsResultNote(r);
	// 결과 불명: neither 발행 nor 실패. Stays 예약 + sent (so the slow rounds can still settle it), no error,
	// the badge text in `warning` (stops the fast check, blocks a resend). A url in the result is kept.
	if (UNKNOWN.test(status)) {
		const warning = [THREADS_UNKNOWN_NOTE, r.error.trim(), note].filter(Boolean).join(" · ");
		const url = firstPartUrl(r, true);
		if (p.warning === warning && !p.error && (!url || p.url === url)) return null;
		return { warning, error: null, ...(url ? { url } : {}) };
	}
	// 타래: some posts are up → 발행 (part 1's url), with the 「n개 중 m개 게시」 note in `warning`.
	// `failed` / `취소` with posts up (`published_count > 0`, or published parts) count as partial too.
	const up = resultUpCount(r);
	const partlyUp = PARTIAL.test(status) || ((FAILED.test(status) || CANCELLED.test(status)) && (up ?? 0) > 0);
	if (PUBLISHED.test(status) || partlyUp) {
		const url = firstPartUrl(r);
		// Never let a partial (e.g. `취소` + `published_count: 2` without `total`) read as a clean 발행.
		const partial = partlyUp && !isPartialNote(note) ? [`${THREADS_PARTIAL_NOTE}${up ? `(${up}개)` : ""}`, note || (CANCELLED.test(status) ? "나머지는 취소됨" : r.error.trim())].filter(Boolean).join(" · ") : note;
		if (partial !== note) {
			if (p.published && p.url === url && p.warning === partial) return null;
			return { published: (r.at || "").slice(0, 10) || p.scheduled.slice(0, 10), url, stage: "발행", error: null, warning: partial };
		}
		if (!note) {
			const soft = (r.warning ?? "").trim();
			if (p.published && p.url === url && (!soft || p.warning === soft)) return null;
			return {
				published: (r.at || "").slice(0, 10) || p.scheduled.slice(0, 10),
				url,
				stage: "발행",
				error: null,
				...(soft ? { warning: soft } : {}),
			};
		}
		if (p.published && p.url === url && p.warning === note) return null;
		return { published: (r.at || "").slice(0, 10) || p.scheduled.slice(0, 10), url, stage: "발행", error: null, warning: note };
	}
	if (FAILED.test(status)) {
		const why = [r.error.trim(), note].filter(Boolean).join(" · ") || "이유 없음";
		// Late cancel, nothing went up: settled. Drop `sent` so the reads stop; the reason stays.
		if (isCancelPending(p)) return { sent: null, error: why };
		return p.error === why ? null : { error: why };
	}
	// Same frontmatter as `cancelSchedule`: back to 다듬기, clear sent and error.
	if (CANCELLED.test(status)) {
		// Late cancel, nothing went up: settled as a plain 취소. The stage the person chose is kept.
		if (isCancelPending(p)) return { sent: null, error: null, now: null };
		const stamp = (r.at || "").slice(0, 16).replace("T", " ");
		const cancelled = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(stamp) ? stamp : r.at.trim() || stamp;
		if (p.stage === "다듬기" && !p.sent && !p.error && p.cancelled === cancelled) return null;
		return { stage: "다듬기", sent: null, error: null, cancelled, now: null };
	}
	return null;
}

/** Header for an intake POST. LinkedIn, Threads, and Instagram send `x-studio-key` only when the setting is non-empty. */
export function webhookHeaders(channel: ChannelKey, studioKey: string): Record<string, string> {
	const key = studioKey.trim();
	if ((channel !== "li" && channel !== "th" && channel !== "ig") || !key) return {};
	return { "x-studio-key": key };
}

// ───────────────────────── 글감 (03 글감/글감 YYYY-MM.md) ─────────────────────────

export interface GlgamLine {
	/** 0-based line index in the file. */
	line: number;
	raw: string;
	mark: " " | ">" | "-";
	text: string;
	src: string;
	from: string[];
	added: string;
	why: string;
	/** `[>] … → [[post]], [[post]]` targets. */
	posts: string[];
	block: string;
	file: string;
}

const GL_RE = /^(\s*)-\s\[([ >\-x])\]\s+(.*)$/;

const field = (s: string, k: string) => new RegExp(`\\(${k}::\\s*([^)]*)\\)`).exec(s)?.[1].trim() ?? "";
const linksIn = (s: string) => [...s.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]);

export function parseGlgam(text: string, file: string): GlgamLine[] {
	const out: GlgamLine[] = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		const m = GL_RE.exec(raw);
		if (!m) return;
		let rest = m[3];
		const block = /\s\^([\w-]+)\s*$/.exec(rest)?.[1] ?? "";
		rest = rest.replace(/\s\^[\w-]+\s*$/, "");
		const fromRaw = field(rest, "from");
		let main = rest.replace(/\s*\([a-z]+::[^)]*\)/g, "").trim();
		let posts: string[] = [];
		const arrow = main.indexOf(" → ");
		if (arrow >= 0) {
			posts = linksIn(main.slice(arrow)).map((l) => l.split("|")[0]);
			main = main.slice(0, arrow).trim();
		}
		out.push({ line: i, raw, mark: m[2] === "x" ? ">" : (m[2] as " " | ">" | "-"), text: main, src: field(rest, "src"), from: linksIn(fromRaw).map((l) => l.split("|")[0]), added: field(rest, "added"), why: field(rest, "why"), posts, block, file });
	});
	return out;
}

export function glgamSkeleton(ym: string, today: string): string {
	return `---\ntype: studio-glgam\nmonth: ${ym}\nupdated: ${today}\n---\n# 글감 ${ym}\n\n## 글감\n`;
}

/** One line; a `(key:: …)`-looking part of the user's text is kept from reading as a field. */
const oneLine = (s: string) => s.replace(/\s+/g, " ").replace(/\(([a-z_]+)::/g, "($1 ::").trim();

export function formatGlgam(g: { text: string; src: string; from: string[]; added: string; block: string }): string {
	const from = g.from.length ? ` (from:: ${g.from.map((f) => `[[${f}]]`).join(", ")})` : "";
	return `- [ ] ${oneLine(g.text)} (src:: ${g.src})${from} (added:: ${g.added}) ^${g.block}`;
}

/** Append a 글감 line under `## 글감` (created when missing). */
export function appendGlgam(text: string, line: string): string {
	const lines = text.replace(/\s+$/, "").split("\n");
	let h = lines.findIndex((l) => /^##\s+글감\s*$/.test(l));
	if (h < 0) {
		lines.push("", "## 글감");
		h = lines.length - 1;
	}
	let end = h + 1;
	while (end < lines.length && !/^##\s/.test(lines[end])) end++;
	let at = end;
	while (at > h + 1 && !lines[at - 1].trim()) at--;
	lines.splice(at, 0, line);
	return lines.join("\n") + "\n";
}

/** `[ ]` → `[>] text → [[post|title]]` (posts added to an already moved line too). */
export function markWritten(raw: string, postLink: string): string {
	const m = GL_RE.exec(raw);
	if (!m) return raw;
	let rest = m[3];
	const tail = /((?:\s*\([a-z]+::[^)]*\))*)(\s\^[\w-]+)?\s*$/.exec(rest)!;
	let main = rest.slice(0, tail.index).trimEnd();
	main = main.includes(" → ") ? `${main}, ${postLink}` : `${main} → ${postLink}`;
	rest = main + tail[0];
	return `${m[1]}- [>] ${rest}`;
}

/** A post was deleted: drop its link; no post left → back to `[ ]` (the 글감 waits again). */
export function unmarkWritten(raw: string, postPath: string): string {
	const m = GL_RE.exec(raw);
	if (!m || !m[3].includes(" → ")) return raw;
	const rest = m[3];
	const tail = /((?:\s*\([a-z]+::[^)]*\))*)(\s\^[\w-]+)?\s*$/.exec(rest)!;
	const main = rest.slice(0, tail.index).trimEnd();
	const i = main.indexOf(" → ");
	const text = main.slice(0, i);
	const want = postPath.replace(/\.md$/, "");
	const keep = [...main.slice(i).matchAll(/\[\[[^\]]+\]\]/g)].map((x) => x[0]).filter((l) => l.slice(2, -2).split("|")[0] !== want);
	return keep.length ? `${m[1]}- [>] ${text} → ${keep.join(", ")}${tail[0]}` : `${m[1]}- [ ] ${text}${tail[0]}`;
}

/** Default 예약: today at the next full hour (from 23:00 on, tomorrow 08:00). */
export function defaultSchedule(now: Date): string {
	const k = new Date(now.getTime() + 9 * 3600_000); // Asia/Seoul wall clock
	let day = k.toISOString().slice(0, 10);
	let h = k.getUTCHours() + 1;
	if (h >= 23) {
		day = new Date(k.getTime() + 86400_000).toISOString().slice(0, 10);
		h = 8;
	}
	return `${day} ${String(h).padStart(2, "0")}:00`;
}

/** Local wall clock as `YYYY-MM-DD HH:mm` (seconds dropped). */
function formatLocalMinute(d: Date): string {
	const p = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Round up to the next local minute. An exact minute (0s, 0ms) stays. */
export function ceilLocalMinute(at: Date): Date {
	const out = new Date(at.getTime());
	if (out.getSeconds() === 0 && out.getMilliseconds() === 0) return out;
	out.setSeconds(0, 0);
	out.setMinutes(out.getMinutes() + 1);
	return out;
}

/**
 * Empty 예약 field: this device's current local time, rounded up to the next minute.
 * Shown until the user edits or sends; it does not replace a time already stored.
 * The intake still reads the saved string as KST, and the lead pre-check is unchanged.
 */
export function prefillSchedule(now: Date = new Date()): string {
	return formatLocalMinute(ceilLocalMinute(now));
}

/** Minimum lead the schedule pre-check uses. Instagram 120s; LinkedIn 「영상」 10분; else LinkedIn/Threads 60s. */
export function channelMinLeadMs(channel: ChannelKey, format = ""): number {
	if (channel === "ig") return 120_000;
	if (channel === "li" && format === "영상") return 600_000;
	return 60_000;
}

export type SchedulePreset = "plus5" | "am7" | "noon" | "pm1730";

export const SCHEDULE_PRESETS: { id: SchedulePreset; label: string }[] = [
	{ id: "plus5", label: "5분 뒤" },
	{ id: "am7", label: "오전 7시" },
	{ id: "noon", label: "점심 12시" },
	{ id: "pm1730", label: "퇴근 5시 반" },
];

const PRESET_CLOCK: Record<Exclude<SchedulePreset, "plus5">, [number, number]> = {
	am7: [7, 0],
	noon: [12, 0],
	pm1730: [17, 30],
};

/**
 * Preset 예약 instant on the local clock.
 * 「5분 뒤」 is now + 5 minutes, then rounded up to the next minute.
 * Fixed clocks use the next occurrence: today when that time is still at least
 * the channel lead ahead, otherwise tomorrow.
 */
export function schedulePresetAt(preset: SchedulePreset, channel: ChannelKey, now: Date = new Date(), format = ""): string {
	if (preset === "plus5") return formatLocalMinute(ceilLocalMinute(new Date(now.getTime() + 5 * 60_000)));
	const [hour, minute] = PRESET_CLOCK[preset];
	const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0);
	if (target.getTime() < now.getTime() + channelMinLeadMs(channel, format)) target.setDate(target.getDate() + 1);
	return formatLocalMinute(target);
}

export function markDropped(raw: string, why: string): string {
	const m = GL_RE.exec(raw);
	if (!m) return raw;
	const rest = m[3].replace(/\s*\(why::[^)]*\)/, "");
	const tail = /((?:\s*\([a-z]+::[^)]*\))*)(\s\^[\w-]+)?\s*$/.exec(rest)!;
	return `${m[1]}- [-] ${rest.slice(0, tail.index).trimEnd()} (why:: ${oneLine(why) || "안 씀"})${tail[0]}`;
}

export function newBlockId(prefix = "g"): string {
	return prefix + Math.random().toString(36).slice(2, 8);
}

// ───────────────────────── 글감 소스 (99 작업실/글감 소스.md) ─────────────────────────

export type SourceUnit = "줄" | "항목" | "섹션" | "파일" | "루미";

export interface Source {
	key: string;
	name: string;
	/** Vault folder; one `*` segment matches any folder name. */
	path: string;
	unit: SourceUnit;
	/** 줄: which `## ` headings (empty = every list line); 섹션: the heading mark (`###`). */
	where: string[];
	on: boolean;
}

/** AI 뉴스 briefings (a 자료 folder; searched only when the user names it). */
export const NEWS_PATH = "07 Shelf/LLM Wiki/raw/articles/ai-news";
export const SESSIONS_PATH = "10 Archive Box/Sessions";
/** 자료 소스: material an AI gathered (quote the item as written). Every other source is the user's own words. */
export const REFERENCE_SOURCE_KEYS = ["news", "wiki"];
export const isReferenceSource = (s: Pick<Source, "key">): boolean => REFERENCE_SOURCE_KEYS.includes(s.key);

export const DEFAULT_SOURCES: Source[] = [
	{ key: "daily", name: "Daily Pad", path: "04 Daily Pad", unit: "줄", where: ["## 메모", "## 로그"], on: true },
	{ key: "fw", name: "Flywheel 기록", path: "12 Flywheel/*/01 기록", unit: "줄", where: [], on: true },
	{ key: "news", name: "AI 뉴스", path: NEWS_PATH, unit: "항목", where: ["## 오늘의 셋", "## 새 기술·제품", "## 사용 방식의 변화", "## 사람들이 쓰는 모습", "## 한국"], on: true },
	{ key: "wiki", name: "LLM Wiki", path: "07 Shelf/LLM Wiki/wiki/concepts", unit: "파일", where: [], on: true },
	{ key: "diary", name: "Diary", path: "09 Diary", unit: "파일", where: [], on: true },
	{ key: "session", name: "AI 대화", path: "10 Archive Box/Sessions", unit: "루미", where: [], on: true },
];

/** Where things live, so 루미 can find a target the user names (it is a map, not a list to read). */
export const SEARCH_MAP = [
	"Daily Pad(04 Daily Pad/)",
	"Flywheel 기록(12 Flywheel/*/01 기록/)",
	"Diary(09 Diary/)",
	`AI 대화(${SESSIONS_PATH}/)`,
	`AI 뉴스(${NEWS_PATH}/)`,
	"LLM Wiki(07 Shelf/LLM Wiki/wiki/)",
];

/**
 * The request 「✦ 루미에게 찾기」 sends (Flywheel AGENTS 「2-1」 6, v5): only the targets the user names.
 * Nothing is searched by default — no "always AI 대화 · AI 뉴스" any more. The user's own words are
 * quoted as said, 자료 (AI 뉴스 · LLM Wiki) as written with [자료].
 */
export function lumiSearchPrompt(query: string): string {
	return [
		`[콘텐츠 스튜디오 · 찾기] ${query}`,
		"",
		"사용자가 위 말에서 이름을 댄 대상(폴더·기록·자료·기간)에서만 찾아 줘. 말하지 않은 곳은 뒤지지 마. 대상을 말하지 않았으면 찾지 말고 어디서 찾을지 한 번만 물어 줘.",
		`- 위치 참고(대상을 찾을 때만): ${SEARCH_MAP.join(", ")}.`,
		"- 사용자의 기록(Daily Pad·Flywheel 기록·Diary·AI 대화)에서는 사용자(나)가 직접 한 말만 원문 그대로 짧게(한두 문장) 인용해. AI가 한 말이나 요약은 넣지 마.",
		"- 자료(AI 뉴스·LLM Wiki)에서는 그 항목의 문장을 원문 그대로 짧게 인용하고 why 앞에 [자료]를 붙여. 요약하거나 고쳐 쓰지 마.",
		"- 최대 8개. 각 후보에 그 파일의 볼트 경로, 인용, 왜 골랐는지 한 줄, 날짜(YYYY-MM-DD).",
		"- 찾은 뒤 studio_candidates 도구 한 번으로 보내. 파일은 쓰지 마.",
	].join("\n");
}

const UNITS: SourceUnit[] = ["줄", "항목", "섹션", "파일", "루미"];

export function parseSources(text: string | null): Source[] {
	if (text === null) return DEFAULT_SOURCES.map((s) => ({ ...s }));
	const out: Source[] = [];
	for (const raw of text.split(/\r?\n/)) {
		if (!/^\|/.test(raw.trim())) continue;
		const cells = raw.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim().replace(/^`|`$/g, ""));
		if (cells.length < 6 || cells[0] === "key" || /^-+$/.test(cells[0].replace(/:/g, ""))) continue;
		const [key, name, path, unit, where, state] = cells;
		if (!key || !UNITS.includes(unit as SourceUnit)) continue;
		out.push({ key, name: name || key, path: path.replace(/\/+$/, ""), unit: unit as SourceUnit, where: where ? where.split(",").map((w) => w.trim()).filter(Boolean) : [], on: state !== "끔" });
	}
	return out;
}

export function formatSources(sources: Source[], today: string, log: string[] = []): string {
	const rows = sources.map((s) => `| ${s.key} | ${s.name} | ${s.path}/ | ${s.unit} | ${s.where.join(", ")} | ${s.on ? "사용" : "끔"} |`);
	return [
		"---",
		"type: studio-sources",
		`updated: ${today}`,
		"---",
		"# 글감 소스",
		"",
		"콘텐츠 스튜디오 「글감」 화면이 훑는 곳. 한 행이 소스 하나다. 단위: 줄(목록 한 줄) · 섹션(제목 아래 덩어리) · 파일(파일 하나) · 루미(자동으로 훑지 않고 루미에게 물을 때만).",
		"",
		"| key | 이름 | 경로 | 단위 | 고를 곳 | 상태 |",
		"|---|---|---|---|---|---|",
		...rows,
		"",
		"## 변경 기록",
		...log,
		"",
	].join("\n");
}

/** Keep the change log of an existing registry, add one line, rewrite the table. */
export function rewriteSources(old: string | null, sources: Source[], today: string, change: string): string {
	const prev = old ? (/## 변경 기록\n([\s\S]*)$/.exec(old)?.[1] ?? "").split("\n").filter((l) => l.startsWith("- ")) : [];
	return formatSources(sources, today, [`- ${today}: ${change}`, ...prev]);
}

/** Does `path` (a vault file) sit under the source folder (with `*` segments)? */
export function underSource(path: string, src: string): boolean {
	const segs = src.split("/").filter(Boolean);
	const p = path.split("/");
	if (p.length <= segs.length) return false;
	return segs.every((s, i) => s === "*" || s === p[i]);
}

// ───────────────────────── 후보 (candidates) ─────────────────────────

export interface Candidate {
	/** Stable id for 「안 씀」: `path#line` or `path#heading`. */
	key: string;
	source: string;
	path: string;
	date: string;
	/** Where it sits: `메모`, `로그`, a heading, … */
	where: string;
	text: string;
	/** 0-based line of the item (줄) or heading (섹션); -1 for a whole file. */
	line: number;
	heading: string;
	/** Line already carries a block id. */
	block: string;
	/** Filled for 루미 results. */
	why?: string;
}

const ISO_IN = /(\d{4}-\d{2}-\d{2})/;
const LIST_RE = /^\s*[-*+]\s+(?:\[[ x>\-]\]\s+)?(.*)$/;
/** A top-level item: bulleted or numbered, no indent. */
const ITEM_RE = /^(?:[-*+]|\d+\.)\s+(.*)$/;
const DATE_H = /^#{2,4}\s+(\d{4}-\d{2}-\d{2})\b/;

export function fileDate(path: string, mtime: number): string {
	const base = path.slice(path.lastIndexOf("/") + 1);
	const m = ISO_IN.exec(base);
	if (m) return m[1];
	const d = new Date(mtime + 9 * 3600_000);
	return d.toISOString().slice(0, 10);
}

/** Text of a list line without fields, block id, links syntax. */
export function cleanLine(s: string): string {
	return s
		.replace(/\s\^[\w-]+\s*$/, "")
		.replace(/\s*\([a-z_]+::[^)]*\)/g, "")
		.replace(/!?\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_m, a: string, b: string) => b || a.split("/").pop()!)
		.replace(/\s+/g, " ")
		.trim();
}

export function candidatesOf(src: Source, path: string, text: string, mtime: number, since: string): Candidate[] {
	const fdate = fileDate(path, mtime);
	const lines = text.split(/\r?\n/);
	const out: Candidate[] = [];
	let fmEnd = -1;
	if (lines[0]?.trim() === "---") fmEnd = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
	if (src.unit === "줄") {
		const wanted = src.where.map((w) => w.replace(/^#+\s*/, ""));
		let sec = "";
		let date = fdate;
		lines.forEach((l, i) => {
			if (i <= fmEnd) return;
			const h = /^(#{1,6})\s+(.+?)\s*$/.exec(l);
			if (h) {
				const dh = DATE_H.exec(l);
				if (dh) date = dh[1];
				if (h[1].length === 2) sec = h[2];
				return;
			}
			if (wanted.length && !wanted.includes(sec)) return;
			const m = LIST_RE.exec(l);
			if (!m || /^!\[\[/.test(m[1].trim())) return;
			const t = cleanLine(m[1]);
			if (t.length < 6 || date < since) return;
			out.push({ key: `${path}#L${hash(l)}`, source: src.key, path, date, where: sec, text: t, line: i, heading: "", block: /\s\^([\w-]+)\s*$/.exec(l)?.[1] ?? "" });
		});
	} else if (src.unit === "항목") {
		// one top-level item (`- …` or `1. …`) = one candidate; nested lines are its detail
		if (fdate < since) return out;
		const wanted = src.where.map((w) => w.replace(/^#+\s*/, ""));
		let sec = "";
		let cur: Candidate | null = null;
		lines.forEach((l, i) => {
			if (i <= fmEnd) return;
			const h = /^(#{1,6})\s+(.+?)\s*$/.exec(l);
			if (h) {
				cur = null;
				if (h[1].length === 2) sec = h[2];
				return;
			}
			if (wanted.length && !wanted.includes(sec)) return;
			const m = ITEM_RE.exec(l);
			if (m) {
				const raw = cleanLine(m[1]);
				const b = /^\*\*(.+?)\*\*\s*(?:[—–:-]\s*)?(.*)$/.exec(raw);
				const t = (b ? b[1] : raw).trim();
				cur = null;
				if (t.length < 6) return;
				cur = { key: `${path}#L${hash(l)}`, source: src.key, path, date: fdate, where: sec, text: t, line: i, heading: "", block: /\s\^([\w-]+)\s*$/.exec(l)?.[1] ?? "", why: (b ? b[2] : "").replace(/\*\*/g, "").slice(0, 160) };
				out.push(cur);
			} else if (cur && !cur.why && l.trim()) {
				cur.why = cleanLine(l.replace(/^[\s\-*+>]+/, "")).replace(/\*\*/g, "").slice(0, 160);
			}
		});
	} else if (src.unit === "섹션") {
		if (fdate < since) return out;
		const level = (src.where[0] ?? "###").replace(/[^#]/g, "").length || 3;
		const re = new RegExp(`^#{${level}}\\s+(.+?)\\s*$`);
		let cur: { i: number; h: string; body: string[] } | null = null;
		const flush = () => {
			if (!cur) return;
			const body = cur.body.join(" ").replace(/\s+/g, " ").trim();
			out.push({ key: `${path}#${cur.h}`, source: src.key, path, date: fdate, where: "", text: cur.h, line: cur.i, heading: cur.h, block: "", why: body.slice(0, 160) });
			cur = null;
		};
		lines.forEach((l, i) => {
			if (i <= fmEnd) return;
			const m = re.exec(l);
			if (m) {
				flush();
				cur = { i, h: m[1], body: [] };
			} else if (/^#{1,6}\s/.test(l) && (/^(#+)/.exec(l)![1].length <= level)) flush();
			else if (cur && l.trim()) cur.body.push(cleanLine(l.replace(/^[-*>\s]+/, "")));
		});
		flush();
	} else if (src.unit === "파일") {
		if (fdate < since) return out;
		const fm = readFm(text);
		const title = str(fm.title) || path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");
		const body = lines
			.slice(fmEnd + 1)
			.filter((l) => l.trim() && !/^#/.test(l))
			.map((l) => cleanLine(l.replace(/^[-*>\s]+/, "")))
			.join(" ")
			.slice(0, 200);
		out.push({ key: path, source: src.key, path, date: fdate, where: "", text: title, line: -1, heading: "", block: "", why: body });
	}
	return out;
}

/** djb2 of the raw line — stable while the line is unchanged. */
export function hash(s: string): string {
	let h = 5381;
	for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
	return (h >>> 0).toString(36);
}

/** The link a 글감 keeps to its candidate (`path` without `.md`). */
export function candidateLink(c: Candidate, block: string): string {
	const p = c.path.replace(/\.md$/, "");
	if (c.line >= 0 && !c.heading) return `${p}#^${block}`;
	if (c.heading) return `${p}#${c.heading.replace(/[#^[\]|]/g, " ").trim()}`;
	return p;
}

/** Add `^block` to a source line (once). */
export function withBlock(line: string, block: string): string {
	if (/\s\^[\w-]+\s*$/.test(line)) return line;
	return `${line.replace(/\s+$/, "")} ^${block}`;
}

/** Words the channel strategy keeps out (가족 · 사생활 · 회사 내부 일) — only a soft flag. */
export const PRIVATE_HINT = /(아내|남편|와이프|엄마|아빠|어머니|아버지|부모|동생|형이|누나|언니|아들|딸|아이가|아이랑|가족|다툼|싸웠|싸움|부부|회사 내부|사내|연봉|인사평가|병원|진료)/;
