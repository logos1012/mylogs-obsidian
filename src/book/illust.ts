/**
 * 삽화 — what the 「책 쓰기」 view calls: the buttons, the side panel's state and putting a picture on
 * the paper. One picture at a time per view; it stays here while other sides or chapters are shown.
 */

import { StateEffect, StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { FileSystemAdapter, Notice, Platform, requestUrl } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { ampText } from "../studio/amp-ai.ts";
import { headerOf, mimeOf } from "../studio/s3.ts";
import type { BookEditor } from "./editor.ts";
import { type Figure, plainLine, slotLabel } from "./model.ts";
import { PhotoCache, PhotoError, photoProblem } from "./photos.ts";
import { IllustFlow, type Place } from "./illust-flow.ts";
import { addRecord, addRef, type ArtSettings, DEFAULT_STYLE, findRecord, isModelId, MAX_REFS, removeRef } from "./illust-model.ts";
import { backButton, type FlowActions, notice, type PlaceView, renderFlow, renderPlace, renderSettings } from "./illust-panel.ts";
import { type Anchor, findPlace, keepingCursor, placePicture, subjectAt, subjectOfLine } from "./illust-place.ts";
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
	/** The 삽화 side is on screen. */
	shown(): boolean;
	show(): void;
	toggle(): void;
	/** Draw the side again (when it is this one) and the mark on the button. */
	redraw(): void;
	/** A side lying over the paper gets out of the way. */
	uncover(): void;
}

type Pin = StateField<number>;

const folderOf = (project: string) => project.slice(0, project.lastIndexOf("/"));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const desktop = (plugin: MyLogsPlugin) => Platform.isDesktopApp && plugin.app.vault.adapter instanceof FileSystemAdapter;
const MOBILE = "삽화 그리기는 데스크톱 앱에서만 할 수 있어요.";

export class BookIllust {
	private flow: IllustFlow<Pin> | null = null;
	/** The 삽화 설정 sub-page, while it is open. */
	private sheet: { project: string; draft: ArtSettings | null; error: string; busy: boolean } | null = null;
	private note = "";
	private clock: number | null = null;
	private placeEl: HTMLElement | null = null;
	/** How far the page on screen was scrolled. */
	private scrolled = { page: "", top: 0 };
	private shot: { bytes: ArrayBuffer; url: string } | null = null;
	private thumbs: PhotoCache;
	private disposed = false;

	constructor(
		private readonly plugin: MyLogsPlugin,
		private readonly side: BookSide,
	) {
		this.thumbs = new PhotoCache(plugin.privateImages);
	}

	/** Something runs or a result waits (the mark on the toolbar button). */
	get pending(): boolean {
		return !!this.flow?.pending;
	}

	/** The view is closing. */
	dispose(): void {
		this.disposed = true;
		this.stopClock();
		this.flow?.session.cancel();
		this.flow?.session.discard();
		this.flow = null;
		this.freeShot();
		this.thumbs.clear();
	}

	// ─────────── 여는 곳 ───────────

	/** 「삽화」 on the toolbar: opens and closes the side like the others. */
	button(): void {
		if (this.side.shown()) return this.side.toggle();
		if (!desktop(this.plugin)) return void new Notice(MOBILE);
		if (!this.flow || this.flow.untouched) this.startAtCursor();
		this.side.show();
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
		if (f.target.startsWith("s3://")) add("그림 기준 고정", () => void this.pinRef(f.target));
	}

	/** True when a new picture may be started; otherwise says why. */
	private free(): boolean {
		if (!desktop(this.plugin)) {
			new Notice(MOBILE);
			return false;
		}
		if (this.side.locked()) {
			new Notice("먼저 위에서 어느 글을 남길지 골라 주세요.");
			return false;
		}
		if (this.flow?.pending) {
			new Notice("먼저 지금 그림을 넣거나 버려 주세요.");
			this.sheet = null;
			this.side.show();
			return false;
		}
		return true;
	}

	private startAtCursor(): void {
		const state = this.side.editor()?.view?.state;
		if (!state || this.flow?.pending) return;
		const { subject, anchor } = subjectAt(state);
		this.start(anchor, state.doc.line(anchor.line + 1).from, { subject });
	}

	private fromLine(el: HTMLElement): void {
		const view = this.side.editor()?.view;
		if (!view || !el.isConnected || !this.free()) return;
		const pos = view.posAtDOM(el);
		const at = subjectOfLine(view.state, pos);
		if (!at) return;
		const flow = this.start(at.anchor, view.state.doc.lineAt(pos).from, { subject: at.subject, wish: at.wish, caption: at.caption });
		this.sheet = null;
		this.side.show();
		if (!flow || !at.target) return;
		// replacing: start from what made the picture, when that was written down
		void readSettings(this.plugin.app, folderOf(flow.project))
			.then(async (s) => {
				const made = findRecord(s, at.target);
				if (!made?.prompt || this.flow !== flow) return;
				await flow.session.recall(made.prompt, made.proposal);
				flow.page = "prompt";
				this.side.redraw();
			})
			.catch(notice);
	}

	/** Remember a line of the paper and follow it through the edits. */
	private placeAt(anchor: Anchor, pos: number): Place<Pin> | null {
		const view = this.side.editor()?.view;
		if (!view) return null;
		const pin = StateField.define<number>({ create: () => pos, update: (p, tr) => (tr.docChanged ? tr.changes.mapPos(p, 1) : p) });
		view.dispatch({ effects: StateEffect.appendConfig.of(pin) });
		return { path: this.side.path(), anchor, pin };
	}

	private start(anchor: Anchor, pos: number, o: { subject: string; wish?: string; caption?: string }): IllustFlow<Pin> | null {
		const place = this.placeAt(anchor, pos);
		if (!place) return null;
		const project = this.side.project();
		const flow: IllustFlow<Pin> = new IllustFlow<Pin>(project, place, this.session(folderOf(project)), o, () => this.flow === flow && this.side.redraw());
		this.flow?.session.cancel();
		this.flow = flow;
		this.note = "";
		return flow;
	}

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

	// ─────────── 옆 칸 ───────────

	private stopClock(): void {
		if (this.clock !== null) window.clearInterval(this.clock);
		this.clock = null;
	}

	private freeShot(): void {
		if (this.shot) URL.revokeObjectURL(this.shot.url);
		this.shot = null;
	}

	render(el: HTMLElement, sideHead: (title: string) => HTMLElement): void {
		this.stopClock();
		this.placeEl = null;
		el.empty();
		const head = sideHead("");
		const title = head.createSpan({ cls: "bk-illust-title", text: this.sheet ? "삽화 설정" : "삽화" });
		head.prepend(title);
		const box = el.createDiv({ cls: "bk-illust" });
		if (this.sheet) this.renderSheet(box, head);
		else if (!this.flow) this.renderIdle(box);
		else if (this.flow.project !== this.side.project()) {
			box.createEl("p", { cls: "bk-illust-muted", text: `「${nameOf(this.flow.project)}」에서 만들던 삽화가 있어요. 그 책을 열면 이어서 할 수 있어요.` });
			box.createEl("button", { text: "버리기", attr: { type: "button" } }).addEventListener("click", () => {
				this.flow?.stop();
				this.flow = null;
				this.side.redraw();
			});
		} else {
			this.clock = renderFlow(this.plugin.app, box, head, this.flow, this.actions(this.flow));
			this.placeEl = box.querySelector<HTMLElement>(".bk-illust-place");
		}
		const page = this.sheet ? "settings" : `${this.flow?.page ?? ""}${this.flow?.waiting ?? ""}`;
		if (this.scrolled.page === page) box.scrollTop = this.scrolled.top;
		else this.scrolled = { page, top: 0 };
		box.addEventListener("scroll", () => (this.scrolled = { page, top: box.scrollTop }));
	}

	/** The paper changed or the cursor moved: only the line about the place (and 넣기) follows. */
	follow(): void {
		const flow = this.flow;
		if (!flow || !this.placeEl?.isConnected) return;
		const a = this.actions(flow);
		renderPlace(this.placeEl, a);
		const insert = this.placeEl.parentElement?.querySelector<HTMLButtonElement>(".bk-illust-foot button.mod-cta");
		if (insert && flow.page === "result" && !flow.waiting && !flow.session.unfetched) insert.disabled = !a.placeView().ok;
	}

	private renderIdle(box: HTMLElement): void {
		if (this.note) box.createEl("p", { cls: "bk-illust-muted", text: this.note, attr: { role: "status" } });
		if (!desktop(this.plugin)) return void box.createEl("p", { cls: "bk-illust-muted", text: MOBILE });
		box.createEl("p", { cls: "bk-illust-muted", text: "커서가 있는 문단이나 고른 글로 삽화를 만들어요." });
		const row = box.createDiv({ cls: "bk-illust-foot" });
		const settings = row.createEl("button", { text: "삽화 설정", attr: { type: "button" } });
		settings.addEventListener("click", () => this.openSettings());
		const start = row.createEl("button", { text: "이 문단으로 시작", cls: "mod-cta", attr: { type: "button" } });
		start.addEventListener("mousedown", (e) => e.preventDefault());
		start.addEventListener("click", () => {
			if (!this.free()) return;
			this.startAtCursor();
			this.side.redraw();
		});
	}

	/** Where the flow's picture goes now, on this paper; null when it has to be picked again. */
	private locate(flow: IllustFlow<Pin>): number | null {
		const view = this.side.editor()?.view;
		const { place } = flow;
		if (!view || this.side.path() !== place.path) return null;
		return findPlace(view.state, place.anchor, place.pin ? view.state.field(place.pin, false) : undefined);
	}

	private placeView(flow: IllustFlow<Pin>): PlaceView {
		const { anchor, path } = flow.place;
		if (this.side.path() !== path) return { ok: false, text: `「${nameOf(path)}」 꼭지에 넣으려던 그림이에요. 그 꼭지를 열거나 자리를 다시 골라 주세요.`, move: "이 꼭지의 커서 문단으로" };
		if (this.locate(flow) === null) return { ok: false, text: "넣을 자리가 바뀌었어요. 넣을 문단에 커서를 두고 다시 골라 주세요.", move: "커서 문단으로 고르기" };
		const words = anchor.kind === "slot" ? (slotLabel(anchor.text) ?? "") : anchor.kind === "paragraph" ? plainLine(anchor.text.replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, "")) : "";
		const short = [...words].length > 18 ? `${[...words].slice(0, 18).join("")}…` : words;
		const text =
			anchor.kind === "figure" ? "이 그림을 바꿔요." : anchor.kind === "slot" ? `빈 그림 칸${short ? ` 「${short}」` : ""}에 들어가요.` : short ? `「${short}」 문단 아래에 들어가요.` : "이 문단 아래에 들어가요.";
		return { ok: true, text, move: "커서 문단으로 바꾸기" };
	}

	private retarget(flow: IllustFlow<Pin>): void {
		const state = this.side.editor()?.view?.state;
		if (!state) return;
		const { anchor } = subjectAt(state);
		const place = this.placeAt(anchor, state.doc.line(anchor.line + 1).from);
		if (!place) return;
		flow.place = place;
		flow.problem = "";
		this.side.redraw();
	}

	private preview(flow: IllustFlow<Pin>): string {
		const pic = flow.session.picture!;
		if (this.shot?.bytes !== pic.bytes) {
			this.freeShot();
			this.shot = { bytes: pic.bytes, url: URL.createObjectURL(new Blob([pic.bytes], { type: pic.type })) };
		}
		return this.shot.url;
	}

	private actions(flow: IllustFlow<Pin>): FlowActions {
		const s = flow.session;
		/** Failures show in the panel; when it is not on screen, also as a notice. */
		const told = (ok: boolean) => {
			if (!ok && flow.problem && !this.side.shown()) new Notice(flow.problem, 8000);
			return ok && this.flow === flow;
		};
		const drawn = (ok: boolean) => {
			if (!told(ok)) return;
			flow.arrived();
			if (!this.side.shown()) new Notice("삽화를 다 그렸어요. 「삽화」를 눌러 확인해 주세요.", 8000);
		};
		return {
			settings: () => readSettings(this.plugin.app, folderOf(flow.project)),
			openSettings: () => this.openSettings(),
			propose: () =>
				void flow.run("ask", () => s.propose(flow.request)).then((ok) => {
					if (!told(ok)) return;
					flow.request = "";
					this.side.redraw();
				}),
			writePrompt: () =>
				void flow.run("ask", () => s.writePrompt()).then((ok) => {
					if (!told(ok)) return;
					flow.page = "prompt";
					this.side.redraw();
				}),
			draw: () => void flow.run("draw", () => s.draw()).then(drawn),
			fetch: () => void flow.run("fetch", () => s.fetchResult()).then(drawn),
			insert: () => void flow.run("insert", () => this.insert(flow)).then(told),
			restart: () => {
				if (!this.free()) return;
				this.startAtCursor();
				this.side.redraw();
			},
			retarget: () => this.retarget(flow),
			showPlace: () => {
				const pos = this.locate(flow);
				if (pos !== null) this.side.editor()?.view?.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
			},
			placeView: () => this.placeView(flow),
			preview: () => this.preview(flow),
			redraw: () => this.side.redraw(),
		};
	}

	// ─────────── 넣기 ───────────

	private async insert(flow: IllustFlow<Pin>): Promise<boolean> {
		const s = flow.session;
		const picture = s.picture;
		if (!picture) return false;
		const place = () => {
			const view = this.side.editor()?.view;
			if (this.side.locked()) throw new Error("먼저 화면 위에서 어느 글을 남길지 골라 주세요.");
			const pos = this.side.project() === flow.project ? this.locate(flow) : null;
			if (!view || pos === null) throw new Error("넣을 자리를 다시 골라 주세요. 그림은 그대로 있어요.");
			return { view, pos };
		};
		place();
		if (flow.sent?.bytes !== picture.bytes) flow.sent = { bytes: picture.bytes, link: await this.side.store(new File([picture.bytes], `illust.${EXT[picture.type] ?? "png"}`, { type: picture.type })) };
		const link = flow.sent.link;
		// the writer may be in the middle of a syllable on the paper
		for (let i = 0; this.side.editor()?.composing && i < 50; i++) await sleep(100);
		if (this.disposed || this.flow !== flow) return false;
		const { view, pos } = place();
		const spec = placePicture(view.state, flow.place.anchor.kind, pos, link, flow.caption);
		if (!spec) throw new Error("넣을 자리를 다시 골라 주세요. 그림은 그대로 있어요.");
		const record = { kind: s.kind, link, prompt: s.prompt.trim(), proposal: s.chosen.trim(), model: s.model, date: today() };
		view.dispatch(keepingCursor(view.state, spec, pos));
		this.flow = null;
		this.freeShot();
		this.note = "원고에 넣었어요.";
		this.side.redraw();
		this.side.uncover();
		await updateSettings(this.plugin.app, folderOf(flow.project), (x) => addRecord(x, record)).catch((e: Error) => new Notice(`그림은 넣었어요. 프롬프트는 남기지 못했어요: ${e.message}`, 8000));
		return true;
	}

	// ─────────── 설정 ───────────

	/** 「삽화 설정」: a page of the same side. */
	openSettings(): void {
		const project = this.side.project();
		if (!project) return;
		const sheet: NonNullable<BookIllust["sheet"]> = { project, draft: null, error: "", busy: false };
		this.sheet = sheet;
		this.side.show();
		void readSettings(this.plugin.app, folderOf(project))
			.then(
				(s) => (sheet.draft = s),
				(e: Error) => (sheet.error = e.message),
			)
			.then(() => this.sheet === sheet && this.side.redraw());
	}

	/** Save what was typed and go back to the steps. */
	private async closeSettings(): Promise<void> {
		const sheet = this.sheet;
		if (!sheet) return;
		const d = sheet.draft;
		if (d) {
			if (!isModelId(d.model)) return void new Notice("모델 이름을 확인해 주세요.");
			try {
				await updateSettings(this.plugin.app, folderOf(sheet.project), (s) => ({ ...s, style: d.style.trim() || DEFAULT_STYLE, notes: d.notes.trim(), model: d.model, aspect: d.aspect }));
			} catch (e) {
				return void notice(e);
			}
		}
		if (this.sheet !== sheet) return;
		this.sheet = null;
		const flow = this.flow;
		if (flow?.project === sheet.project) await flow.session.refresh().catch(notice);
		this.side.redraw();
	}

	private renderSheet(box: HTMLElement, head: HTMLElement): void {
		const sheet = this.sheet!;
		// another book is open now: what was typed belongs to the old one
		if (sheet.project !== this.side.project()) {
			this.sheet = null;
			return this.openSettings();
		}
		backButton(head, "돌아가기", () => void this.closeSettings());
		if (sheet.error) return void box.createEl("p", { cls: "bk-illust-warn", text: sheet.error });
		if (!sheet.draft) return void box.createEl("p", { cls: "bk-illust-muted", text: "불러오는 중" });
		const folder = folderOf(sheet.project);
		const app = this.plugin.app;
		const refs = (s: ArtSettings) => (sheet.draft = { ...sheet.draft!, refs: s.refs });
		const redraw = () => this.sheet === sheet && this.side.redraw();
		renderSettings(box, {
			draft: sheet.draft,
			busy: sheet.busy,
			add: (files) => {
				if (sheet.busy) return;
				sheet.busy = true;
				redraw();
				void (async () => {
					try {
						for (const f of files) {
							const why = /^image\/(png|jpeg|webp)$/.test(f.type) ? photoProblem(f) : "기준 그림은 PNG, JPG, WEBP만 돼요";
							if (why) throw new PhotoError(why);
							if ((await readSettings(app, folder)).refs.length >= MAX_REFS) throw new PhotoError(`기준 그림은 ${MAX_REFS}장까지예요.`);
							if (this.side.project() !== sheet.project) throw new PhotoError("다른 책이 열려 있어요. 설정을 다시 열어 주세요.");
							const link = await this.side.store(f);
							refs(await updateSettings(app, folder, (s) => addRef(s, link)));
						}
					} catch (e) {
						notice(e);
					} finally {
						sheet.busy = false;
						redraw();
					}
				})();
			},
			remove: (link) =>
				void updateSettings(app, folder, (s) => removeRef(s, link)).then((s) => {
					refs(s);
					redraw();
				}, notice),
			picture: async (link) => (await this.thumbs.get(link)).url,
			save: () => void this.closeSettings(),
		});
	}

	private async pinRef(link: string): Promise<void> {
		try {
			const s = await updateSettings(this.plugin.app, folderOf(this.side.project()), (x) => addRef(x, link));
			if (this.sheet?.draft) this.sheet.draft.refs = s.refs;
			new Notice("이 그림을 기준으로 고정했어요. 「삽화 설정」에서 뺄 수 있어요.");
			this.side.redraw();
		} catch (e) {
			notice(e);
		}
	}
}
