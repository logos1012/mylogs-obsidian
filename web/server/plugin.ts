/** The plugin as its readers see it, made of the vault and the saved settings. Read only. */

import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { App } from "./obsidian.ts";
import type MyLogsPlugin from "../../src/main.ts";
import { loadMorning } from "../../src/morning/load.ts";
import type { Morning } from "../../src/morning/brief.ts";
import { type MorningDay, mergeMorning } from "../../src/morning/model.ts";
import { cleanFolder, mergeSettings, type MyLogsSettings } from "../../src/settings.ts";
import { WorkInboxStore } from "../../src/work-inbox/store.ts";
import { NOT_HERE, type WebSettings } from "../shared/api.ts";

const FRESH_MS = 20_000;

export class PluginSide {
	readonly app: App;
	readonly vault: string;
	private readonly dataFile: string;
	private settings: MyLogsSettings | null = null;
	private at = 0;

	constructor(vault: string) {
		this.vault = vault;
		this.app = new App(vault);
		this.dataFile = join(vault, ".obsidian/plugins/mylogs/data.json");
	}

	/** The settings, read again when Obsidian saved them. A half-written file leaves the last ones. */
	async load(): Promise<MyLogsSettings> {
		try {
			const at = (await stat(this.dataFile)).mtimeMs;
			if (at !== this.at || !this.settings) {
				this.settings = mergeSettings(JSON.parse(await readFile(this.dataFile, "utf8")));
				this.at = at;
			}
		} catch {
			console.warn("settings of the plugin could not be read; going on with the last ones");
		}
		return (this.settings ??= mergeSettings(null));
	}
	async days(): Promise<Record<string, MorningDay>> {
		return (await this.load()).morningDays ?? {};
	}

	/** Only what the screen needs; no key and no address of the settings leaves this computer. */
	async forWeb(): Promise<WebSettings> {
		const s = await this.load();
		const m = mergeMorning(s.morning);
		return {
			morning: { ...m, steps: m.steps.map((x) => (NOT_HERE.includes(x.id) ? { ...x, on: false } : x)) },
			visionBoardPath: s.visionBoardPath,
			shelfPath: s.shelfPath,
			flywheelPath: s.flywheelPath,
			bucket: s.studio.s3Bucket.trim(),
		};
	}

	private async list(): Promise<MyLogsSettings> {
		const s = await this.load();
		const shelf = cleanFolder(s.shelfPath);
		await this.app.vault.list(
			[s.visionBoardPath, s.pinboardFolder, s.wallCalendarFolder, s.deskCalendarFolder, s.projectFoldersFolder, s.projectArchiveFolder, `${shelf}/매일경제 A1`, `${shelf}/LLM Wiki/raw/articles/ai-news`].filter(Boolean),
			FRESH_MS,
		);
		return s;
	}

	private reading = new Map<string, Promise<Morning>>();
	/** Everything 1부 shows, read by the plugin's own reader. Two asking at once wait for one reading. */
	morning(date: string): Promise<Morning> {
		const hit = this.reading.get(date);
		if (hit) return hit;
		const p = (async () => {
			const settings = await this.list();
			const plugin = { app: this.app, settings } as unknown as MyLogsPlugin;
			// a store of its own each time: it remembers what it read until told otherwise
			plugin.workInbox = new WorkInboxStore(plugin);
			return loadMorning(plugin, date);
		})().finally(() => this.reading.delete(date));
		this.reading.set(date, p);
		return p;
	}
}
