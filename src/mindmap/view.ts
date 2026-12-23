/**
 * A markdown file with `type: mindmap` shown as a mind map. The file stays plain markdown
 * (H1 = center, nested list = branches), so it reads fine anywhere else.
 */

import { type Menu, Notice, setIcon, TextFileView, type TFile, type ViewStateResult, type WorkspaceLeaf, normalizePath } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { MindmapEditor } from "./editor.ts";
import { type Layout, newMindmapText } from "./model.ts";
import type { FlywheelElement } from "../flywheel/model.ts";
import { writingElement } from "../writing/store.ts";
import { focusBackgroundUrl } from "../writing/focus-env.ts";
import { clock, secondsLeft } from "../writing/prompt-model.ts";
import { bell } from "../writing/bell.ts";

export const VIEW_TYPE_MINDMAP = "mylogs-mindmap";

/** Where 「← 돌아가기」 goes: the screen the map was opened from (글쓰기 서재, a 작품). */
export interface MindmapBack {
	label: string;
	type: string;
	state: Record<string, unknown>;
	/** 글쓰기 주제의 준비 시간: the clock keeps running in the toolbar while the map is drawn. */
	timer?: { label: string; start: string; limit: number };
}

/** Leaves the user switched to markdown (path they did it for). */
export const markdownOptOut = new WeakMap<WorkspaceLeaf, string>();

export class MindmapView extends TextFileView {
	private editor: MindmapEditor | null = null;
	private back: MindmapBack | null = null;
	/** The 글쓰기 element: its `99 작업실/배경/` holds the 설원 · 별밤 · 비 pictures. */
	private element: FlywheelElement | null = null;
	private clockEl: HTMLElement | null = null;
	private lastLeft: number | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: MyLogsPlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE_MINDMAP;
	}

	getDisplayText(): string {
		return this.file?.basename ?? "마인드맵";
	}

	getIcon(): string {
		return "git-fork";
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("mlmm-view");
		this.addAction("file-text", "마크다운으로 보기", () => void this.asMarkdown());
		// music plays while this tab is the one in use
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf && leaf !== this.leaf && leaf.getRoot() === this.leaf.getRoot()) this.editor?.sleep();
			}),
		);
		this.registerInterval(window.setInterval(() => this.tick(), 1000));
		void writingElement(this.plugin)
			.then((e) => {
				this.element = e;
				this.editor?.refreshBackground();
			})
			.catch(() => undefined);
	}

	/** The 준비 clock (when opened from a 글쓰기 주제): rings once when time is up, then counts the overtime. */
	private tick(): void {
		const t = this.back?.timer;
		const el = this.clockEl;
		if (!t || !el || !el.isConnected) return;
		const left = secondsLeft(t.start, t.limit, Date.now());
		el.setText(`${t.label} ${clock(left)}`);
		el.toggleClass("is-over", left < 0);
		el.toggleClass("is-near", left >= 0 && left <= 60);
		if (this.lastLeft !== null && this.lastLeft > 0 && left <= 0) {
			bell();
			new Notice(`${t.label} 시간이 끝났어요. 이제 써 볼까요?`);
		}
		this.lastLeft = left;
	}

	async onClose(): Promise<void> {
		this.editor?.destroy();
		this.editor = null;
	}

	onPaneMenu(menu: Menu, source: string): void {
		menu.addItem((i) =>
			i
				.setTitle("마크다운으로 보기")
				.setIcon("file-text")
				.setSection("pane")
				.onClick(() => void this.asMarkdown()),
		);
		super.onPaneMenu(menu, source);
	}

	private async asMarkdown(): Promise<void> {
		const file = this.file;
		if (!file) return;
		this.editor?.flush();
		await this.save();
		markdownOptOut.set(this.leaf, file.path);
		await this.leaf.setViewState({ type: "markdown", state: { file: file.path }, active: true });
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), ...(this.back ? { back: this.back } : {}) };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const b = (state as { back?: MindmapBack } | null)?.back;
		this.back = b && typeof b.type === "string" && typeof b.label === "string" ? b : null;
		const t = this.back?.timer;
		if (t && (typeof t.start !== "string" || typeof t.limit !== "number" || typeof t.label !== "string")) delete this.back!.timer;
		this.lastLeft = null;
		await super.setState(state, result);
	}

	private async goBack(): Promise<void> {
		const b = this.back;
		if (!b) return;
		this.editor?.flush();
		await this.save();
		await this.leaf.setViewState({ type: b.type, state: b.state, active: true });
	}

	getViewData(): string {
		return this.editor?.lastText ?? this.data;
	}

	setViewData(data: string, clear: boolean): void {
		this.data = data;
		if (clear || !this.editor) {
			this.editor?.destroy();
			this.editor = new MindmapEditor(
				{
					app: this.app,
					fallbackTitle: () => this.file?.basename ?? "중심 주제",
					backgroundUrl: (t) => focusBackgroundUrl(this.app, this.element, t),
					sound: true,
					changed: (text) => {
						this.data = text;
						this.requestSave();
					},
					toolbarStart: (bar) => {
						if (!this.back) return;
						const b = bar.createEl("button", { cls: "mlmm-back", attr: { type: "button" } });
						setIcon(b.createSpan({ cls: "mlmm-ic" }), "arrow-left");
						b.appendText(this.back.label);
						b.addEventListener("click", () => void this.goBack());
						if (this.back.timer) {
							this.clockEl = bar.createSpan({ cls: "mlmm-clock" });
							this.tick();
						}
					},
					moreMenu: (m) => {
						m.addItem((i) => i.setTitle("마크다운으로 보기").setIcon("file-text").onClick(() => void this.asMarkdown()));
					},
				},
				this.contentEl,
			);
		}
		this.editor.load(data);
	}

	clear(): void {
		this.editor?.destroy();
		this.editor = null;
	}

	async onUnloadFile(file: TFile): Promise<void> {
		this.editor?.flush();
		await super.onUnloadFile(file);
	}
}

/** Create a mind map note in `folder` and open it. */
export async function createMindmap(
	plugin: MyLogsPlugin,
	folder: string,
	title = "새 마인드맵",
	opts: { layout?: Layout; leaf?: WorkspaceLeaf; back?: MindmapBack; open?: boolean } = {},
): Promise<TFile | null> {
	const { layout = "side", leaf, back, open = true } = opts;
	const app = plugin.app;
	const dir = normalizePath(folder || "/");
	if (dir !== "/" && !app.vault.getAbstractFileByPath(dir)) await app.vault.createFolder(dir).catch(() => undefined);
	const base = title.replace(/[\\/:*?"<>|#^[\]]/g, " ").trim() || "새 마인드맵";
	let name = base;
	for (let n = 2; app.vault.getAbstractFileByPath(normalizePath(`${dir === "/" ? "" : dir + "/"}${name}.md`)); n++) name = `${base} ${n}`;
	const path = normalizePath(`${dir === "/" ? "" : dir + "/"}${name}.md`);
	try {
		const file = await app.vault.create(path, newMindmapText(title.trim() || name, new Date(), layout));
		if (open) await openMindmap(plugin, file.path, leaf, back);
		return file;
	} catch (e) {
		new Notice(`마인드맵을 만들지 못했어요: ${(e as Error).message}`);
		return null;
	}
}

/** Open `path` as a mind map (in `leaf`, else a new tab). */
export async function openMindmap(plugin: MyLogsPlugin, path: string, leaf?: WorkspaceLeaf, back?: MindmapBack): Promise<void> {
	const l = leaf ?? plugin.app.workspace.getLeaf("tab");
	await l.setViewState({ type: VIEW_TYPE_MINDMAP, state: { file: path, ...(back ? { back } : {}) }, active: true });
	await plugin.app.workspace.revealLeaf(l);
}
