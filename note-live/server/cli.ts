/** `note`: the running note from a terminal on the mini, for an assistant that works through one. */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isEmpty, viewOf } from "../shared/outline.ts";
import { Folder } from "./folder.ts";
import { loadVersions } from "./history.ts";

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(process.env.NOTE_LIVE_CONFIG ?? join(here, "config.json"), "utf8")) as { folder: string; data: string };
const folder = new Folder(config.folder);
const [what = "", ...rest] = process.argv.slice(2);
const words = rest.join(" ").trim();
const stop = (say: string): never => {
	console.error(say);
	process.exit(1);
};
const versions = () => loadVersions(join(config.data, "history.json"));

switch (what) {
	case "":
	case "read":
		process.stdout.write((await folder.now()) ?? "");
		break;
	case "write": {
		const parts: Buffer[] = [];
		for await (const p of process.stdin as AsyncIterable<Buffer>) parts.push(p);
		const text = Buffer.concat(parts).toString("utf8");
		if (!text.trim()) stop("빈 글은 쓰지 않았어요.");
		await folder.write(text.endsWith("\n") ? text : `${text}\n`, null);
		console.log("고쳤어요.");
		break;
	}
	case "view":
		if (!words) stop("note view 구조 | note view 마인드맵");
		await folder.view(viewOf(words));
		console.log(`${viewOf(words)}(으)로 보여요.`);
		break;
	case "keep": {
		const name = await folder.keep(await folder.now());
		console.log(name ? `보관했어요: ${name}` : "보관할 내용이 없어요.");
		break;
	}
	case "new": {
		const { kept } = await folder.fresh(words);
		console.log(kept ? `앞 노트를 보관하고 새로 시작했어요: ${kept}` : "새로 시작했어요.");
		break;
	}
	case "undo": {
		const was = await folder.now();
		const now = await folder.back(await versions());
		console.log(now === was ? "되돌릴 것이 없어요." : "되돌렸어요.");
		break;
	}
	case "list":
		for (const k of await folder.list()) console.log(k.name);
		break;
	case "open":
		if (isEmpty(await folder.readKept(words))) stop("그런 노트가 없어요. note list로 이름을 보세요.");
		await folder.open(words);
		console.log("다시 열었어요.");
		break;
	default:
		stop("note [read] | write < 글 | view 구조·마인드맵 | keep | new [제목] | undo | list | open 이름");
}
