/**
 * The Node side of 조사: finds the `aside` CLI and runs it. Loaded with a dynamic `import()` from
 * `../lumi/tools-study.ts` the first time a 조사 runs, so the plugin still loads on a phone.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import type { Runner } from "./research.ts";

/** Where the `aside` CLI is (Obsidian started from the Dock has a short PATH). */
export async function findAside(): Promise<string | null> {
	const home = homedir();
	const c = [`${home}/.local/bin/aside`, "/opt/homebrew/bin/aside", "/usr/local/bin/aside", `${home}/.aside/cli/Aside CLI.app/Contents/MacOS/aside`];
	return c.find((p) => existsSync(p)) ?? null;
}

export const nodeRunner: Runner = (exe, args, o) =>
	new Promise((resolve, reject) => {
		const env = { ...process.env, PATH: [`${homedir()}/.local/bin`, "/opt/homebrew/bin", "/usr/local/bin", process.env.PATH ?? ""].join(":") };
		const p = spawn(exe, args, { env, stdio: ["ignore", "pipe", "pipe"] });
		let out = "";
		let err = "";
		p.stdout.on("data", (d) => (out += String(d)));
		p.stderr.on("data", (d) => (err = (err + String(d)).slice(-4000)));
		const timer = setTimeout(() => p.kill(), o.timeoutMs);
		o.signal?.addEventListener("abort", () => p.kill(), { once: true });
		p.on("error", (e) => (clearTimeout(timer), reject(e)));
		p.on("close", (code) => (clearTimeout(timer), resolve({ code: code ?? 1, stdout: out, stderr: err })));
	});
