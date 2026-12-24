/** Reads the vault for 「아침 시작」, with the readers the other screens use. Nothing is written here. */

import { normalizePath, TFile } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { manuscriptsOf } from "../book/store.ts";
import { deskMonthPath } from "../desk/actions.ts";
import { loadDeskMonths } from "../desk/item-actions.ts";
import { addDays } from "../parser.ts";
import { readGoals } from "../pinboard/create-actions.ts";
import { INDEX_FILE } from "../pinboard/index-writer.ts";
import { valueToString } from "../pinboard/model.ts";
import { applyProjectProgress } from "../pinboard/project-progress.ts";
import { loadProjectProgress } from "../pinboard/project-rollup.ts";
import { activeRoot, archiveRoot } from "../projects/actions.ts";
import { loadMilestoneCalendar } from "../projects/milestone-calendar-ui.ts";
import { hubLocation } from "../projects/model.ts";
import { cleanFolder } from "../settings.ts";
import { visionFile } from "../vision/actions.ts";
import { parseVisionBoard, visionPath } from "../vision/model.ts";
import type { Morning, NewsRead, Sources } from "./brief.ts";
import { BACK_DAYS, collectGoals, collectSchedule, type PadText, type Schedule } from "./collect.ts";
import type { StepId } from "./model.ts";
import { newsDate, type News, parseAiNews, parseMaeil, pickNews } from "./news.ts";

export const padPath = (plugin: MyLogsPlugin, date: string) => normalizePath(`${plugin.settings.dailyPadFolder}/${date.slice(0, 4)}/${date}.md`);

export function fileAt(plugin: MyLogsPlugin, path: string): TFile | null {
	const f = plugin.app.vault.getAbstractFileByPath(normalizePath(path));
	return f instanceof TFile ? f : null;
}

const NO_SCHEDULE: Schedule = { today: { events: [], tasks: [] }, inbox: [], undated: 0, week: [], unassigned: [], overdue: [], soon: [] };

/** A part that can't be read says so on its own slide; the others go on. */
async function part<T>(name: StepId[], failed: StepId[], or: T, read: () => Promise<T>): Promise<T> {
	try {
		return await read();
	} catch (e) {
		console.error(`[MyLogs] 아침 시작: ${name.join(", ")}`, e);
		failed.push(...name);
		return or;
	}
}

async function readNews(plugin: MyLogsPlugin, kind: "maeil" | "ainews", today: string): Promise<NewsRead> {
	const shelf = cleanFolder(plugin.settings.shelfPath);
	const files = new Map<string, TFile>();
	for (const f of plugin.app.vault.getMarkdownFiles()) {
		const d = f.path.startsWith(`${shelf}/`) ? newsDate(shelf, f.path, kind) : "";
		if (d) files.set(d, f);
	}
	const at = pickNews([...files.keys()], today, kind);
	const f = files.get(at.date);
	const news: News = f ? (kind === "maeil" ? parseMaeil : parseAiNews)(await plugin.app.vault.cachedRead(f)) : { lead: [], items: [] };
	return { ...at, path: f?.path ?? "", news };
}

async function readSchedule(plugin: MyLogsPlugin, today: string): Promise<Schedule> {
	const pads: PadText[] = [];
	for (let i = 0; i <= BACK_DAYS; i++) {
		const date = addDays(today, -i);
		const f = fileAt(plugin, padPath(plugin, date));
		if (f) pads.push({ date, text: await plugin.app.vault.cachedRead(f) });
	}
	const [months, inbox, projects] = await Promise.all([loadDeskMonths(plugin, today), plugin.workInbox.load(), loadMilestoneCalendar(plugin)]);
	return collectSchedule({ today, months, pads, sections: plugin.settings.sections, requests: inbox.requests, markers: projects.markers, scopeOf: projects.scopeOf });
}

export async function loadMorning(plugin: MyLogsPlugin, date: string): Promise<Morning> {
	const failed: StepId[] = [];
	const none: NewsRead = { state: "late", date: "", path: "", news: { lead: [], items: [] } };
	const [vision, goals, schedule, maeil, ainews] = await Promise.all([
		part(["vision"], failed, parseVisionBoard(null), async () => {
			const f = visionFile(plugin.app, plugin.settings.visionBoardPath);
			return parseVisionBoard(f ? await plugin.app.vault.cachedRead(f) : null);
		}),
		part(["goals"], failed, [], async () => {
			const [all, progress] = await Promise.all([readGoals(plugin), loadProjectProgress(plugin)]);
			const list = all.map((g) => g.goal);
			applyProjectProgress(list, progress);
			return collectGoals(list, date);
		}),
		part(["week", "today"], failed, NO_SCHEDULE, () => readSchedule(plugin, date)),
		part(["maeil"], failed, none, () => readNews(plugin, "maeil", date)),
		part(["ainews"], failed, none, () => readNews(plugin, "ainews", date)),
	]);
	return { date, vision, goals, schedule, maeil, ainews, failed };
}

/**
 * The hub of the book to write: the project of the setting, else the one whose manuscript was
 * changed last. "" when no project has a manuscript.
 */
export function bookProject(plugin: MyLogsPlugin): string {
	const { app } = plugin;
	const want = plugin.settings.morning.book;
	let best = { path: "", mtime: -1 };
	for (const f of app.vault.getMarkdownFiles()) {
		const at = hubLocation(f.path, activeRoot(plugin), archiveRoot(plugin));
		if (!at || at.archived) continue;
		const fm = app.metadataCache.getFileCache(f)?.frontmatter;
		if (valueToString(fm?.type) !== "project") continue;
		const m = manuscriptsOf(app, at.folder)[0];
		if (!m) continue;
		if (want && valueToString(fm?.id) === want) return f.path;
		if (m.mtime > best.mtime) best = { path: f.path, mtime: m.mtime };
	}
	return best.path;
}

/** Where the rest of each step is written, for someone who reads the notes. Only files that are there. */
export function sourcesOf(plugin: MyLogsPlugin, date: string): Sources {
	const s = plugin.settings;
	const there = (p: string) => (fileAt(plugin, p) ? p : "");
	const hub = (workspace: string) => plugin.app.vault.getMarkdownFiles().find((f) => f.path.startsWith(`${cleanFolder(s.flywheelPath)}/`) && valueToString(plugin.app.metadataCache.getFileCache(f)?.frontmatter?.workspace) === workspace)?.path ?? "";
	return {
		vision: there(visionPath(s.visionBoardPath)),
		goals: there(`${cleanFolder(s.pinboardFolder)}/${INDEX_FILE}`),
		desk: there(deskMonthPath(plugin, date.slice(0, 7))),
		pad: there(padPath(plugin, date)),
		inbox: plugin.workInbox.roots().map((r) => there(r.registryPath)).filter(Boolean),
		book: bookProject(plugin),
		english: hub("english"),
		studio: hub("studio"),
	};
}
