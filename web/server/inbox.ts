/**
 * 「받은 표현」: what was sent as "영어로 뭐라고 하지?" (a shortcut of the iPhone, or the box on the
 * phone). One line each under 「받은 것」; the night's tidying makes cards of them and moves the lines
 * to 「정리한 것」.
 *
 * Pure module.
 */

import { setFrontmatterScalar } from "../../src/writer.ts";

export const INBOX_FILE = "99 작업실/받은 표현.md";
export const GOT_HEAD = "## 받은 것";
export const DONE_HEAD = "## 정리한 것";
/** The longest one taken. */
export const MOST_SAID = 500;

export interface Said {
	text: string;
	/** `YYYY-MM-DD HH:mm`; "" when the line was written without it. */
	at: string;
}

/**
 * As written, made to fit one line: breaks and runs of blanks become one blank, and `::` becomes `:`
 * so that nothing in the words reads as a field of the line.
 */
export const oneLine = (raw: string): string => raw.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/:{2,}/g, ":").trim();

const isGot = (l: string) => /^##\s+받은 것\s*$/.test(l);
/** The lines of 「받은 것」: from the heading to the next one of its kind or above. */
function section(lines: readonly string[]): { head: number; end: number } {
	const head = lines.findIndex(isGot);
	if (head < 0) return { head, end: -1 };
	let end = head + 1;
	while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end++;
	return { head, end };
}

export function saidList(text: string | null): Said[] {
	const lines = (text ?? "").split(/\r?\n/);
	const { head, end } = section(lines);
	if (head < 0) return [];
	return lines.slice(head + 1, end).flatMap((l) => {
		if (!/^[-*+]\s+\S/.test(l)) return [];
		const body = l.replace(/^[-*+]\s+/, "").trimEnd();
		const m = /^(.*?)\s*\(at::\s*([^()]*?)\s*\)$/.exec(body);
		return [m ? { text: m[1], at: m[2] } : { text: body, at: "" }];
	});
}

export function inboxSkeleton(today: string): string {
	return [
		"---",
		"type: english-inbox",
		`updated: ${today}`,
		"---",
		"# 받은 표현",
		"",
		'아이폰 단축어나 폰 화면에서 보낸 "영어로 뭐라고 하지?"가 여기 쌓인다. 맥 미니의 새벽 정리가 카드로 만들어 `내 말.md`에 넣고, 정리한 줄은 아래 「정리한 것」으로 옮긴다.',
		"",
		GOT_HEAD,
		"",
		DONE_HEAD,
		"",
	].join("\n");
}

/** The file with `said` (already one line) at the end of 「받은 것」; `already` when it waits there. */
export function withSaid(before: string | null, said: string, today: string, time: string): { text: string; already: boolean; count: number } {
	const had = saidList(before);
	if (had.some((x) => x.text === said)) return { text: before!, already: true, count: had.length };
	const whole = before?.trim() ? before : inboxSkeleton(today);
	const eol = whole.includes("\r\n") ? "\r\n" : "\n";
	const lines = whole.split(/\r?\n/);
	const line = `- ${said} (at:: ${today} ${time})`;
	let { head, end } = section(lines);
	if (head < 0) {
		// the heading was taken out: put back, above what was tidied
		const done = lines.findIndex((l) => l.startsWith(DONE_HEAD));
		const at = done < 0 ? lines.length : done;
		lines.splice(at, 0, ...(at && lines[at - 1].trim() ? [""] : []), GOT_HEAD);
		({ head, end } = section(lines));
	}
	let at = end;
	while (at > head + 1 && !lines[at - 1].trim()) at--;
	const add = at === head + 1 ? ["", line] : [line];
	lines.splice(at, 0, ...add);
	if (at + add.length >= lines.length || lines[at + add.length].trim()) lines.splice(at + add.length, 0, "");
	const text = setFrontmatterScalar(lines.join(eol), "updated", today);
	return { text, already: false, count: had.length + 1 };
}
