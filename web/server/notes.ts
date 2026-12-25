/**
 * The notes only the server writes: the web's questions of a day, one raw file for a wiki, and the
 * web's own section in the Daily Pad. Each stays out of what the plugin writes again by itself.
 */

import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { moment } from "./obsidian.ts";
import { type Ask, keyParts } from "../../src/morning/ask.ts";
import { askNote, askNotePath, KIND_NAME, rawFile, rawName, rawPath } from "../../src/morning/ask-note.ts";
import { type MorningDay, planOf } from "../../src/morning/model.ts";
import { aiPath, maeilPath } from "../../src/morning/news.ts";
import { PAD_HEADING, recordLines } from "../../src/morning/record.ts";
import { cleanFolder, MAIN_SECTION_KEYS, type MyLogsSettings } from "../../src/settings.ts";
import { dailyPadSkeleton, getSectionContent, replaceSectionContent, setFrontmatterScalar } from "../../src/writer.ts";
import type { Disk } from "./disk.ts";

/** `… 매일경제 질문 (웹).md`: the plugin writes its own note anew from its own list, so the web has one beside it. */
export const webAskPath = (shelf: string, kind: string, date: string) => askNotePath(shelf, kind, date).replace(/\.md$/, " (웹).md");
/** The web's section of the page. The plugin puts `## 아침 시작` in anew and does not touch another heading. */
export const WEB_HEADING = `${PAD_HEADING} (웹)`;

export function withWebRecord(page: string, lines: string[], today: string): string {
	const body = lines.join("\n");
	if (!body || getSectionContent(page, WEB_HEADING) === body) return page;
	return setFrontmatterScalar(replaceSectionContent(page, WEB_HEADING, body), "updated", today);
}

export class Notes {
	private readonly disk: Disk;
	constructor(disk: Disk) {
		this.disk = disk;
	}

	private newsNote(s: MyLogsSettings, kind: string, date: string): string {
		return (kind === "ainews" ? aiPath : maeilPath)(cleanFolder(s.shelfPath), date);
	}

	async asks(s: MyLogsSettings, date: string, kind: string, asks: Ask[]): Promise<void> {
		if (!(kind in KIND_NAME)) return;
		const mine = asks.filter((x) => keyParts(x.key).kind === kind);
		await this.disk.change(webAskPath(cleanFolder(s.shelfPath), kind, date), (before) => {
			const after = askNote(before, { date, kind, asks: mine, newsNote: (d) => this.newsNote(s, kind, d) });
			return before === null && after ? after.replace("written_by: MyLogs 플러그인 (아침 시작 › 물어보기)", "written_by: MyLogs 웹 (아침 시작 › 물어보기)") : after;
		});
	}

	async wikis(s: MyLogsSettings): Promise<string[]> {
		const shelf = join(this.disk.root, cleanFolder(s.shelfPath));
		const rows = await readdir(shelf, { withFileTypes: true }).catch(() => []);
		return rows
			.filter((r) => r.isDirectory() && !r.name.startsWith(".") && existsSync(join(shelf, r.name, "raw")))
			.map((r) => r.name.normalize("NFC"))
			.sort((a, b) => a.localeCompare(b, "ko"));
	}

	/** One new file in `raw/sessions/`; nothing that is there is changed. */
	async toWiki(s: MyLogsSettings, date: string, x: Ask, wiki: string): Promise<string> {
		const shelf = cleanFolder(s.shelfPath);
		const kind = keyParts(x.key).kind;
		const text = rawFile({ date, now: moment().format("YYYY-MM-DDTHH:mm:ssZ"), wiki, ask: x, newsNote: this.newsNote(s, kind, keyParts(x.key).date || date), askNote: webAskPath(shelf, kind, date) });
		const base = rawName(date, x.q);
		for (let i = 1; i < 100; i++) {
			const path = rawPath(shelf, wiki, i === 1 ? base : `${base} ${i}`);
			let there = false;
			await this.disk.change(path, (before) => ((there = before !== null), there ? null : text));
			if (!there) return path;
		}
		throw new Error("too many of that name");
	}

	async pad(s: MyLogsSettings, date: string, day: MorningDay, plan: ReturnType<typeof planOf>, today: string): Promise<void> {
		const lines = recordLines(day, plan);
		if (!lines.length) return;
		await this.disk.change(`${cleanFolder(s.dailyPadFolder)}/${date.slice(0, 4)}/${date}.md`, (before) => {
			const page = before ?? dailyPadSkeleton({ isoDate: date, weekday: moment(date, "YYYY-MM-DD").format("ddd"), deskCalendarFolder: s.deskCalendarFolder, sections: MAIN_SECTION_KEYS.map((k) => s.sections[k]) });
			return withWebRecord(page, lines, today);
		});
	}
}
