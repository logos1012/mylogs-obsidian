/**
 * Everything the Flywheel screens show, read once (cached reads): the wheel, this and last month's
 * records, each element's files, goal titles and the projects that came out of an element.
 */

import { type App, moment, normalizePath, TFile } from "obsidian";
import { cleanFolder } from "../settings.ts";
import type { FlywheelElement } from "./model.ts";
import type { Wheel } from "./store.ts";
import { type Host, loadWheelCached, todayIso } from "./actions.ts";
import { classifyFiles, type ElementFile, parseRecord, type RecordDay, recordPath } from "./wheel.ts";

export interface ElementStats {
	e: FlywheelElement;
	/** This month's record days / lines. */
	recDays: number;
	recLines: number;
	/** Record days of this and last month, newest first. */
	days: { ym: string; day: RecordDay }[];
	files: ElementFile[];
	drafts: ElementFile[];
	outputs: ElementFile[];
	projects: { id: string; title: string; path: string; status: string }[];
}

export interface ScreenData {
	wheel: Wheel;
	today: string;
	stats: Map<string, ElementStats>;
	goals: Map<string, string>;
}

function fm(app: App, f: TFile): Record<string, unknown> {
	return (app.metadataCache.getFileCache(f)?.frontmatter as Record<string, unknown> | undefined) ?? {};
}

export async function loadScreen(h: Host): Promise<ScreenData> {
	const app = h.app;
	const wheel = await loadWheelCached(h);
	const today = todayIso();
	const read = async (path: string) => {
		const f = app.vault.getAbstractFileByPath(normalizePath(path));
		return f instanceof TFile ? app.vault.cachedRead(f) : null;
	};
	// Files under the Flywheel folder, and which posts are published.
	const all = app.vault.getFiles().filter((f) => f.path.startsWith(wheel.root + "/"));
	const paths = all.map((f) => f.path);
	const published = new Set<string>();
	for (const f of all) {
		if (f.extension !== "md" || !f.path.includes("/02 산출물/")) continue;
		if (fm(app, f).published) published.add(f.path);
	}
	// Goal titles (Pinboard) and projects that name an element in `flywheel`.
	const goals = new Map<string, string>();
	const pinRoot = cleanFolder(h.settings.pinboardFolder);
	const projects = new Map<string, { id: string; title: string; path: string; status: string }[]>();
	for (const f of app.vault.getMarkdownFiles()) {
		const m = fm(app, f);
		if (f.path.startsWith(pinRoot + "/") && typeof m.id === "string") goals.set(m.id, String(m.title ?? m.id));
		if (m.type === "project" && m.flywheel) {
			const ids = Array.isArray(m.flywheel) ? (m.flywheel as unknown[]).map(String) : String(m.flywheel).split(/[,\s]+/);
			for (const id of ids) {
				const list = projects.get(id) ?? [];
				list.push({ id: String(m.id ?? ""), title: String(m.title ?? f.basename), path: f.path, status: String(m.status ?? "") });
				projects.set(id, list);
			}
		}
	}

	const ym = today.slice(0, 7);
	const prevYm = moment(today, "YYYY-MM-DD").subtract(1, "month").format("YYYY-MM");
	const stats = new Map<string, ElementStats>();
	for (const e of wheel.elements) {
		const days: { ym: string; day: RecordDay }[] = [];
		for (const m of [ym, prevYm]) {
			for (const d of parseRecord(await read(recordPath(e, m)))) days.push({ ym: m, day: d });
		}
		days.sort((a, b) => b.day.date.localeCompare(a.day.date));
		const thisMonth = days.filter((d) => d.ym === ym);
		const files = e.folder ? classifyFiles(paths, e.folder) : [];
		const posts = files.filter((f) => f.kind === "post");
		stats.set(e.id, {
			e,
			recDays: thisMonth.filter((d) => d.day.lines.length).length,
			recLines: thisMonth.reduce((n, d) => n + d.day.lines.length, 0),
			days,
			files,
			drafts: posts.filter((f) => !published.has(f.path)),
			outputs: [...posts.filter((f) => published.has(f.path)), ...files.filter((f) => f.kind === "output")],
			projects: projects.get(e.id) ?? [],
		});
	}
	return { wheel, today, stats, goals };
}
