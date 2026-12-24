/**
 * 「물어보기」 kept in the vault: the note of a day's questions, and the raw file one answer becomes
 * when 「위키에 넣기」 is pressed.
 *
 * The note of a day is written anew from that day's list every time, between two marks; what the
 * user wrote outside the marks stays. An answer that was stopped or failed is not in it. No address
 * that carries a key (a signed link) is ever written.
 *
 * Pure module (no Obsidian imports).
 */

import { type AnswerBlock, answerBlocks, type Ask, httpUrl, keyParts, type WebSource } from "./ask.ts";

export const ASK_DIR = "매일경제 A1/질문";
export const KIND_NAME: Record<string, string> = { maeil: "매일경제", ainews: "AI 뉴스" };
/** `07 Shelf/매일경제 A1/질문/2026-12-24 매일경제 질문.md` */
export const askNotePath = (shelf: string, kind: string, date: string) => `${shelf}/${ASK_DIR}/${date} ${KIND_NAME[kind] ?? kind} 질문.md`;

export const MARK_START = "%% MyLogs 물어보기: 여기부터 플러그인이 다시 씁니다 %%";
export const MARK_END = "%% MyLogs 물어보기: 여기까지 %%";

const FROM: Record<AnswerBlock["from"], string> = { note: "기사에 있는 내용", own: "AI의 배경지식 (확인하지 않음)", web: "웹에서 찾은 내용", "": "답" };
/** One line, and nothing that starts a heading, a list or a comment of its own. */
const line = (s: string) => s.replace(/\s+/g, " ").replace(/%%/g, "% %").trim();
/** An address that may be written down: http(s), and not one that carries a signature or a key. */
export const noteUrl = (url: unknown): string => {
	const u = httpUrl(url);
	return u && !/[?&](X-Amz-[A-Za-z-]+|Signature|AWSAccessKeyId|token|access_token|key|sig)=/i.test(u) ? u : "";
};
const mdLink = (title: string, url: string) => `[${line(title.replace(/[[\]]/g, " ")) || url}](${url.replace(/\)/g, "%29").replace(/\(/g, "%28")})`;

/** The answer as Markdown, each kind of source under its own name. */
export function answerLines(a: string, web: WebSource[] = []): string[] {
	const out: string[] = [];
	let from: AnswerBlock["from"] | null = null;
	let list = false;
	for (const b of answerBlocks(a)) {
		if (b.from !== from) {
			from = b.from;
			out.push("", `**${FROM[from]}**`, "");
			list = false;
		} else if (!(list && b.kind === "li")) out.push("");
		out.push(b.kind === "li" ? `- ${line(b.text)}` : line(b.text));
		list = b.kind === "li";
	}
	const links = web.filter((w) => noteUrl(w.url));
	if (links.length) out.push("", "**출처**", "", ...links.map((w) => `- [${w.n}] ${mdLink(w.title, w.url)}`));
	return out;
}

const wikiLink = (path: string, name?: string) => `[[${path.replace(/\.md$/, "")}${name ? `|${name}` : ""}]]`;

/** The plugin's part: the questions that have a whole answer, article by article in the order first asked. */
export function askSection(o: { asks: Ask[]; newsNote: (date: string) => string }): string {
	const kept = o.asks.filter((x) => !x.cut && x.a.trim());
	const keys = [...new Set(kept.map((x) => x.key))];
	const out: string[] = [];
	for (const key of keys) {
		const mine = kept.filter((x) => x.key === key);
		const title = line(keyParts(key).title) || "기사";
		const link = noteUrl(mine.find((x) => x.link)?.link);
		out.push(`## ${title.replace(/^#+\s*/, "")}`, "", `- 신문 노트: ${wikiLink(o.newsNote(keyParts(key).date))}`, ...(link ? [`- 원문: ${link}`] : []), "");
		for (const x of mine) {
			out.push(`### ${x.at ? `${x.at} · ` : ""}${line(x.q).slice(0, 80)}`, "", ...x.q.split(/\r?\n/).map((l) => `> ${line(l)}`), ...answerLines(x.a, x.web));
			if (x.noWeb) out.push("", "웹은 찾지 못해 기사와 AI의 배경지식으로만 답했다.");
			if (x.wiki) out.push("", `위키에 넣음: ${wikiLink(x.wiki)}`);
			out.push("");
		}
	}
	return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * The note of the day with the plugin's part put in. `before` = what is there now (null: no file).
 * Returns null when there is nothing to write: no whole answer and no note yet.
 */
export function askNote(before: string | null, o: { date: string; kind: string; asks: Ask[]; newsNote: (date: string) => string }): string | null {
	const part = askSection(o);
	const block = `${MARK_START}\n\n${part || "아직 끝까지 받은 답이 없다."}\n\n${MARK_END}`;
	if (before === null) {
		if (!part) return null;
		const name = KIND_NAME[o.kind] ?? o.kind;
		return [
			"---",
			"type: news-questions",
			`date: ${o.date}`,
			`source: ${name}`,
			`news_note: "${wikiLink(o.newsNote(o.date))}"`,
			"written_by: MyLogs 플러그인 (아침 시작 › 물어보기)",
			"---",
			"",
			`# ${o.date} ${name} 질문`,
			"",
			"아침에 뉴스를 읽다가 「물어보기」로 묻고 받은 답이다. 두 표시 사이는 플러그인이 다시 쓰니, 메모는 표시 밖에 적는다.",
			"「AI의 배경지식」은 AI가 기억으로 답한 것이라 확인되지 않았다.",
			"",
			block,
			"",
		].join("\n");
	}
	const a = before.indexOf(MARK_START);
	const b = a < 0 ? -1 : before.indexOf(MARK_END, a);
	if (a >= 0 && b >= 0) return before.slice(0, a) + block + before.slice(b + MARK_END.length);
	return `${before.replace(/\s+$/, "")}\n\n${block}\n`;
}

// ───────── 위키에 넣기 ─────────

/** A name a file can have, from a question. */
export function rawName(date: string, q: string): string {
	const t = q.replace(/[\\/:*?"<>|#^[\]%]/g, " ").replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "").slice(0, 40).trim();
	return `${date}_${t || "아침 뉴스 질문"}`;
}
/** `07 Shelf/LLM Wiki/raw/sessions/2026-12-24_질문.md`: what comes from a talk goes to `raw/sessions/`. */
export const rawPath = (shelf: string, wiki: string, name: string) => `${shelf}/${wiki}/raw/sessions/${name}.md`;

/** The raw file of one answer. It says which part came from where; a wiki's ingest makes the article. */
export function rawFile(o: { date: string; now: string; wiki: string; ask: Ask; newsNote: string; askNote: string }): string {
	const x = o.ask;
	const { kind, title } = keyParts(x.key);
	const name = KIND_NAME[kind] ?? kind;
	const link = noteUrl(x.link);
	const blocks = answerBlocks(x.a);
	const part = (from: AnswerBlock["from"]) => blocks.filter((b) => b.from === from).map((b) => (b.kind === "li" ? `- ${line(b.text)}` : line(b.text)));
	const web = (x.web ?? []).filter((w) => noteUrl(w.url));
	const section = (head: string, lines: string[], empty: string) => ["", `## ${head}`, "", ...(lines.length ? lines.flatMap((l, i) => (i && !l.startsWith("- ") ? ["", l] : [l])) : [empty])];
	return [
		"---",
		"type: raw-session-excerpt",
		`date: ${o.date}`,
		`captured_at: ${o.now}`,
		"status: raw",
		`후보 위키: ${o.wiki}`,
		"source: MyLogs 아침 시작 › 물어보기",
		"---",
		`# ${line(x.q).slice(0, 80)}`,
		"",
		`${o.date} 아침에 ${name} 기사 「${line(title)}」를 읽다가 물어본 것과 받은 답이다. 위키 ingest 결과는 아니다.`,
		"",
		"왜 남기는가: 읽는 사람이 답을 보고 「위키에 넣기」를 눌렀다. 지식으로 남길 만하다고 본 것이다.",
		"",
		"출처:",
		`- 신문 노트: ${wikiLink(o.newsNote)}`,
		...(link ? [`- 기사 원문: ${link}`] : []),
		`- 문답 노트: ${wikiLink(o.askNote)}`,
		...web.map((w) => `- 웹 [${w.n}]: ${mdLink(w.title, w.url)}`),
		"",
		"주의: 아래 세 갈래는 믿을 만한 정도가 다르다. 「AI의 배경지식」은 AI가 기억으로 쓴 것이고 확인되지 않았다. ingest할 때 반드시 검증한다.",
		"",
		"## 질문",
		"",
		...x.q.split(/\r?\n/).map((l) => `> ${line(l)}`),
		...section(`기사에 있는 내용 (${name} ${o.date})`, part("note"), "없음."),
		...section("웹에서 찾은 내용 (번호는 위 출처의 웹 번호)", part("web"), x.noWeb ? "없음. 웹을 찾지 못했다." : "없음. 웹은 찾지 않았다."),
		...section("AI의 배경지식 (확인하지 않음)", [...part("own"), ...part("")], "없음."),
		"",
	].join("\n");
}
