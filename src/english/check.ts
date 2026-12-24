/**
 * 내가 쓴 영어 문장 고치기 (「아침 시작」 영어: 오늘의 패턴 · 오늘의 한 문장): the prompt and the
 * reading of the answer. The call itself is in `./ai.ts`. Pure module.
 */

export interface Checked {
	mine: string;
	/** Natural as it is. */
	ok: boolean;
	/** The sentence as a native speaker would say it (the same as `mine` when ok). */
	fixed: string;
	ko: string;
	note: string;
}

export const CHECK_SYSTEM = `너는 한국어 화자의 영어 말하기 코치다. 사용자가 직접 쓴 영어 문장을 본다.
- 문법이 맞고 원어민이 실제로 그렇게 말하면 그대로 둔다(ok: true). 괜히 바꾸지 않는다.
- 틀렸거나 어색하면 뜻을 바꾸지 않고 자연스러운 구어체 한 문장으로 고친다(ok: false).
- note는 한국어 한두 문장: 무엇이 왜 어색했는지, 또는 잘 쓴 점.
- 답은 JSON 하나만. 설명 문장, 코드 블록 밖의 글을 쓰지 않는다.`;

/** `use`: what the sentences are meant to practise (a pattern, a phrasal verb). `about`: what the sentence is about, in Korean. */
export function checkPrompt(sentences: string[], use: string[], about = ""): string {
	return `${use.length ? `연습하는 표현: ${use.join(" / ")}\n` : ""}${about ? `말하려는 것(한국어): ${about.trim()}\n` : ""}사용자가 쓴 문장:
${sentences.map((s, i) => `${i + 1}. ${s.replace(/\s+/g, " ").trim()}`).join("\n")}

아래 JSON 형식으로만 답한다. items는 문장 순서대로 ${sentences.length}개.
{"items": [{"ok": true, "fixed": "자연스러운 영어 한 문장", "ko": "그 문장의 한국어 뜻", "note": "한국어 한두 문장"}]}`;
}

export function parseCheck(raw: unknown, sentences: string[]): Checked[] {
	const items = (raw as { items?: unknown } | null)?.items;
	if (!Array.isArray(items) || items.length < sentences.length) throw new Error("AI 답에서 고친 문장을 읽지 못했어요. 다시 해 주세요.");
	return sentences.map((mine, i) => {
		const r = (items[i] ?? {}) as Record<string, unknown>;
		const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
		const fixed = str(r.fixed) || mine.trim();
		return { mine: mine.trim(), ok: r.ok === true || fixed === mine.trim(), fixed, ko: str(r.ko), note: str(r.note) };
	});
}
