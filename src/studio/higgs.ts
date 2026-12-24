/**
 * Higgsfield CLI: one picture per call (desktop only; loaded on first use like 루미's engine). 프로젝트 대표 이미지 uses it.
 * `higgsfield generate create <model> … --wait --json` with the prompt on stdin.
 * The CLI is a node script (`#!/usr/bin/env node`), so PATH must reach node.
 */

import { spawn } from "node:child_process";

const TIMEOUT_MS = 5 * 60_000;

const IMG_URL = /^https:\/\/\S+\.(png|jpe?g|webp)(\?\S*)?$/i;

/** The CLI's `--json` output → the image address (first image URL without `_min`) and its job id. */
export function parseHiggsOutput(out: string): { url: string; job: string } | null {
	let data: unknown;
	const t = out.trim();
	try {
		data = JSON.parse(t);
	} catch {
		const a = t.search(/[[{]/);
		if (a < 0) return null;
		try {
			data = JSON.parse(t.slice(a));
		} catch {
			return null;
		}
	}
	let found: { url: string; job: string } | null = null;
	const walk = (node: unknown, id: string): void => {
		if (found) return;
		if (typeof node === "string") {
			if (IMG_URL.test(node) && !node.includes("_min")) found = { url: node, job: id };
			return;
		}
		if (Array.isArray(node)) {
			for (const x of node) walk(x, id);
			return;
		}
		if (node && typeof node === "object") {
			const o = node as Record<string, unknown>;
			const own = typeof o.id === "string" ? o.id : typeof o.job_id === "string" ? o.job_id : id;
			// The answer repeats the request (`params.medias[].url` = the reference picture we sent): the result comes first, the request never.
			if (typeof o.result_url === "string") walk(o.result_url, own);
			for (const [k, v] of Object.entries(o)) if (k !== "params" && k !== "medias") walk(v, own);
		}
	};
	walk(data, "");
	return found;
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
		child.on("error", (e: NodeJS.ErrnoException) => done(new Error(e.code === "ENOENT" ? `Higgsfield CLI를 찾지 못했어요: ${path} (설정 › 폴더 › Higgsfield CLI 경로)` : e.message)));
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
