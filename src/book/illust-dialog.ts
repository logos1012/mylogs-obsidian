/** 삽화 — the two windows: making a picture, and the book's shared look. */

import { type App, Modal, Notice, Scope } from "obsidian";
import { ART_KINDS, type ArtSettings, ASPECTS, creditNote, DEFAULT_STYLE, isModelId, MAX_REFS, MODELS, removeRef } from "./illust-model.ts";
import type { IllustSession } from "./illust-session.ts";

export interface IllustDialogHost {
	settings(): Promise<ArtSettings>;
	editSettings(closed: () => void): void;
	/** Upload and put the picture in the manuscript, then close the window. Throws with the reason. */
	insert(dialog: IllustModal, caption: string, atCursor: boolean): Promise<void>;
	closed(dialog: IllustModal): void;
}

type Step = "wish" | "prompt";

const button = (parent: HTMLElement, text: string, fn: () => void, cta = false) => {
	const b = parent.createEl("button", { text, cls: cta ? "mod-cta" : "", attr: { type: "button" } });
	b.addEventListener("click", fn);
	return b;
};

const area = (parent: HTMLElement, label: string, value: string, rows: number, changed: (v: string) => void, placeholder = "") => {
	parent.createEl("label", { text: label });
	const t = parent.createEl("textarea", { attr: { rows: String(rows), "aria-label": label, placeholder } });
	t.value = value;
	t.addEventListener("input", () => changed(t.value));
	return t;
};

type Waiting = "ask" | "draw" | "fetch" | "insert";
const WAITING: Record<Waiting, string> = { ask: "생각하는 중이에요.", draw: "그리는 중이에요.", fetch: "그림을 받는 중이에요.", insert: "원고에 넣는 중이에요." };

export class IllustModal extends Modal {
	readonly session: IllustSession;
	private readonly host: IllustDialogHost;
	private step: Step;
	private waiting: "" | Waiting = "";
	/** Drawn while the writer was typing: stay in the corner until asked. */
	private held = false;
	private problem = "";
	/** The place was not found: offer the cursor instead. */
	private lost = false;
	private request = "";
	caption: string;
	private preview = "";
	private since = 0;
	private clock: number | null = null;
	gone = false;

	constructor(app: App, session: IllustSession, host: IllustDialogHost, o: { step?: Step; caption?: string } = {}) {
		super(app);
		this.session = session;
		this.host = host;
		this.step = o.step ?? "wish";
		this.caption = o.caption ?? "";
		// Obsidian's own Escape would close the window from anywhere and stop a job already paid for
		this.scope = new Scope(app.scope);
		this.scope.register([], "Escape", (e) => {
			if (e.isComposing || this.waiting || this.session.picture || this.session.unfetched || !this.modalEl.contains(this.modalEl.ownerDocument.activeElement)) return true;
			this.close();
			return false;
		});
	}

	onOpen(): void {
		this.containerEl.addClass("mylogs-illust");
		this.titleEl.setText(`${ART_KINDS[this.session.kind].label} 만들기`);
		this.render();
	}

	onClose(): void {
		this.gone = true;
		this.session.cancel();
		this.session.discard();
		this.stopClock();
		this.freePreview();
		this.contentEl.empty();
		this.host.closed(this);
	}

	setProblem(text: string, lost = false): void {
		this.problem = text;
		this.lost = lost;
	}

	private freePreview(): void {
		if (this.preview) URL.revokeObjectURL(this.preview);
		this.preview = "";
	}

	private stopClock(): void {
		if (this.clock !== null) window.clearInterval(this.clock);
		this.clock = null;
	}

	/** One slow thing with the window saying so; its answer is dropped when the window is gone. */
	private async wait(kind: Waiting, work: () => Promise<unknown>): Promise<boolean> {
		if (this.waiting) return false;
		this.waiting = kind;
		this.problem = "";
		this.lost = false;
		this.since = Date.now();
		this.render();
		try {
			const ok = await work();
			return ok !== false;
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);
			if (this.gone) new Notice(message, 8000);
			else if (!this.problem) this.problem = message;
			return false;
		} finally {
			this.waiting = "";
			if (!this.gone) this.render();
		}
	}

	private stop(): void {
		this.session.cancel();
		this.waiting = "";
		this.render();
	}

	private render(): void {
		const el = this.contentEl;
		el.empty();
		this.stopClock();
		// while a picture is being drawn the window steps aside and the paper stays usable
		this.containerEl.toggleClass("is-float", this.waiting === "draw" || this.held);
		// a paid result is not lost to a click beside the window
		this.containerEl.toggleClass("is-keep", !!this.session.picture || this.session.unfetched);
		if (this.waiting) return this.renderWaiting(el);
		if (this.held) return this.renderHeld(el);
		if (this.problem) el.createEl("p", { cls: "mylogs-illust-warn", text: this.problem, attr: { role: "alert" } });
		if (this.session.picture) return this.renderResult(el);
		if (this.session.unfetched) return this.renderUnfetched(el);
		if (this.step === "prompt") return void this.renderPrompt(el);
		this.renderWish(el);
	}

	private renderWaiting(el: HTMLElement): void {
		const text = WAITING[this.waiting as Waiting];
		const row = el.createDiv({ cls: "mylogs-illust-wait", attr: { role: "status" } });
		row.createDiv({ cls: "mylogs-illust-spin" });
		row.createSpan({ text });
		const time = row.createSpan({ cls: "mylogs-illust-muted" });
		const tick = () => time.setText(`${Math.round((Date.now() - this.since) / 1000)}초`);
		tick();
		this.clock = window.setInterval(tick, 1000);
		if (this.waiting === "insert") return;
		if (this.waiting === "draw") el.createEl("p", { cls: "mylogs-illust-muted", text: "그동안 글을 계속 써도 돼요. 창을 닫으면 그만둬요. 이미 시작한 그림의 크레딧은 빠질 수 있어요." });
		button(el.createDiv({ cls: "mylogs-illust-foot" }), "멈추기", () => this.stop());
	}

	private renderHeld(el: HTMLElement): void {
		el.createEl("p", { text: "삽화를 다 그렸어요.", attr: { role: "status" } });
		button(
			el.createDiv({ cls: "mylogs-illust-foot" }),
			"보기",
			() => {
				this.held = false;
				this.render();
			},
			true,
		);
	}

	private renderWish(el: HTMLElement): void {
		const s = this.session;
		area(el, "어느 대목을 그릴까요?", s.subject, 4, (v) => (s.subject = v), "그림에 담을 글을 적어 주세요");
		el.createEl("label", { text: "어떤 그림이면 좋을지 (안 적어도 돼요)" });
		const wish = el.createEl("input", { attr: { type: "text", "aria-label": "어떤 그림이면 좋을지" } });
		wish.value = s.wish;
		wish.addEventListener("input", () => (s.wish = wish.value));

		if (s.proposals.length) {
			el.createEl("label", { text: "하나를 골라 주세요" });
			const list = el.createDiv({ cls: "mylogs-illust-list" });
			let chosen: HTMLTextAreaElement;
			for (const p of s.proposals) {
				const b = button(list, p, () => {
					s.chosen = p;
					chosen.value = p;
					list.querySelectorAll("button").forEach((x) => x.toggleClass("is-on", x === b));
				});
				b.toggleClass("is-on", s.chosen === p);
			}
			chosen = area(el, "고른 제안 (고쳐도 돼요)", s.chosen, 3, (v) => (s.chosen = v));
			el.createEl("label", { text: "바꾸고 싶은 점" });
			const req = el.createEl("input", { attr: { type: "text", placeholder: "예: 더 단순하게, 인물은 한 명만", "aria-label": "바꾸고 싶은 점" } });
			req.value = this.request;
			req.addEventListener("input", () => (this.request = req.value));
		}

		el.createEl("p", { cls: "mylogs-illust-muted", text: "글은 내 AI(Claude Code 또는 Codex)로, 프롬프트와 기준 그림은 Higgsfield로 보내요." });
		const foot = el.createDiv({ cls: "mylogs-illust-foot" });
		button(foot, "삽화 설정", () => this.host.editSettings(() => void this.settingsChanged()));
		foot.createDiv({ cls: "mylogs-illust-gap" });
		if (s.prompt) button(foot, "프롬프트 보기", () => this.go("prompt"));
		button(
			foot,
			s.proposals.length ? "다시 제안 받기" : "제안 받기",
			() =>
				void this.wait("ask", () => s.propose(this.request)).then((ok) => {
					if (!ok || this.gone) return;
					this.request = "";
					this.render();
				}),
			!s.proposals.length,
		);
		if (s.proposals.length)
			button(
				foot,
				"프롬프트 만들기",
				() =>
					void this.wait("ask", () => s.writePrompt()).then((ok) => {
						if (ok && !this.gone) this.go("prompt");
					}),
				true,
			);
	}

	private async settingsChanged(): Promise<void> {
		await this.session.refresh().catch((e: Error) => (this.problem = e.message));
		if (!this.gone) this.render();
	}

	private go(step: Step): void {
		this.step = step;
		this.problem = "";
		this.render();
	}

	private async renderPrompt(el: HTMLElement): Promise<void> {
		const s = this.session;
		area(el, "프롬프트 (고쳐도 돼요)", s.prompt, 9, (v) => (s.prompt = v));
		const note = el.createEl("p", { cls: "mylogs-illust-muted" });
		const foot = el.createDiv({ cls: "mylogs-illust-foot" });
		button(foot, "삽화 설정", () => this.host.editSettings(() => void this.settingsChanged()));
		foot.createDiv({ cls: "mylogs-illust-gap" });
		button(foot, "제안으로", () => this.go("wish"));
		const draw = button(foot, "그리기", () => void this.drawNow(), true);
		try {
			const set = await this.host.settings();
			note.setText(`보내는 것: 위 프롬프트와 기준 그림 ${set.refs.length}장. ${creditNote(set.model)}`);
		} catch (e) {
			draw.disabled = true;
			note.setText(e instanceof Error ? e.message : String(e));
		}
	}

	private async drawNow(): Promise<void> {
		if (!(await this.wait("draw", () => this.session.draw())) || this.gone) return;
		if (!this.caption) this.caption = this.session.chosen.trim();
		this.held = !!this.modalEl.ownerDocument.activeElement?.closest(".cm-editor");
		this.render();
	}

	private renderUnfetched(el: HTMLElement): void {
		el.createEl("p", { text: "그림은 그렸는데 아직 받아 오지 못했어요." });
		const foot = el.createDiv({ cls: "mylogs-illust-foot" });
		button(foot, "버리기", () => this.close());
		button(
			foot,
			"다시 받기",
			() =>
				void this.wait("fetch", () => this.session.fetchResult()),
			true,
		);
	}

	private renderResult(el: HTMLElement): void {
		const pic = this.session.picture!;
		this.freePreview();
		this.preview = URL.createObjectURL(new Blob([pic.bytes], { type: pic.type }));
		el.createEl("img", { cls: "mylogs-illust-preview", attr: { src: this.preview, alt: this.caption } });
		area(el, "설명글", this.caption, 2, (v) => (this.caption = v));
		const foot = el.createDiv({ cls: "mylogs-illust-foot" });
		button(foot, "버리기", () => this.close());
		foot.createDiv({ cls: "mylogs-illust-gap" });
		button(foot, "프롬프트 고치기", () => {
			this.session.discard();
			this.go("prompt");
		});
		button(foot, "다시 그리기", () => void this.drawNow()).title = "같은 프롬프트로 한 장 더. 크레딧이 또 들어요";
		if (this.lost) button(foot, "커서 자리에 넣기", () => void this.wait("insert", () => this.host.insert(this, this.caption, true)));
		button(foot, "원고에 넣기", () => void this.wait("insert", () => this.host.insert(this, this.caption, false)), true);
	}
}

export interface SettingsDialogHost {
	load(): Promise<ArtSettings>;
	save(change: (s: ArtSettings) => ArtSettings): Promise<ArtSettings>;
	/** Store a reference picture and add it. */
	addRef(f: File): Promise<ArtSettings>;
	picture(link: string): Promise<string>;
	closed(): void;
}

const REF_TYPES = "image/png,image/jpeg,image/webp";

/** 「삽화 설정」: the look every picture of this book shares. */
export class IllustSettingsModal extends Modal {
	private readonly host: SettingsDialogHost;
	private draft: ArtSettings | null = null;
	private busy = false;

	constructor(app: App, host: SettingsDialogHost) {
		super(app);
		this.host = host;
	}

	onOpen(): void {
		this.containerEl.addClass("mylogs-illust");
		this.titleEl.setText("삽화 설정");
		this.modalEl.addEventListener("paste", (e) => {
			const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
			if (!files.length) return;
			e.preventDefault();
			void this.add(files);
		});
		void this.host.load().then(
			(s) => {
				this.draft = s;
				this.render();
			},
			(e: Error) => this.contentEl.createEl("p", { cls: "mylogs-illust-warn", text: e.message }),
		);
	}

	onClose(): void {
		this.contentEl.empty();
		this.host.closed();
	}

	private async add(files: File[]): Promise<void> {
		if (this.busy || !this.draft) return;
		this.busy = true;
		this.render();
		try {
			for (const f of files) this.draft = { ...this.draft, refs: (await this.host.addRef(f)).refs };
		} catch (e) {
			new Notice(e instanceof Error ? e.message : String(e), 8000);
		} finally {
			this.busy = false;
			this.render();
		}
	}

	private render(): void {
		const el = this.contentEl;
		const d = this.draft!;
		el.empty();
		const style = area(el, "그림 톤", d.style, 5, (v) => (d.style = v));
		button(el.createDiv({ cls: "mylogs-illust-foot" }), "처음 톤으로", () => {
			d.style = style.value = DEFAULT_STYLE;
		});
		area(el, "항상 넣거나 뺄 것 (안 적어도 돼요)", d.notes, 2, (v) => (d.notes = v), "예: 주인공은 안경 쓴 사람. 배경은 비워 두기");

		el.createEl("label", { text: `기준 그림 (${d.refs.length} / ${MAX_REFS})` });
		const refs = el.createDiv({ cls: "mylogs-illust-refs" });
		for (const link of d.refs) {
			const box = refs.createDiv({ cls: "mylogs-illust-ref" });
			const img = box.createEl("img", { attr: { alt: "기준 그림" } });
			this.host.picture(link).then(
				(src) => (img.src = src),
				(e: Error) => (img.alt = e.message),
			);
			button(box, "빼기", () => {
				void this.host.save((s) => removeRef(s, link)).then(
					(s) => {
						d.refs = s.refs;
						this.render();
					},
					(e: Error) => new Notice(e.message, 8000),
				);
			});
		}
		if (this.busy) refs.createDiv({ cls: "mylogs-illust-muted", text: "올리는 중" });
		else if (d.refs.length < MAX_REFS) {
			const pick = button(refs, "파일 고르기", () => {
				const input = createEl("input", { attr: { type: "file", accept: REF_TYPES } });
				input.addEventListener("change", () => input.files?.[0] && void this.add([input.files[0]]));
				input.click();
			});
			pick.title = "그림을 복사해서 이 창에 붙여넣어도 돼요";
		}
		el.createEl("p", { cls: "mylogs-illust-muted", text: "기준 그림은 S3에 저장하고, 그릴 때마다 Higgsfield로 보내요. 복사한 그림은 여기에 붙여넣어도 돼요." });

		el.createEl("label", { text: "모델" });
		const model = el.createEl("select", { cls: "dropdown", attr: { "aria-label": "모델" } });
		for (const m of MODELS) model.createEl("option", { value: m.id, text: `${m.label}, ${m.credits}` });
		model.createEl("option", { value: "", text: "직접 입력" });
		const own = el.createEl("input", { attr: { type: "text", placeholder: "Higgsfield 모델 이름", "aria-label": "모델 이름 직접 입력" } });
		const known = MODELS.some((m) => m.id === d.model);
		model.value = known ? d.model : "";
		own.value = known ? "" : d.model;
		own.toggle(!known);
		model.addEventListener("change", () => {
			d.model = model.value || own.value.trim();
			own.toggle(!model.value);
		});
		own.addEventListener("input", () => (d.model = own.value.trim()));

		el.createEl("label", { text: "그림 비율" });
		const aspect = el.createEl("select", { cls: "dropdown", attr: { "aria-label": "그림 비율" } });
		for (const [value, text] of ASPECTS) aspect.createEl("option", { value, text });
		aspect.value = d.aspect;
		aspect.addEventListener("change", () => (d.aspect = aspect.value));

		const foot = el.createDiv({ cls: "mylogs-illust-foot" });
		foot.createDiv({ cls: "mylogs-illust-gap" });
		button(foot, "취소", () => this.close());
		button(
			foot,
			"저장",
			() => {
				if (!isModelId(d.model)) return void new Notice("모델 이름을 확인해 주세요.");
				void this.host
					.save((s) => ({ ...s, style: d.style.trim() || DEFAULT_STYLE, notes: d.notes.trim(), model: d.model, aspect: d.aspect }))
					.then(
						() => this.close(),
						(e: Error) => new Notice(e.message, 8000),
					);
			},
			true,
		);
	}
}
