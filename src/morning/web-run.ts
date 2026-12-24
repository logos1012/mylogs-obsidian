/**
 * Runs the lookups of `./web-plan.ts` with the Aside CLI of this computer. `aside` is started with
 * its arguments as a list (no shell), the script goes in on stdin, and nothing of the vault or of
 * the user is given to it: only a search query or an address the search itself gave back.
 *
 * Node-only. Loaded with a dynamic `import()` the first time a question wants the web.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type { Hit } from "./ask-run.ts";
import { asideArgs, CALL_MS, hitsOf, parseOut, pickAccount, readScript, searchScript } from "./web-plan.ts";

export function findAside(): string | null {
	const home = homedir();
	const dirs = [join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", ...(process.env.PATH ?? "").split(delimiter).filter(Boolean)];
	return dirs.map((d) => join(d, "aside")).find((p) => existsSync(p)) ?? null;
}

function run(exe: string, args: string[], input: string, ms: number): Promise<string> {
	return new Promise((resolve, reject) => {
		const env: Record<string, string> = {};
		for (const [k, v] of Object.entries(process.env)) if (typeof v === "string") env[k] = v;
		env.PATH = [dirname(exe), join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", env.PATH ?? ""].filter(Boolean).join(delimiter);
		const child = spawn(exe, args, { env, stdio: ["pipe", "pipe", "ignore"] });
		let out = "";
		const timer = setTimeout(() => child.kill(), ms);
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (d: string) => {
			if (out.length < 2_000_000) out += d;
		});
		child.on("error", (e) => {
			clearTimeout(timer);
			reject(e);
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			if (code === 0) resolve(out);
			else reject(new Error(`aside ${code ?? "stopped"}`));
		});
		child.stdin.on("error", () => undefined);
		child.stdin.end(input);
	});
}

let account: Promise<string | null> | null = null;
/** Asked once: which account's browser is running. */
function accountOf(exe: string): Promise<string | null> {
	account ??= run(exe, ["account", "list", "--json"], "", 8000).then(
		(out) => pickAccount(JSON.parse(out)),
		() => null,
	);
	return account;
}

async function look(script: string): Promise<{ url: string; out: unknown }> {
	const exe = findAside();
	if (!exe) throw new Error("aside missing");
	let got: { url: string; out: unknown } | null;
	try {
		got = parseOut(await run(exe, asideArgs(await accountOf(exe)), script, CALL_MS));
	} catch (e) {
		// the browser of that account may have been closed since: ask again next time
		account = null;
		throw e;
	}
	if (!got) throw new Error("aside gave nothing");
	return got;
}

export async function asideSearch(query: string): Promise<Hit[]> {
	return hitsOf((await look(searchScript(query))).out);
}
export async function asideRead(url: string): Promise<string> {
	const script = readScript(url);
	if (!script) throw new Error("not a page to read");
	const { out } = await look(script);
	return typeof out === "string" ? out : "";
}
