/** `node web/build.mjs`: the server and the page of the phone, into `web/dist/`. The plugin's build knows nothing of this. */
import { cp, mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { builtinModules } from "node:module";
import esbuild from "esbuild";

const web = dirname(fileURLToPath(import.meta.url));
const src = resolve(web, "../src");
const dist = process.env.MORNING_WEB_DIST ?? join(web, "dist");

/** In place of a module: `obsidian`, and on the phone the parts that need a computer. */
const swap = (table) => ({
	name: "swap",
	setup(b) {
		b.onResolve({ filter: /.*/ }, (a) => {
			if (a.pluginData === "own" || a.kind === "entry-point") return;
			const to = a.path === "obsidian" ? table.obsidian : a.path.startsWith(".") ? table[resolve(a.resolveDir, a.path)] : undefined;
			// the stand-in may take the module it stands in for
			if (to && a.importer !== to) return { path: to };
		});
	},
});
const common = { bundle: true, logLevel: "warning", legalComments: "none", minify: true, loader: { ".css": "text" } };

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, "public"), { recursive: true });
await esbuild.build({
	...common,
	entryPoints: [join(web, "server/main.ts")],
	outfile: join(dist, "server.mjs"),
	platform: "node",
	format: "esm",
	target: "node22",
	minify: false,
	external: [...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
	banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
	plugins: [swap({ obsidian: join(web, "server/obsidian.ts") })],
});
const client = (f) => join(web, "client", f);
const r = await esbuild.build({
	...common,
	entryPoints: [client("main.ts")],
	outfile: join(dist, "public/app.js"),
	platform: "browser",
	format: "iife",
	target: "safari16",
	metafile: true,
	plugins: [
		swap({
			obsidian: client("obsidian.ts"),
			[join(src, "english/ai.ts")]: client("english-ai.ts"),
			[join(src, "morning/media.ts")]: client("media.ts"),
			[join(src, "morning/do-book.ts")]: client("not-here.ts"),
			[join(src, "morning/do-topic.ts")]: client("not-here.ts"),
			[join(src, "morning/do-map.ts")]: client("not-here.ts"),
			[join(src, "morning/do-float.ts")]: client("not-here.ts"),
		}),
	],
});
if (process.argv.includes("--list")) console.log(Object.entries(Object.values(r.metafile.outputs)[0].inputs).sort((a, b) => b[1].bytesInOutput - a[1].bytesInOutput).slice(0, 40).map(([k, v]) => `${v.bytesInOutput}\t${k}`).join("\n"));
await cp(join(web, "public"), join(dist, "public"), { recursive: true });
await cp(join(web, "ops/ctl.sh"), join(dist, "ctl.sh"));
