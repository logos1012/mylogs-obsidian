/**
 * Pictures for the 정리본 (DOM only, no Obsidian): a pasted or picked image is shrunk when it is huge, and a
 * 도식 made as SVG by 루미 is drawn to a PNG. Both end up on S3; the note keeps only the address.
 */

import { cleanSvg } from "./svg.ts";

export interface PreparedImage {
	data: ArrayBuffer;
	mime: string;
	ext: string;
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

export const isImage = (f: { type: string; name?: string }) => /^image\/(png|jpeg|webp|gif)$/.test(f.type) || /\.(png|jpe?g|webp|gif)$/i.test(f.name ?? "");

async function canvasBlob(c: HTMLCanvasElement, type: string, q?: number): Promise<Blob> {
	return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("그림을 만들지 못했어요."))), type, q));
}

/** Screenshots on a retina screen are huge: wider than `maxW` is scaled down (PNG stays PNG, photos stay JPEG). */
export async function prepareImage(file: Blob & { name?: string }, maxW = 2000): Promise<PreparedImage> {
	const mime = EXT[file.type] ? file.type : /\.jpe?g$/i.test(file.name ?? "") ? "image/jpeg" : /\.webp$/i.test(file.name ?? "") ? "image/webp" : "image/png";
	if (mime === "image/gif") return { data: await file.arrayBuffer(), mime, ext: "gif" };
	const bmp = await createImageBitmap(file);
	if (bmp.width <= maxW && file.size <= 6_000_000) {
		bmp.close();
		return { data: await file.arrayBuffer(), mime, ext: EXT[mime] };
	}
	const w = Math.min(maxW, bmp.width);
	const c = document.createElement("canvas");
	c.width = w;
	c.height = Math.round((bmp.height * w) / bmp.width);
	const g = c.getContext("2d")!;
	g.drawImage(bmp, 0, 0, c.width, c.height);
	bmp.close();
	const out = mime === "image/jpeg" ? "image/jpeg" : "image/png";
	const blob = await canvasBlob(c, out, 0.9);
	return { data: await blob.arrayBuffer(), mime: out, ext: EXT[out] };
}

/** A checked SVG to a 2x PNG on a white page (the picture must read the same on a dark theme). */
export async function svgToPng(svgText: string, scale = 2): Promise<{ png: ArrayBuffer; svg: string; width: number; height: number }> {
	const { svg, width, height } = cleanSvg(svgText);
	const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
	try {
		const img = new Image();
		img.src = url;
		await img.decode().catch(() => {
			throw new Error("SVG를 읽지 못했어요. 닫는 태그나 속성을 확인해 주세요.");
		});
		const w = Math.min(2400, Math.round(width * scale));
		const c = document.createElement("canvas");
		c.width = w;
		c.height = Math.round((height * w) / width);
		const g = c.getContext("2d")!;
		g.fillStyle = "#ffffff";
		g.fillRect(0, 0, c.width, c.height);
		g.drawImage(img, 0, 0, c.width, c.height);
		const blob = await canvasBlob(c, "image/png");
		return { png: await blob.arrayBuffer(), svg, width, height };
	} finally {
		URL.revokeObjectURL(url);
	}
}
