/**
 * 정리본 markdown from the structured input 루미 gives `study_summary_write` (pure, so it is tested without
 * Obsidian). Section and item ids are made here (`^g1`, `^i1`); refs that are not in the 원문 are dropped.
 *
 * An item is a paragraph (`p`, the default: a report is mostly paragraphs), a bullet (`li`) or a bullet
 * under a bullet (`li2`). A paragraph or bullet is one line of markdown, as long as it needs to be.
 */

import { anchorLabel } from "./model.ts";

export type ItemKind = "p" | "li" | "li2";

export interface SummaryInput {
	/** The opening summary: blank-line or newline separated paragraphs. */
	tldr: string;
	/** Its label (「핵심 요약」, 「한 줄 요약」); default 핵심 요약. */
	tldrLabel?: string;
	sections: { title: string; range?: string; items: { text: string; refs?: string[]; kind?: ItemKind }[] }[];
}

/** One line, no markup that would be read as a highlight or a link — but **bold** stays (key words). */
export const oneLine = (s: string): string =>
	s
		.replace(/\r/g, "")
		.replace(/\s*\n\s*/g, " ")
		.replace(/[ \t\u00a0]+/g, " ")
		.replace(/==/g, "= =")
		.replace(/%%/g, "% %")
		.replace(/\[\[|\]\]/g, "")
		.replace(/\s+\^[A-Za-z0-9-]+$/, "")
		.trim();

export interface SummaryOptions {
	/** Number of sections and items already in the note (when adding to it). */
	sectionsBefore?: number;
	itemsBefore?: number;
	/** Leave out the opening summary (when adding to it). */
	noTldr?: boolean;
}

export function buildSummaryMarkdown(raw: Set<string>, labels: Map<string, string>, input: SummaryInput, o: SummaryOptions = {}): { md: string; dropped: number; items: number; sections: number } {
	let dropped = 0;
	let n = o.itemsBefore ?? 0;
	const out: string[] = [];
	const paras = input.tldr
		.split(/\n+/)
		.map(oneLine)
		.filter(Boolean);
	if (paras.length && !o.noTldr) {
		out.push(`> **${oneLine(input.tldrLabel || "핵심 요약")}** ${paras[0]}`);
		for (const p of paras.slice(1)) out.push(">", `> ${p}`);
		out.push("");
	}
	let sections = 0;
	input.sections.forEach((sec) => {
		const si = (o.sectionsBefore ?? 0) + ++sections;
		out.push(`### ${si}. ${oneLine(sec.title)}${sec.range?.trim() ? ` · ${oneLine(sec.range)}` : ""} ^g${si}`);
		for (const it of sec.items) {
			const refs = (it.refs ?? [])
				.map((r) => r.replace(/^\^/, "").trim())
				.filter((r, i, all) => {
					const ok = raw.has(r) && all.indexOf(r) === i;
					if (!raw.has(r)) dropped++;
					return ok;
				});
			const text = oneLine(it.text);
			if (!text) continue;
			n++;
			const chips = refs.map((r) => ` [[#^${r}|${labels.get(r) ?? anchorLabel(r)}]]`).join("");
			const kind = it.kind ?? "p";
			const marker = kind === "p" ? "" : kind === "li2" ? "  - " : "- ";
			out.push(`${marker}${text}${chips} ^i${n}`);
			if (kind === "p") out.push("");
		}
		if (out[out.length - 1] !== "") out.push("");
	});
	return { md: out.join("\n").trim(), dropped, items: n - (o.itemsBefore ?? 0), sections };
}
