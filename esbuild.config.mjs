import esbuild from "esbuild";
import process from "node:process";
import { builtinModules } from "node:module";
import { readFile } from "node:fs/promises";

// 양쪽 배치에서 새 가지는 오른쪽부터 (Mind Elixir는 개수가 같으면 왼쪽부터 놓는다).
// The two tie-breaks are patched at bundle time; a missing pattern fails the build so an upgrade can't drop it silently.
const RIGHT_FIRST = [
	["e <= t ? (n.direction = 0, e += 1) : (n.direction = 1, t += 1)", "e < t ? (n.direction = 0, e += 1) : (n.direction = 1, t += 1)"],
	['(e.querySelector(".lhs")?.childElementCount || 0) <= (e.querySelector(".rhs")?.childElementCount || 0) ? (n.direction = 0, 0)', '(e.querySelector(".lhs")?.childElementCount || 0) < (e.querySelector(".rhs")?.childElementCount || 0) ? (n.direction = 0, 0)'],
];
const mindRightFirst = {
	name: "mind-elixir-right-first",
	setup(build) {
		build.onLoad({ filter: /mind-elixir[\\/]dist[\\/]MindElixir\.js$/ }, async (args) => {
			let text = await readFile(args.path, "utf8");
			for (const [from, to] of RIGHT_FIRST) {
				if (!text.includes(from)) throw new Error(`mind-elixir right-first patch: pattern not found — ${from}`);
				text = text.split(from).join(to);
			}
			return { contents: text, loader: "js" };
		});
	},
};

const banner = `/*
MyLogs for Obsidian — bundled by esbuild. Source: https://github.com/logos1012/mylogs-obsidian
*/
var __mylogsMetaUrl = (function () { try { return require("url").pathToFileURL(typeof __filename === "string" && __filename ? __filename : "/mylogs-main.js").href; } catch (e) { return "file:///mylogs-main.js"; } })();`;

const prod = process.argv[2] === "production";

const context = await esbuild.context({
	banner: { js: banner },
	entryPoints: ["src/main.ts"],
	bundle: true,
	// 루미's agent SDKs are ESM; in this CommonJS bundle `import.meta.url` comes from the banner.
	define: { "import.meta.url": "__mylogsMetaUrl" },
	external: [
		"obsidian",
		"electron",
		"@codemirror/autocomplete",
		"@codemirror/collab",
		"@codemirror/commands",
		"@codemirror/language",
		"@codemirror/lint",
		"@codemirror/search",
		"@codemirror/state",
		"@codemirror/view",
		"@lezer/common",
		"@lezer/highlight",
		"@lezer/lr",
		...builtinModules,
		...builtinModules.map((m) => `node:${m}`),
	],
	// Mind Elixir ships its stylesheet as CSS; inline it as text (src/mindmap/editor.ts injects it).
	loader: { ".css": "text" },
	plugins: [mindRightFirst],
	format: "cjs",
	target: "es2020",
	logLevel: "info",
	sourcemap: prod ? false : "inline",
	treeShaking: true,
	minify: prod,
	outfile: "main.js",
});

if (prod) {
	await context.rebuild();
	process.exit(0);
} else {
	await context.watch();
}
