/**
 * 「아침 시작」: the command, the ribbon icon, coming up by itself once a day, and the one file the
 * voice assistant reads. Writes to the vault in these places only: 「오늘 브리핑.md」; when the
 * setting is on, a section of its own in the day's Daily Pad; the note of the day's questions
 * (`{Shelf}/매일경제 A1/질문/`); and, when 「위키에 넣기」 is pressed, one new file in `raw/sessions/`
 * of the wiki that was chosen.
 */

import { debounce, moment, Notice, Platform, TFile, TFolder } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { openBook } from "../book/register.ts";
import { activateEnglish } from "../english/register.ts";
import { commitBatch } from "../pinboard/batch.ts";
import { exclusive, vaultIO } from "../pinboard/create-actions.ts";
import { cleanFolder, MAIN_SECTION_KEYS } from "../settings.ts";
import { activateStudio } from "../studio/register.ts";
import { dailyPadSkeleton } from "../writer.ts";
import { activateWriting } from "../writing/register.ts";
import { addAsk, type Ask, type AskDay, keyParts, sentToWiki } from "./ask.ts";
import { ASK_DIR, askNote, askNotePath, KIND_NAME, rawFile, rawName, rawPath } from "./ask-note.ts";
import type { Hit } from "./ask-run.ts";
import { briefNote, sameBrief, timeWord } from "./brief.ts";
import { bookProject, loadMorning, padPath, sourcesOf } from "./load.ts";
import { aiPath, maeilPath } from "./news.ts";
import { autoStart, dateOf, type MorningDay, planOf, pruneDays, type StepId, WRITING_MS } from "./model.ts";
import { type MorningHost, MorningOverlay } from "./overlay.ts";
import { withRecord } from "./record.ts";
import { T } from "./strings.ts";
import { SETTINGS_CSS } from "./style.ts";

export const BRIEF_FILE = "오늘 브리핑.md";
const EMPTY: MorningDay = { log: {} };
/** Sync apps write a note several times in a row. */
const SETTLE_MS = 8000;

export class MorningController implements MorningHost {
	private overlay: MorningOverlay | null = null;
	private lastTyped = 0;
	private notice: Notice | null = null;
	private briefing = false;
	private briefDay = "";
	private readonly laterBrief: () => void;

	constructor(readonly plugin: MyLogsPlugin) {
		this.laterBrief = debounce(() => void this.writeBrief(), SETTLE_MS, true);
	}

	// ───────── the screen ─────────

	open(): void {
		this.notice?.hide();
		if (this.overlay) return this.overlay.show();
		const date = dateOf(new Date());
		this.change(date, (d) => ({ ...d, shown: true }));
		this.overlay = new MorningOverlay(this, date);
	}
	close(): void {
		this.overlay?.close();
	}
	closed(): void {
		this.overlay = null;
	}

	load(date: string) {
		return loadMorning(this.plugin, date);
	}

	day(date: string): MorningDay {
		return this.plugin.settings.morningDays[date] ?? EMPTY;
	}

	change(date: string, fn: (d: MorningDay) => MorningDay): MorningDay {
		const s = this.plugin.settings;
		const was = this.day(date);
		const now = fn(was);
		if (now === was) return was;
		s.morningDays = pruneDays({ ...s.morningDays, [date]: now }, dateOf(new Date()));
		void this.plugin.saveSettingsQuiet().catch((e) => {
			console.error("[MyLogs] 아침 시작", e);
			new Notice(T.saveFailed);
		});
		if (now.log !== was.log || now.must !== was.must) this.laterBrief();
		return now;
	}

	async openStep(id: StepId, kind?: "book" | "topic"): Promise<void> {
		const p = this.plugin;
		if (id === "plan") await activateStudio(p);
		else if (id === "english") await activateEnglish(p);
		else if (id === "write" && kind === "topic") await activateWriting(p);
		else if (id === "write") {
			const hub = bookProject(p);
			if (hub) return openBook(p, hub);
			new Notice(T.noBook);
			await activateWriting(p);
		}
	}

	// ───────── 물어보기 ─────────

	canAsk(): boolean {
		return this.plugin.lumi.available;
	}
	asks(): AskDay {
		return this.plugin.settings.morningAsks;
	}
	keepAsk(date: string, x: Ask): void {
		this.plugin.settings.morningAsks = addAsk(this.asks(), date, x);
		void this.plugin.saveSettingsQuiet().catch((e) => {
			console.error("[MyLogs] 아침 시작", e);
			new Notice(T.saveFailed);
		});
		// only a whole answer goes into the note
		if (!x.cut) void this.writeAsks(date, keyParts(x.key).kind);
	}

	// ───────── 물어보기: the web ─────────

	webOn(): boolean {
		return !Platform.isMobile && this.plugin.settings.morning.askWeb;
	}
	async search(query: string): Promise<Hit[]> {
		return (await import("./web-run.ts")).asideSearch(query);
	}
	async readPage(url: string): Promise<string> {
		return (await import("./web-run.ts")).asideRead(url);
	}

	// ───────── 물어보기: the note of the day, and a wiki ─────────

	private shelf(): string {
		return cleanFolder(this.plugin.settings.shelfPath);
	}
	private newsNote(kind: string, date: string): string {
		return (kind === "ainews" ? aiPath : maeilPath)(this.shelf(), date);
	}
	private askWriting: Promise<unknown> = Promise.resolve();
	/**
	 * Writes the note of `date`'s questions anew from the list of the day (one note for each paper).
	 * Only the part between the plugin's marks changes. Without `kind`: every paper asked about.
	 */
	writeAsks(date: string = dateOf(new Date()), kind?: string): Promise<void> {
		const p = this.plugin;
		const job = async () => {
			const d = this.asks();
			if (d.date !== date) return;
			const kinds = kind ? [kind] : Object.keys(KIND_NAME);
			for (const k of kinds) {
				if (!(k in KIND_NAME)) continue;
				const path = askNotePath(this.shelf(), k, date);
				await exclusive(p, async () => {
					const io = vaultIO(p.app);
					const before = await io.read(path);
					const after = askNote(before, { date, kind: k, asks: d.list.filter((x) => keyParts(x.key).kind === k), newsNote: (day) => this.newsNote(k, day) });
					if (after !== null && after !== before) await commitBatch(io, [{ path, before, after }]);
				});
			}
		};
		const run = this.askWriting.then(job, job);
		this.askWriting = run.catch((e) => {
			console.error("[MyLogs] 물어보기 노트", e);
			new Notice(T.askNoteFailed);
		});
		return run;
	}
	async openAskNote(date: string, key: string): Promise<void> {
		const kind = keyParts(key).kind;
		await this.writeAsks(date, kind).catch(() => undefined);
		const f = this.plugin.app.vault.getAbstractFileByPath(askNotePath(this.shelf(), kind, date));
		if (!(f instanceof TFile)) return void new Notice(T.askNoteNone);
		await this.plugin.app.workspace.getLeaf("tab").openFile(f);
	}
	/** The wikis of the Shelf: folders that have a `raw/`. */
	wikis(): string[] {
		const shelf = this.plugin.app.vault.getAbstractFileByPath(this.shelf());
		if (!(shelf instanceof TFolder)) return [];
		return shelf.children.filter((c): c is TFolder => c instanceof TFolder && c.children.some((x) => x instanceof TFolder && x.name === "raw")).map((c) => c.name).sort((a, b) => a.localeCompare(b, "ko"));
	}
	lastWiki(): string {
		return this.plugin.settings.morning.askWiki;
	}
	/** One new file in `raw/sessions/` of the wiki; nothing that is there is changed, and `wiki/` is not touched. */
	async toWiki(date: string, x: Ask, wiki: string): Promise<string> {
		const p = this.plugin;
		if (!this.wikis().includes(wiki) || x.cut || x.wiki) throw new Error(T.toWikiFailed);
		const shelf = this.shelf();
		const kind = keyParts(x.key).kind;
		const base = rawName(date, x.q);
		let path = rawPath(shelf, wiki, base);
		for (let i = 2; p.app.vault.getAbstractFileByPath(path); i++) path = rawPath(shelf, wiki, `${base} ${i}`);
		const text = rawFile({ date, now: moment().format("YYYY-MM-DDTHH:mm:ssZ"), wiki, ask: x, newsNote: this.newsNote(kind, keyParts(x.key).date || date), askNote: askNotePath(shelf, kind, date) });
		await exclusive(p, () => commitBatch(vaultIO(p.app), [{ path, before: null, after: text }]));
		p.settings.morningAsks = sentToWiki(this.asks(), x, path);
		p.settings.morning.askWiki = wiki;
		await p.saveSettingsQuiet();
		await this.writeAsks(date, kind).catch(() => undefined);
		return path;
	}
	/** 루미's engine and model, but with no tools, no session and no vault. */
	async ask(system: string, prompt: string, on: (text: string) => void, signal: AbortSignal): Promise<void> {
		const { runLumi } = await import("../lumi/engines.ts");
		const s = this.plugin.settings;
		const engine = s.lumiEngine;
		const claude = engine === "claude";
		let text = "";
		for await (const ev of runLumi(prompt, {
			engine,
			path: claude ? s.lumiClaudePath : s.lumiCodexPath,
			model: claude ? s.lumiClaudeModel : s.lumiCodexModel,
			vaultPath: "",
			instructions: system,
			resume: null,
			signal,
			tools: { tools: [], call: async () => ({ text: "", isError: true }) },
			plain: { chat: true },
		})) {
			if (signal.aborted) return;
			if (ev.type === "error") throw new Error(ev.message);
			if (ev.type !== "delta" && ev.type !== "text") continue;
			text = ev.type === "delta" ? text + ev.text : ev.text;
			on(text);
		}
	}

	// ───────── the Daily Pad ─────────

	async record(date: string): Promise<string> {
		const p = this.plugin;
		const s = p.settings;
		if (!s.morning.padOn) return T.padOff;
		const path = padPath(p, date);
		try {
			await exclusive(p, async () => {
				const io = vaultIO(p.app);
				const before = await io.read(path);
				const page = before ?? dailyPadSkeleton({ isoDate: date, weekday: moment(date, "YYYY-MM-DD").format("ddd"), deskCalendarFolder: s.deskCalendarFolder, sections: MAIN_SECTION_KEYS.map((k) => s.sections[k]) });
				const after = withRecord(page, this.day(date), dateOf(new Date()), planOf(s.morning, date, "all", this.day(date).later));
				if (after !== page) await commitBatch(io, [{ path, before, after }]);
			});
			return T.padSaved;
		} catch (e) {
			return T.padFailed(e instanceof Error ? e.message.split("\n")[0] : "");
		}
	}

	// ───────── 오늘 브리핑.md ─────────

	private briefPath(): string {
		return `${cleanFolder(this.plugin.settings.morning.briefFolder)}/${BRIEF_FILE}`;
	}

	/** Only on a computer, only into a folder that is there, only when what it says changed. */
	async writeBrief(): Promise<void> {
		const p = this.plugin;
		const m = p.settings.morning;
		if (Platform.isMobile || !m.briefOn) return;
		const path = this.briefPath();
		if (!(p.app.vault.getAbstractFileByPath(path.slice(0, path.lastIndexOf("/"))) instanceof TFolder)) return;
		if (this.briefing) return this.laterBrief();
		this.briefing = true;
		try {
			const now = new Date();
			const date = dateOf(now);
			const morning = await this.load(date);
			const day = this.day(date);
			const text = briefNote({ morning, plan: planOf(m, date, "all", day.later), day, src: sourcesOf(p, date), now });
			const io = vaultIO(p.app);
			const before = await io.read(path);
			if (!sameBrief(before, text)) await exclusive(p, () => commitBatch(io, [{ path, before, after: text }]));
			this.briefDay = date;
		} catch (e) {
			// another screen is saving, or the file is being synced: the next change or minute tries again
			console.warn("[MyLogs] 오늘 브리핑", e);
		} finally {
			this.briefing = false;
		}
	}

	/** A note the morning is made of changed. */
	private touched(path: string): void {
		const s = this.plugin.settings;
		if (!path.endsWith(".md") || path === this.briefPath() || path.startsWith(`${this.shelf()}/${ASK_DIR}/`)) return;
		const roots = [s.visionBoardPath, s.pinboardFolder, s.deskCalendarFolder, s.dailyPadFolder, s.projectFoldersFolder, `${cleanFolder(s.shelfPath)}/매일경제 A1`, `${cleanFolder(s.shelfPath)}/LLM Wiki/raw/articles/ai-news`, ...this.plugin.workInbox.roots().map((r) => r.root)];
		if (!roots.some((r) => r && path.startsWith(`${cleanFolder(r)}/`))) return;
		this.laterBrief();
		this.laterRefresh();
	}
	private readonly laterRefresh = debounce(() => void this.overlay?.refresh(), 2500, true);

	// ───────── by itself ─────────

	private busy(now: number): boolean {
		return now - this.lastTyped < WRITING_MS || !!document.querySelector(".modal-container, .mlwf, .prompt");
	}

	tick(): void {
		const now = new Date();
		if (this.briefDay !== dateOf(now)) void this.writeBrief();
		if (this.overlay) return;
		const date = dateOf(now);
		const s = this.plugin.settings;
		const go = autoStart({ settings: s.morning, now, day: s.morningDays[date], visible: document.visibilityState === "visible" && document.hasFocus(), busy: this.busy(now.getTime()), phone: Platform.isPhone });
		if (!go || !planOf(s.morning, date, "all").length) return;
		if (go === "open") return this.open();
		this.change(date, (d) => ({ ...d, shown: true }));
		this.tell(now);
	}

	private tell(now: Date): void {
		const n = new Notice(T.quiet(timeWord(`${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`)), 0);
		const b = n.messageEl.createEl("button", { cls: "mlmo-notice-go", text: T.quietGo, attr: { type: "button" } });
		b.style.marginLeft = "10px";
		b.addEventListener("click", () => this.open());
		this.notice = n;
	}

	watch(): void {
		const p = this.plugin;
		p.registerDomEvent(document, "keydown", (e) => {
			const t = e.target as HTMLElement | null;
			if (t?.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t?.tagName ?? "")) this.lastTyped = Date.now();
		}, { capture: true });
		p.app.workspace.onLayoutReady(() => {
			for (const name of ["create", "modify", "delete"] as const) p.registerEvent(p.app.vault.on(name as "modify", (f) => this.touched(f.path)));
			p.registerEvent(p.app.vault.on("rename", (f, old) => (this.touched(f.path), this.touched(old))));
			// after the other views have drawn themselves
			const first = window.setTimeout(() => this.tick(), 1500);
			p.register(() => window.clearTimeout(first));
			p.registerInterval(window.setInterval(() => this.tick(), 30_000));
			p.registerDomEvent(window, "focus", () => window.setTimeout(() => this.tick(), 600));
		});
		p.register(() => {
			this.notice?.hide();
			this.close();
		});
	}
}

export function registerMorning(plugin: MyLogsPlugin): MorningController {
	const c = new MorningController(plugin);
	plugin.addRibbonIcon("sunrise", T.open, () => c.open());
	plugin.addCommand({ id: "morning-start", name: T.open, icon: "sunrise", callback: () => c.open() });
	const css = document.head.createEl("style", { attr: { id: "mylogs-morning-set-css" } });
	css.textContent = SETTINGS_CSS;
	plugin.register(() => css.remove());
	c.watch();
	return c;
}
