/**
 * PDF 가져오기: text from Obsidian's own pdf.js (nothing to bundle). A page with almost no text is a scan
 * (or a picture): the note is marked 「변환 확인 필요」 instead of pretending it was read.
 */

import { loadPdfJs } from "obsidian";
import { type ImportResult, type PdfItem, baseName, pdfPageBlocks } from "./import.ts";
import type { RawInput } from "./model.ts";

interface PdfTextItem {
	str?: string;
	transform?: number[];
	width?: number;
}

/** `maxPages`: only the first pages. */
export async function readPdf(name: string, data: ArrayBuffer, maxPages = Infinity): Promise<ImportResult> {
	const pdfjs = await loadPdfJs();
	const doc = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
	const blocks: RawInput[] = [];
	let chars = 0;
	const notes: string[] = [];
	const pages = Math.min(doc.numPages, maxPages);
	for (let p = 1; p <= pages; p++) {
		const page = await doc.getPage(p);
		const tc = await page.getTextContent();
		const items: PdfItem[] = (tc.items as PdfTextItem[]).filter((i) => typeof i.str === "string").map((i) => ({ str: i.str!, x: i.transform?.[4] ?? 0, y: i.transform?.[5] ?? 0, width: i.width ?? 0 }));
		const b = pdfPageBlocks(p, items);
		chars += b.reduce((n, x) => n + x.text.length, 0);
		blocks.push(...b);
	}
	const scanned = chars < pages * 40;
	if (scanned) notes.push("글자를 거의 읽지 못했어요. 스캔한 PDF일 수 있어요. 원본을 같이 보세요.");
	return { kind: "pdf", title: baseName(name), blocks, check: scanned, notes };
}
