/**
 * Higgsfield CLI for the 필수 장면 board frames (desktop only; loaded on first use like 루미's engine).
 * `higgsfield generate create nano_banana_flash --aspect_ratio 16:9 --wait --json [--image <sb_ref>]`
 * with the prompt on stdin. The CLI is a node script (`#!/usr/bin/env node`), so PATH must reach node.
 */

import { spawn } from "node:child_process";
import { higgsArgs, parseHiggsOutput, storyboardPrompt } from "./youtube-model.ts";

const TIMEOUT_MS = 5 * 60_000;

export function generateFrame(cli: string, shot: { title: string; desc: string }, ref: string, signal?: AbortSignal): Promise<{ url: string; job: string }> {
	return runHiggs(cli, higgsArgs(ref), storyboardPrompt(shot), signal);
}

/** One image job: the CLI with `args`, the prompt on stdin, the image address out of its JSON. */
export function runHiggs(cli: string, args: string[], prompt: string, signal?: AbortSignal): Promise<{ url: string; job: string }> {
	return new Promise((resolve, reject) => {
		const path = cli.trim() || "/opt/homebrew/bin/higgsfield";
		const env = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` };
		let out = "";
		let errText = "";
		let settled = false;
		const child = spawn(path, args, { env, stdio: ["pipe", "pipe", "pipe"] });
		const done = (e: Error | null, v?: { url: string; job: string }) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
			if (e) reject(e);
			else resolve(v!);
		};
		const onAbort = () => {
			child.kill();
			done(new Error("멈췄어요."));
		};
		const timer = setTimeout(() => {
			child.kill();
			done(new Error("Higgsfield가 5분 안에 답하지 않았어요."));
		}, TIMEOUT_MS);
		signal?.addEventListener("abort", onAbort);
		child.stdout.on("data", (d: Buffer) => (out += d.toString()));
		child.stderr.on("data", (d: Buffer) => (errText += d.toString()));
		child.on("error", (e: NodeJS.ErrnoException) => done(new Error(e.code === "ENOENT" ? `Higgsfield CLI를 찾지 못했어요: ${path} (설정 › 콘텐츠 스튜디오 · 유튜브)` : e.message)));
		child.on("close", (code) => {
			const r = parseHiggsOutput(out);
			if (r) return done(null, r);
			const tail = (errText || out).trim().split("\n").slice(-3).join(" ").slice(0, 300);
			done(new Error(code ? `Higgsfield 실패 (${code}): ${tail}` : `Higgsfield 답에서 그림 주소를 찾지 못했어요. ${tail}`));
		});
		child.stdin.on("error", () => undefined);
		child.stdin.end(prompt);
	});
}
