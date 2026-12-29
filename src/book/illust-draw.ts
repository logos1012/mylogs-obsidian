/**
 * 삽화 — one Higgsfield job with the book's reference pictures (desktop only; loaded on first use).
 * The CLI takes references as local files, so the private objects are written to a temporary folder
 * outside the vault and removed again.
 */

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runHiggs } from "../studio/higgs.ts";
import { type ArtSettings, illustArgs } from "./illust-model.ts";

export interface DrawDeps {
	/** Bytes of a private `s3://` picture. */
	load(link: string): Promise<{ bytes: ArrayBuffer; type: string }>;
	/** Pictures sent before the references (도표: the chart to draw again). */
	lead?: { bytes: ArrayBuffer; type: string }[];
	run?: typeof runHiggs;
	tmp?: string;
}

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

export async function generateImage(cli: string, s: ArtSettings, prompt: string, signal: AbortSignal, deps: DrawDeps): Promise<string> {
	const stopped = () => {
		if (signal.aborted) throw new Error("멈췄어요.");
	};
	const dir = await mkdtemp(join(deps.tmp ?? tmpdir(), "mylogs-illust-"));
	try {
		const files: string[] = [];
		for (const [i, pic] of (deps.lead ?? []).entries()) {
			const file = join(dir, `lead-${i + 1}.${EXT[pic.type] ?? "png"}`);
			await writeFile(file, new Uint8Array(pic.bytes));
			files.push(file);
		}
		for (const [i, link] of s.refs.entries()) {
			stopped();
			// a missing reference stops here: a paid picture in another tone is no use
			const ref = await deps.load(link).catch((e: unknown) => {
				throw new Error(`기준 그림 ${i + 1}을 불러오지 못했어요. ${e instanceof Error ? e.message : ""}`);
			});
			const file = join(dir, `ref-${i + 1}.${EXT[ref.type] ?? "png"}`);
			await writeFile(file, new Uint8Array(ref.bytes));
			files.push(file);
		}
		// runHiggs only hears a later abort: never start a job that is already cancelled
		stopped();
		return (await (deps.run ?? runHiggs)(cli, illustArgs(s, files), prompt, signal)).url;
	} finally {
		await rm(dir, { recursive: true, force: true }).catch(() => undefined);
	}
}
