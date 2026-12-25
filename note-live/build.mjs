/** `node note-live/build.mjs`: the server, the `note` command and the page, into `note-live/dist/`. The plugin's build knows nothing of this. */
import { cp, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const dist = process.env.NOTE_LIVE_DIST ?? join(here, "dist");
await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, "public"), { recursive: true });
const node = { bundle: true, logLevel: "warning", legalComments: "none", platform: "node", format: "esm", target: "node22" };
await esbuild.build({ ...node, entryPoints: [join(here, "server/main.ts")], outfile: join(dist, "server.mjs") });
await esbuild.build({ ...node, entryPoints: [join(here, "server/cli.ts")], outfile: join(dist, "note.mjs") });
await esbuild.build({ bundle: true, logLevel: "warning", legalComments: "none", minify: true, platform: "browser", format: "iife", target: "safari16", entryPoints: [join(here, "client/main.ts")], outfile: join(dist, "public/app.js") });
await cp(join(here, "public"), join(dist, "public"), { recursive: true });
for (const f of ["ctl.sh", "note"]) await cp(join(here, "ops", f), join(dist, f));
