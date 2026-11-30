import type { ParsedItem } from "../parser.ts";
import { splitTitle } from "../title.ts";
import type { HoverContent } from "./hovercard.ts";

const KIND: Record<string, string> = { task: "할 일", event: "일정", note: "메모" };

/** The hover card of a parsed line: 제목, 세부, then 시각 · 프로젝트 · 출처 · 미룸 (`./hovercard.ts`). */
export function itemHover(it: ParsedItem, extra: [string, string][] = [], projectName?: (id: string) => string | undefined): HoverContent {
	const { title, detail } = splitTitle(it.text);
	const f = (k: string) => it.fields.find(([x]) => x === k)?.[1] ?? "";
	const project = f("project");
	const rows: [string, string][] = [
		["종류", KIND[it.kind ?? "note"] ?? ""],
		["시각", it.time ?? ""],
		["프로젝트", project ? (projectName?.(project) ?? project) : ""],
		["목표", it.goal ?? ""],
		["출처", f("from").replace(/\[\[|\]\]/g, "")],
		["미룸", f("moved") ? `${f("moved")}번` : ""],
		["보낸 곳", it.movedTo ?? ""],
		["이유", f("why")],
		...extra,
	];
	const tags = it.tags.map((t) => `#${t}`).join(" ");
	if (tags) rows.push(["태그", tags]);
	return { title, detail, rows };
}
