/** 도표 — the drawn chart → PNG on this machine (needs the DOM; the drawing itself is `chart-svg.ts`). */

import { ensureFonts } from "../writing/scene.ts";
import { buildChart, type ChartInput, type Look, paint, type Scene, textsOf } from "./chart-svg.ts";
import type { Picture } from "./illust-session.ts";

export const PNG_WIDTH = 1600;
const WAIT_MS = 6000;

export interface Drawn {
	picture: Picture;
	scene: Scene;
	/** The handwriting font could not be had: the system font drew. */
	plain: boolean;
}

const within = <T>(p: Promise<T>, fallback: T) => Promise.race([p, new Promise<T>((r) => window.setTimeout(() => r(fallback), WAIT_MS))]);

/** The mind map's 펜 손글씨 face, loaded for exactly these letters. A canvas does not wait by itself. */
async function handFont(doc: Document, text: string): Promise<boolean> {
	ensureFonts(doc);
	const sheet = [...doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].find((l) => l.href.includes("Nanum+Pen+Script"));
	if (sheet && !sheet.sheet) await within(new Promise<void>((r) => (sheet.addEventListener("load", () => r()), sheet.addEventListener("error", () => r()))), undefined);
	try {
		const faces = await within(doc.fonts.load('40px "Nanum Pen Script"', text), [] as FontFace[]);
		return faces.length > 0 && faces.every((f) => f.status === "loaded");
	} catch {
		return false;
	}
}

export async function drawPng(doc: Document, input: ChartInput, accent: string): Promise<Drawn> {
	const letters = `${input.title}${input.takeaway}${input.source}${input.rows.map((r) => `${r.label}${r.unit}`).join("")}0123456789,.-%만억조 `;
	const hand = await handFont(doc, letters);
	const look: Look = { accent, font: hand ? "hand" : "plain" };
	const scene = buildChart(input, look);
	if (!hand) await within(doc.fonts.load("40px Gaegu", textsOf(scene).join("")).catch(() => []), []);
	const scale = PNG_WIDTH / scene.width;
	const canvas = doc.createElement("canvas");
	canvas.width = PNG_WIDTH;
	canvas.height = Math.round(scene.height * scale);
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("그림을 그릴 수 없어요. Obsidian을 다시 열어 주세요.");
	paint(ctx, scene, scale);
	const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
	if (!blob) throw new Error("그림을 PNG로 만들지 못했어요.");
	return { picture: { bytes: await blob.arrayBuffer(), type: "image/png" }, scene, plain: !hand };
}
