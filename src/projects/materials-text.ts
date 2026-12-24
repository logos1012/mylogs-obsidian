/**
 * What the AI gets to see of a 「참고자료」 file, read on this device: the first pages of a PDF, the text of
 * 한글(hwpx)·오피스, the start of a text file, a picture made small. Anything else (video, sound, old hwp, a scan)
 * = nothing, and the name and type have to do. Never throws: a file that cannot be read is one of those.
 */

import type { ImportResult } from "../study/import.ts";
import { extOf } from "./materials.ts";

export const TEXT_MAX = 20_000;
const PDF_PAGES = 5;
const TEXT_BYTES = 80_000;
/** Unpacked bytes of one zip file (hwpx · office) at most. */
const ZIP_BUDGET = 12 * 1024 * 1024;
const IMAGE_MAX = 3_500_000;
/** Above these a file is not opened. */
const FILE_MAX = 40 * 1024 * 1024;

export type ReadAs = "pdf" | "zip" | "text" | "image" | "";
export function readAs(name: string): ReadAs {
	const x = extOf(name);
	if (x === "pdf") return "pdf";
	if (/^(hwpx|docx|pptx|xlsx)$/.test(x)) return "zip";
	if (/^(txt|md|markdown|csv|tsv|json|xml|html?|log|ya?ml|srt|vtt|js|ts|py|sh|sql|css|eml)$/.test(x)) return "text";
	return /^(png|jpe?g|webp|gif)$/.test(x) ? "image" : "";
}

export interface SeenImage { data: ArrayBuffer; mime: string; ext: string }
export interface Seen { text: string; image?: SeenImage }
export interface Readers {
	pdf(name: string, data: ArrayBuffer, pages: number): Promise<ImportResult>;
	image(b: Blob): Promise<SeenImage>;
}

/** Korean CSVs are often not UTF-8. */
function decode(b: ArrayBuffer): string {
	try {
		// `stream`: the last letter may be cut in half.
		return new TextDecoder("utf-8", { fatal: true }).decode(b, { stream: true });
	} catch {
		return new TextDecoder("euc-kr").decode(b);
	}
}
const tidy = (s: string) => [...s.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n\s*\n+/g, "\n").replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, (c) => (c === "\n" ? c : "")).trim()].slice(0, TEXT_MAX).join("");

export async function seeFile(name: string, file: Blob, r: Readers): Promise<Seen> {
	const as = readAs(name);
	try {
		if (as === "text") return { text: tidy(decode(await file.slice(0, TEXT_BYTES).arrayBuffer())) };
		if (!as || file.size > FILE_MAX) return { text: "" };
		if (as === "image") {
			const image = await r.image(file);
			return image.data.byteLength && image.data.byteLength <= IMAGE_MAX ? { text: "", image } : { text: "" };
		}
		const data = await file.arrayBuffer();
		const { importFile } = await import("../study/import.ts");
		const { blocks } = as === "pdf" ? await r.pdf(name, data, PDF_PAGES) : await importFile(name, data, ZIP_BUDGET);
		const lines: string[] = [];
		for (let i = 0, n = 0; i < blocks.length && n < TEXT_MAX; n += blocks[i++].text.length) lines.push(blocks[i].text);
		return { text: tidy(lines.join("\n")) };
	} catch {
		return { text: "" };
	}
}
