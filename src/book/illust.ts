/** 삽화 — what the 「책 쓰기」 view calls: the buttons, the windows and putting a picture on the paper. */

import { StateEffect, StateField } from "@codemirror/state";
import { FileSystemAdapter, Notice, Platform, requestUrl } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { ampText } from "../studio/amp-ai.ts";
import { headerOf, mimeOf } from "../studio/s3.ts";
import type { BookEditor } from "./editor.ts";
import type { Figure } from "./model.ts";
import { PhotoError, photoProblem } from "./photos.ts";
import { IllustModal, IllustSettingsModal } from "./illust-dialog.ts";
import { addRecord, addRef, findRecord, MAX_REFS } from "./illust-model.ts";
import { type Anchor, findPlace, placePicture, subjectAt, subjectOfLine } from "./illust-place.ts";
import { IllustSession } from "./illust-session.ts";
import { readSettings, updateSettings } from "./illust-store.ts";
import { today } from "./store.ts";

export interface BookSide {
	/** Hub path of the project. */
	project(): string;
	/** Path of the chapter on the paper. */
	path(): string;
	editor(): BookEditor | null;
	/** The writer has to choose between two versions first. */
	locked(): boolean;
	/** Store a picture in private S3; resolves the `s3://` link. */
	store(f: File): Promise<string>;
}

interface Job {
	project: string;
	path: string;
	anchor: Anchor;
	/** Follows the edits while the paper stays open. */
	pin: StateField<number> | null;
	/** Set once uploaded, so a second try does not store it twice. */
	sent?: { bytes: ArrayBuffer; link: string };
}

const folderOf = (project: string) => project.slice(0, project.lastIndexOf("/"));
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export class BookIllust {
	private dialog: IllustModal | null = null;
	private settingsDialog: IllustSettingsModal | null = null;
	private disposed = false;

	constructor(
		private readonly plugin: MyLogsPlugin,
		private readonly side: BookSide,
	) {}

	dispose(): void {
		this.disposed = true;
		this.settingsDialog?.close();
		this.dialog?.close();
	}

	// ─────────── 여는 곳 ───────────

	/** 「삽화」 on the toolbar. */
	fromCursor(): void {
		const state = this.side.editor()?.view?.state;
		if (!state || !this.ready()) return;
		const { subject, anchor } = subjectAt(state);
		this.show(anchor, state.doc.line(anchor.line + 1).from, { subject });
	}

	/** 「삽화 그리기」 on an empty `[그림: …]` place. */
	slotTools(slot: HTMLElement): void {
		const b = slot.createEl("button", { cls: "bk-link", text: "삽화 그리기", attr: { type: "button" } });
		b.addEventListener("click", () => this.fromLine(slot));
	}

	/** Added to the bar over a picture. */
	figureTools(bar: HTMLElement, el: HTMLElement, f: Figure): void {
		const add = (text: string, fn: () => void) => bar.createEl("button", { text, attr: { type: "button" } }).addEventListener("click", fn);
		add("삽화로 바꾸기", () => this.fromLine(el));
		if (f.target.startsWith("s3://")) add("그림 기준 고정", () => void this.pin(f.target));
	}

	private fromLine(el: HTMLElement): void {
		const view = this.side.editor()?.view;
		if (!view || !el.isConnected || !this.ready()) return;
		const pos = view.posAtDOM(el);
		const at = subjectOfLine(view.state, pos);
		if (!at) return;
		this.show(at.anchor, view.state.doc.lineAt(pos).from, { subject: at.subject, wish: at.wish, target: at.target, caption: at.caption });
	}

	private ready(): boolean {
		if (!Platform.isDesktopApp || !(this.plugin.app.vault.adapter instanceof FileSystemAdapter)) {
			new Notice("삽화 그리기는 데스크톱 앱에서만 할 수 있어요.");
			return false;
		}
		if (this.side.locked()) {
			new Notice("먼저 위에서 어느 글을 남길지 골라 주세요.");
			return false;
		}
		if (this.dialog) {
			new Notice("삽화 창이 이미 열려 있어요.");
			return false;
		}
		return true;
	}

	// ─────────── 만들기 ───────────

	private session(folder: string): IllustSession {
		return new IllustSession({
			settings: () => readSettings(this.plugin.app, folder),
			ask: (prompt, o) => ampText(this.plugin, prompt, o),
			generate: async (settings, prompt, signal) => {
				const { generateImage } = await import("./illust-draw.ts");
				return generateImage(this.plugin.settings.higgsfieldPath, settings, prompt, signal, {
					load: async (link) => {
						const blob = await this.plugin.privateImages.load(link);
						return { bytes: await blob.arrayBuffer(), type: blob.type };
					},
				});
			},
			download: async (url) => {
				const r = await requestUrl({ url, throw: false }).catch(() => null);
				if (!r || r.status !== 200) throw new Error("그림을 받아 오지 못했어요. 인터넷 연결을 확인해 주세요.");
				const type = headerOf(r.headers, "content-type").split(";")[0];
				return { bytes: r.arrayBuffer, type: EXT[type] ? type : mimeOf(url.split("?")[0]) };
			},
		});
	}

	private show(anchor: Anchor, pos: number, o: { subject: string; wish?: string; target?: string; caption?: string }): void {
		const view = this.side.editor()?.view;
		if (!view) return;
		const pin = StateField.define<number>({ create: () => pos, update: (p, tr) => (tr.docChanged ? tr.changes.mapPos(p, 1) : p) });
		view.dispatch({ effects: StateEffect.appendConfig.of(pin) });
		const job: Job = { project: this.side.project(), path: this.side.path(), anchor, pin };
		const folder = folderOf(job.project);
		const session = this.session(folder);
		session.subject = o.subject;
		session.wish = o.wish ?? "";
		const open = (step: "wish" | "prompt") => {
			this.dialog = new IllustModal(
				this.plugin.app,
				session,
				{
					settings: () => readSettings(this.plugin.app, folder),
					editSettings: (closed) => this.openSettings(job.project, closed),
					insert: (dialog, caption, atCursor) => this.insert(job, dialog, caption, atCursor),
					closed: (d) => {
						if (this.dialog === d) this.dialog = null;
					},
				},
				{ step, caption: o.caption },
			);
			this.dialog.open();
		};
		if (!o.target) return open("wish");
		// replacing: start from what made the picture, when that was written down
		void readSettings(this.plugin.app, folder)
			.then(async (s) => {
				const made = findRecord(s, o.target!);
				if (made?.prompt) await session.recall(made.prompt, made.proposal);
				if (!this.dialog && !this.disposed) open(made?.prompt ? "prompt" : "wish");
			})
			.catch((e: Error) => new Notice(e.message, 8000));
	}

	private async insert(job: Job, dialog: IllustModal, caption: string, atCursor: boolean): Promise<void> {
		const s = dialog.session;
		const picture = s.picture;
		if (!picture) return;
		const chapter = job.path.slice(job.path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
		const place = () => {
			const view = this.side.editor()?.view;
			if (!view || this.side.project() !== job.project || this.side.path() !== job.path) throw new Error(`「${chapter}」 꼭지를 연 상태에서 넣을 수 있어요.`);
			if (this.side.locked()) throw new Error("먼저 화면 위에서 어느 글을 남길지 골라 주세요.");
			const pos = atCursor ? view.state.selection.main.head : findPlace(view.state, job.anchor, job.pin ? view.state.field(job.pin, false) : undefined);
			if (pos === null) {
				dialog.setProblem("넣을 자리가 없어졌어요. 커서 자리에 넣을 수 있어요.", true);
				throw new Error("넣을 자리가 없어졌어요.");
			}
			return { view, pos };
		};
		place();
		if (job.sent?.bytes !== picture.bytes) job.sent = { bytes: picture.bytes, link: await this.side.store(new File([picture.bytes], `illust.${EXT[picture.type] ?? "png"}`, { type: picture.type })) };
		const link = job.sent.link;
		// closed while uploading: nothing goes into the manuscript
		if (dialog.gone) return;
		const { view, pos } = place();
		const spec = placePicture(view.state, atCursor ? "paragraph" : job.anchor.kind, pos, link, caption);
		if (!spec) throw new Error("넣을 자리를 찾지 못했어요.");
		const record = { kind: s.kind, link, prompt: s.prompt.trim(), proposal: s.chosen.trim(), model: s.model, date: today() };
		dialog.close();
		view.dispatch(spec);
		view.focus();
		await updateSettings(this.plugin.app, folderOf(job.project), (x) => addRecord(x, record)).catch((e: Error) => new Notice(`그림은 넣었어요. 프롬프트는 남기지 못했어요: ${e.message}`, 8000));
	}

	// ─────────── 설정 ───────────

	openSettings(project = this.side.project(), closed?: () => void): void {
		if (this.settingsDialog || !project) return;
		const app = this.plugin.app;
		const folder = folderOf(project);
		this.settingsDialog = new IllustSettingsModal(app, {
			load: () => readSettings(app, folder),
			save: (change) => updateSettings(app, folder, change),
			addRef: async (f) => {
				const why = /^image\/(png|jpeg|webp)$/.test(f.type) ? photoProblem(f) : "기준 그림은 PNG, JPG, WEBP만 돼요";
				if (why) throw new PhotoError(why);
				if ((await readSettings(app, folder)).refs.length >= MAX_REFS) throw new PhotoError(`기준 그림은 ${MAX_REFS}장까지예요.`);
				if (this.side.project() !== project) throw new PhotoError("다른 책이 열려 있어요. 설정 창을 다시 열어 주세요.");
				const link = await this.side.store(f);
				return updateSettings(app, folder, (s) => addRef(s, link));
			},
			picture: async (link) => {
				const blob = await this.plugin.privateImages.load(link);
				const url = URL.createObjectURL(blob);
				window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
				return url;
			},
			closed: () => {
				this.settingsDialog = null;
				closed?.();
			},
		});
		this.settingsDialog.open();
	}

	private async pin(link: string): Promise<void> {
		try {
			await updateSettings(this.plugin.app, folderOf(this.side.project()), (s) => addRef(s, link));
			new Notice("이 그림을 기준으로 고정했어요. 「삽화 설정」에서 뺄 수 있어요.");
		} catch (e) {
			new Notice(e instanceof Error ? e.message : String(e), 8000);
		}
	}
}
