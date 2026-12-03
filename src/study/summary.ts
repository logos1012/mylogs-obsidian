/**
 * 정리본 markdown from the structured input 루미 gives `study_summary_write` (pure, so it is tested without
 * Obsidian). Section and item ids are made here (`^g1`, `^i1`); refs that are not in the 원문 are dropped.
 */

import { anchorLabel } from "./model.ts";

export interface SummaryInput {
	tldr: string;
	sections: { title: string; range?: string; items: { text: string; refs?: string[] }[] }[];
}

/** One line, no markup that would be read as a highlight or a link — but **bold** stays (the 정리본 uses it for key words). */
const line = (s: string) =>
	s
		.replace(/\r/g, "")
		.replace(/\s*\n\s*/g, " ")
		.replace(/[ \t\u00a0]+/g, " ")
		.replace(/==/g, "= =")
		.replace(/%%/g, "% %")
		.replace(/\[\[|\]\]/g, "")
		.replace(/\s+\^[A-Za-z0-9-]+$/, "")
		.trim();

export function buildSummaryMarkdown(raw: Set<string>, labels: Map<string, string>, input: SummaryInput): { md: string; dropped: number; items: number } {
	let dropped = 0;
	let n = 0;
	const out: string[] = [];
	if (input.tldr.trim()) out.push(`> **한 줄 요약** ${line(input.tldr)}`, "");
	input.sections.forEach((sec, si) => {
		out.push(`### ${si + 1}. ${line(sec.title)}${sec.range?.trim() ? ` · ${line(sec.range)}` : ""} ^g${si + 1}`);
		for (const it of sec.items) {
			const refs = (it.refs ?? [])
				.map((r) => r.replace(/^\^/, "").trim())
				.filter((r, i, all) => {
					const ok = raw.has(r) && all.indexOf(r) === i;
					if (!ok && !raw.has(r)) dropped++;
					return ok;
				});
			const text = line(it.text).replace(/\s*\^[A-Za-z0-9-]+$/, "");
			if (!text) continue;
			n++;
			out.push(`- ${text}${refs.map((r) => ` [[#^${r}|${labels.get(r) ?? anchorLabel(r)}]]`).join("")} ^i${n}`);
		}
		out.push("");
	});
	return { md: out.join("\n").trim(), dropped, items: n };
}
