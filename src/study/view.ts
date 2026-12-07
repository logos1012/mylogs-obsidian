/**
 * Study view (`mylogs-study`, 계획 「13. Study」). All behaviour is in `./controller.ts`; this file gives it
 * Obsidian: the vault, icons, file pickers, 루미's engine.
 */

import { ItemView, moment, normalizePath, Platform, requestUrl, setIcon, TFile, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { mountAppNav } from "../ui/nav.ts";
import { z } from "zod";
import { ApiStudyEngine, API_URL } from "./api-engine.ts";
import { loadApiKey } from "./api-key.ts";
import { CHAT_TOOLS, LumiStudyEngine } from "./chat.ts";
import { STUDY_TOOLS } from "../lumi/tools-study.ts";
import { recordingHost } from "../lumi/recorder.ts";
import { StudyController, type ChatEngine, type StudyHost } from "./controller.ts";
import { setFmField } from "./model.ts";
import { obsidianFs } from "./obsidian-fs.ts";
import { readPdf } from "./pdf.ts";
import { STUDY_CSS } from "./style.ts";
import { isS3Ready, putObject, uploadKey } from "../studio/s3.ts";
import { obsidianSend, s3Config } from "../studio/settings.ts";

export const VIEW_TYPE_STUDY = "mylogs-study";

const ACCEPT = ".pdf,.hwpx,.pptx,.xlsx,.docx,.md,.txt,.vtt,.srt";

function pickFiles(accept = ACCEPT): Promise<File[]> {
	return new Promise((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.multiple = true;
		input.accept = accept;
		input.addEventListener("change", () => resolve([...(input.files ?? [])]));
		input.addEventListener("cancel", () => resolve([]));
		input.click();
	});
}

export class StudyView extends ItemView {
	plugin: MyLogsPlugin;
	private ctl: StudyController | null = null;
	private styleEl: HTMLStyleElement | null = null;
	private engine: ChatEngine | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_STUDY;
	}
	/** 「플러그인 렌더 페이지 경로 복사」: 지금 그리는 파일 (src/rendered-path.ts). */
	renderedPaths(): string[] {
		return [this.ctl?.s.nb?.info.hub ?? (this.plugin.settings.studyPath || "13 Study")];
	}

	getDisplayText(): string {
		return "Study";
	}
	getIcon(): string {
		return "graduation-cap";
	}

	/** Open a notebook by folder path (used by the command and by 루미). */
	async openNotebook(path: string): Promise<void> {
		await this.ctl?.openNotebook(path);
	}

	/** Where 루미 cannot run (phone, tablet): the Claude API with this device's key. */
	private apiEngine(): ApiStudyEngine {
		const app = this.app;
		const plugin = this.plugin;
		return new ApiStudyEngine({
			key: () => loadApiKey(app),
			model: () => plugin.settings.studyApiModel,
			post: async (body, key) => {
				const r = await requestUrl({
					url: API_URL,
					method: "POST",
					contentType: "application/json",
					headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
					body: JSON.stringify(body),
					throw: false,
				});
				let json: unknown = null;
				try {
					json = r.json;
				} catch {
					json = null;
				}
				return { status: r.status, json };
			},
			tools: (mode) =>
				STUDY_TOOLS.filter((t) => (mode === "study" ? t.name.startsWith("study_") : CHAT_TOOLS.has(t.name))).map((t) => {
					const schema = z.toJSONSchema(z.object(t.shape)) as Record<string, unknown>;
					delete schema.$schema;
					return {
						name: t.name,
						description: t.description,
						schema,
						run: async (args) => {
							const parsed = z.object(t.shape).safeParse(args);
							if (!parsed.success) throw new Error(`입력이 올바르지 않아요: ${parsed.error.message}`);
							return t.run({ host: recordingHost(app, plugin.settings), today: moment().format("YYYY-MM-DD"), plugin }, parsed.data as Record<string, unknown>);
						},
					};
				}),
		});
	}

	private host(): StudyHost {
		const app = this.app;
		const plugin = this.plugin;
		const fs = obsidianFs(app);
		this.engine = Platform.isDesktopApp && plugin.lumi?.available ? new LumiStudyEngine(plugin) : this.apiEngine();
		return {
			fs,
			root: (plugin.settings.studyPath || "13 Study").replace(/^\/+|\/+$/g, ""),
			today: () => moment().format("YYYY-MM-DD"),
			icon: (el, name) => setIcon(el, name),
			openFile: (path) => {
				const f = app.vault.getAbstractFileByPath(normalizePath(path)) ?? app.metadataCache.getFirstLinkpathDest(path.replace(/\.md$/, ""), "");
				if (f instanceof TFile) {
					if (["md", "pdf", "png", "jpg", "jpeg", "webp", "gif"].includes(f.extension)) void app.workspace.getLeaf("tab").openFile(f);
					else (app as unknown as { openWithDefaultApp?: (p: string) => Promise<void> }).openWithDefaultApp?.(f.path);
				}
			},
			pickFiles: () => pickFiles(),
			pickImages: () => pickFiles("image/png,image/jpeg,image/webp,image/gif"),
			s3Ready: () => isS3Ready(s3Config(plugin)),
			uploadImage: async (data, name, mime, notebook) => {
				const c = s3Config(plugin);
				return putObject(c, obsidianSend, uploadKey({ ...c, prefix: `${c.prefix}/study` }, `${notebook}-${name}`), data, mime);
			},
			fetchHtml: async (url) => (await requestUrl({ url, headers: { "User-Agent": "Mozilla/5.0 (MyLogs Study)" } })).text,
			readPdf,
			searchNotes: (q) => {
				const root = (plugin.settings.studyPath || "13 Study").replace(/^\/+|\/+$/g, "");
				const needle = q.toLowerCase();
				return app.vault
					.getMarkdownFiles()
					.filter((f) => !f.path.startsWith(`${root}/`) && (!needle || f.path.toLowerCase().includes(needle)))
					.sort((a, b) => b.stat.mtime - a.stat.mtime)
					.slice(0, 60)
					.map((f) => ({ path: f.path, name: f.basename }));
			},
			engine: this.engine,
			prefs: {
				get: (k) => (k === "tipClosed" ? (plugin.settings.studyTipClosed ? "1" : undefined) : k === "lastNotebook" ? plugin.settings.studyLast || undefined : k === "ui" ? plugin.settings.studyUi || undefined : k === "lastSource" ? plugin.settings.studyLastSource || undefined : undefined),
				set: (k, v) => {
					if (k === "tipClosed") plugin.settings.studyTipClosed = v === "1";
					else if (k === "lastNotebook") plugin.settings.studyLast = v;
					else if (k === "ui") plugin.settings.studyUi = v;
					else if (k === "lastSource") plugin.settings.studyLastSource = v;
					void plugin.saveSettingsQuiet();
				},
			},
			phone: Platform.isPhone,
			resourceUrl: (p) => {
				const f = app.vault.getAbstractFileByPath(normalizePath(p));
				return f instanceof TFile ? app.vault.getResourcePath(f) : "";
			},
			trash: (p) => fs.trash(p),
			setHubTitle: async (hub, title) => {
				await fs.process(hub, (t) => setFmField(t, "title", title).replace(/^# .*$/m, `# ${title}`));
			},
		};
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("mylogs-study-container");
		this.styleEl = document.head.createEl("style", { attr: { id: "mylogs-study-css" } });
		this.styleEl.textContent = STUDY_CSS;
		mountAppNav(this);
		const root = this.contentEl.createDiv({ cls: "mst" });
		this.ctl = new StudyController(this.host());
		const watch = (path: string) => this.ctl?.vaultChanged(path);
		this.registerEvent(this.app.vault.on("modify", (f) => watch(f.path)));
		this.registerEvent(this.app.vault.on("create", (f) => watch(f.path)));
		this.registerEvent(this.app.vault.on("delete", (f) => watch(f.path)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => (watch(f.path), watch(old))));
		await this.ctl.mount(root);
		// Frontmatter is not indexed yet on a cold start.
		this.app.workspace.onLayoutReady(() => watch(`${this.plugin.settings.studyPath || "13 Study"}/`));
	}

	async onClose(): Promise<void> {
		this.ctl?.unmount();
		this.ctl = null;
		this.engine?.reset();
		this.styleEl?.remove();
		this.contentEl.empty();
	}
}
