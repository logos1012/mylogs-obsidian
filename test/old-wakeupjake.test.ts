import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { resolve } from "node:path";

// The old video screen is gone: saved settings still load, and its Flywheel card opens the Mac app.
// Obsidian and Electron are simulated; every other Obsidian name is an empty class.
const seen = { notices: [] as string[], opened: [] as string[] };
const Platform = { isDesktopApp: true, isMacOS: true, isMobile: false };
class Notice {
	constructor(m: string) {
		seen.notices.push(m);
	}
}
const names: Record<string, unknown> = { Platform, Notice, setIcon: () => undefined };
const blank = Object.create(new Proxy({}, { get: (_t, k) => (typeof k === "string" ? (names[k] ??= class {}) : undefined) }));
const out = await build({
	stdin: { contents: `export { mergeSettings, DEFAULT_SETTINGS } from "./src/settings.ts"; export { workspaceOf } from "./src/flywheel/workspaces.ts"; export { FlywheelView } from "./src/flywheel/view.ts";`, resolveDir: resolve(import.meta.dirname, "..") },
	bundle: true,
	format: "cjs",
	platform: "node",
	write: false,
	logLevel: "silent",
	external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
	loader: { ".css": "text" },
	define: { "import.meta.url": '"file:///test.js"' },
});
const real = createRequire(import.meta.url);
const mod = { exports: {} as any };
new Function("require", "module", "exports", out.outputFiles[0].text)((m: string) => (/^(obsidian|@codemirror|@lezer)/.test(m) ? blank : real(m)), mod, mod.exports);
const { mergeSettings, DEFAULT_SETTINGS, workspaceOf, FlywheelView } = mod.exports;
(globalThis as any).window = { require: () => ({ shell: { openExternal: async (u: string) => void seen.opened.push(u) } }) };

test("saved settings of the old screen: read without error, only the Higgsfield path lives on", () => {
	const old = { sideMode: "회사", youtube: { expFolder: "a/실험", talkFolder: "a/말", publishDays: [1, 3], spanDays: 35, target: 12, higgsfieldPath: "/usr/local/bin/higgsfield", rhythm: 2 } };
	const s = mergeSettings(old);
	assert.equal(s.higgsfieldPath, "/usr/local/bin/higgsfield");
	assert.equal(s.sideMode, "회사");
	assert.ok(!("youtube" in s));
	assert.equal(mergeSettings(JSON.parse(JSON.stringify(s))).higgsfieldPath, "/usr/local/bin/higgsfield", "saved in its new place");
	assert.equal(mergeSettings({ ...old, higgsfieldPath: "/new/higgsfield" }).higgsfieldPath, "/new/higgsfield", "the new place wins");
	for (const odd of [null, {}, { youtube: null }, { youtube: {} }, { youtube: "x" }, { youtube: { higgsfieldPath: 3 } }]) assert.equal(mergeSettings(odd).higgsfieldPath, DEFAULT_SETTINGS.higgsfieldPath);
});

test("workspace: youtube — a Mac opens the app, elsewhere a notice and the element's info", async () => {
	const ws = workspaceOf({ workspace: "youtube" });
	assert.equal(ws.label, "Wake Up Jake 스튜디오");
	const info: string[] = [];
	const click = async () => {
		FlywheelView.prototype.openWorkspace.call({ plugin: {}, leaf: {}, openElement: (id: string) => info.push(id) }, ws, { id: "F-9" });
		await new Promise((r) => setTimeout(r));
	};
	await click();
	assert.deepEqual([seen.opened, seen.notices, info], [["wakeupjake://"], [], []]);
	for (const p of [{ isDesktopApp: false, isMacOS: false }, { isDesktopApp: false, isMacOS: true }, { isDesktopApp: true, isMacOS: false }]) {
		Object.assign(Platform, p);
		await click();
	}
	assert.equal(seen.opened.length, 1);
	assert.deepEqual(seen.notices, Array(3).fill("영상 스튜디오는 맥에서 열 수 있어요."));
	assert.deepEqual(info, ["F-9", "F-9", "F-9"]);
});
