/** 삽화 — the right side of 「책 쓰기」: the steps in a narrow column, and the book's shared look. */

import { type App, Modal, Notice, setIcon } from "obsidian";
import type { IllustFlow, Waiting } from "./illust-flow.ts";
import { type ArtSettings, ASPECTS, creditNote, DEFAULT_STYLE, MAX_REFS, MODELS } from "./illust-model.ts";

export interface PlaceView {
	text: string;
	/** The place is gone or in another chapter: 넣기 waits until it is picked again. */
	ok: boolean;
	/** The button that moves the target to the cursor, "" when it cannot. */
	move: string;
}

export interface FlowActions {
	settings(): Promise<ArtSettings>;
	openSettings(): void;
	propose(): void;
	writePrompt(): void;
	draw(): void;
	fetch(): void;
	insert(): void;
	/** Start over from the cursor. */
	restart(): void;
	retarget(): void;
	showPlace(): void;
	placeView(): PlaceView;
	/** `blob:` address of the result. */
	preview(): string;
	redraw(): void;
}

export const button = (parent: HTMLElement, text: string, fn: () => void, cta = false) => {
	const b = parent.createEl("button", { text, cls: cta ? "mod-cta" : "", attr: { type: "button" } });
	b.addEventListener("click", fn);
	return b;
};

export const area = (parent: HTMLElement, label: string, value: string, rows: number, changed: (v: string) => void, placeholder = "") => {
	parent.createEl("label", { text: label });
	const t = parent.createEl("textarea", { attr: { rows: String(rows), "aria-label": label, placeholder } });
	t.value = value;
	t.addEventListener("input", () => changed(t.value));
	return t;
};

export function backButton(head: HTMLElement, label: string, fn: () => void): void {
	const b = head.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": label } });
	setIcon(b, "arrow-left");
	b.addEventListener("click", fn);
	head.prepend(b);
}

/** The one line that says where the picture goes. Redrawn alone while the writer types. */
export function renderPlace(el: HTMLElement, a: Pick<FlowActions, "placeView" | "showPlace" | "retarget">): void {
	const p = a.placeView();
	el.empty();
	el.toggleClass("is-lost", !p.ok);
	const line = el.createEl("p", { cls: p.ok ? "bk-illust-muted" : "bk-illust-warn", text: p.text });
	if (p.ok) line.addEventListener("click", () => a.showPlace());
	if (p.move) button(el, p.move, () => a.retarget()).addEventListener("mousedown", (e) => e.preventDefault());
}

const WAITING: Record<Waiting, string> = { ask: "생각하는 중이에요.", draw: "그리는 중이에요.", fetch: "그림을 받는 중이에요.", insert: "원고에 넣는 중이에요." };

export class LargePicture extends Modal {
	constructor(
		app: App,
		private readonly src: string,
		private readonly alt = "그린 삽화",
	) {
		super(app);
	}
	onOpen(): void {
		this.containerEl.addClass("mylogs-illust-large");
		this.contentEl.createEl("img", { attr: { src: this.src, alt: this.alt } });
	}
}

/** Returns the running clock to stop before the next drawing. */
export function renderFlow(app: App, box: HTMLElement, head: HTMLElement, flow: IllustFlow<unknown>, a: FlowActions): number | null {
	const s = flow.session;
	renderPlace(box.createDiv({ cls: "bk-illust-place" }), a);
	if (flow.waiting) return renderWaiting(box, flow, a);
	if (flow.problem) box.createEl("p", { cls: "bk-illust-warn", text: flow.problem, attr: { role: "alert" } });
	if (s.unfetched) {
		box.createEl("p", { cls: "bk-illust-muted", text: "그림은 그렸는데 아직 받아 오지 못했어요." });
		const foot = box.createDiv({ cls: "bk-illust-foot" });
		button(foot, "버리기", () => flow.discard());
		button(foot, "다시 받기", () => a.fetch(), true);
		return null;
	}
	if (flow.page === "result" && s.picture) renderResult(app, box, flow, a);
	else if (flow.page === "prompt") {
		backButton(head, "제안으로", () => go(flow, "wish", a));
		void renderPrompt(box, flow, a);
	} else renderWish(box, flow, a);
	return null;
}

function go(flow: IllustFlow<unknown>, page: "wish" | "prompt" | "result", a: FlowActions): void {
	flow.page = page;
	flow.problem = "";
	a.redraw();
}

function renderWaiting(el: HTMLElement, flow: IllustFlow<unknown>, a: FlowActions): number {
	const row = el.createDiv({ cls: "bk-illust-wait", attr: { role: "status" } });
	row.createDiv({ cls: "bk-illust-spin" });
	row.createSpan({ text: WAITING[flow.waiting as Waiting] });
	const time = row.createSpan({ cls: "bk-illust-muted" });
	const tick = () => time.setText(`${Math.round((Date.now() - flow.since) / 1000)}초`);
	tick();
	if (flow.waiting === "draw") el.createEl("p", { cls: "bk-illust-muted", text: "그동안 글을 계속 써도 돼요. 다른 칸을 열어도 그림은 계속 그려요." });
	if (flow.waiting !== "insert") {
		if (flow.waiting === "draw") el.createEl("p", { cls: "bk-illust-muted", text: "멈춰도 이미 시작한 그림의 크레딧은 빠질 수 있어요." });
		button(el.createDiv({ cls: "bk-illust-foot" }), "멈추기", () => flow.stop());
	}
	return window.setInterval(tick, 1000);
}

function renderWish(el: HTMLElement, flow: IllustFlow<unknown>, a: FlowActions): void {
	const s = flow.session;
	const subject = area(el, "대목", s.subject, flow.wide ? 14 : 3, (v) => (s.subject = v), "그림에 담을 글을 적어 주세요");
	const more = button(el.createDiv({ cls: "bk-illust-foot" }), flow.wide ? "접기" : "펼치기", () => {
		flow.wide = !flow.wide;
		subject.rows = flow.wide ? 14 : 3;
		more.setText(flow.wide ? "접기" : "펼치기");
	});
	el.createEl("label", { text: "바람 (안 적어도 돼요)" });
	const wish = el.createEl("input", { attr: { type: "text", "aria-label": "어떤 그림이면 좋을지", placeholder: "어떤 그림이면 좋을지" } });
	wish.value = s.wish;
	wish.addEventListener("input", () => (s.wish = wish.value));

	if (s.proposals.length) {
		el.createEl("label", { text: "하나를 골라 주세요" });
		const list = el.createDiv({ cls: "bk-illust-list" });
		let chosen: HTMLTextAreaElement;
		for (const p of s.proposals) {
			const b = button(list, p, () => {
				s.chosen = p;
				chosen.value = p;
				list.querySelectorAll("button").forEach((x) => x.toggleClass("is-on", x === b));
			});
			b.toggleClass("is-on", s.chosen === p);
		}
		chosen = area(el, "고른 제안 (고쳐도 돼요)", s.chosen, 4, (v) => (s.chosen = v));
		el.createEl("label", { text: "바꾸고 싶은 점" });
		const req = el.createEl("input", { attr: { type: "text", placeholder: "예: 더 단순하게, 인물은 한 명만", "aria-label": "바꾸고 싶은 점" } });
		req.value = flow.request;
		req.addEventListener("input", () => (flow.request = req.value));
	}

	const main = el.createDiv({ cls: "bk-illust-foot" });
	button(main, s.proposals.length ? "다시 제안 받기" : "제안 받기", () => a.propose(), !s.proposals.length);
	if (s.proposals.length) button(main, "프롬프트 만들기", () => a.writePrompt(), true);
	el.createEl("p", { cls: "bk-illust-muted", text: "글은 내 AI(Claude Code 또는 Codex)로, 프롬프트와 기준 그림은 Higgsfield로 보내요." });
	const foot = el.createDiv({ cls: "bk-illust-foot" });
	if (!s.picture) button(foot, "처음부터", () => a.restart()).title = "커서가 있는 문단으로 다시 시작해요";
	button(foot, "삽화 설정", () => a.openSettings());
	foot.createDiv({ cls: "bk-illust-gap" });
	if (s.prompt) button(foot, "프롬프트 보기", () => go(flow, "prompt", a));
	if (s.picture) button(foot, "그린 그림 보기", () => go(flow, "result", a));
}

async function renderPrompt(el: HTMLElement, flow: IllustFlow<unknown>, a: FlowActions): Promise<void> {
	const s = flow.session;
	area(el, "프롬프트 (고쳐도 돼요)", s.prompt, 14, (v) => (s.prompt = v));
	const note = el.createEl("p", { cls: "bk-illust-muted" });
	const main = el.createDiv({ cls: "bk-illust-foot" });
	const draw = button(main, "그리기", () => a.draw(), true);
	const foot = el.createDiv({ cls: "bk-illust-foot" });
	if (!s.picture) button(foot, "처음부터", () => a.restart()).title = "커서가 있는 문단으로 다시 시작해요";
	button(foot, "삽화 설정", () => a.openSettings());
	foot.createDiv({ cls: "bk-illust-gap" });
	if (s.picture) button(foot, "그린 그림 보기", () => go(flow, "result", a));
	try {
		const set = await a.settings();
		note.setText(`보내는 것: 위 프롬프트와 기준 그림 ${set.refs.length}장. ${creditNote(set.model)}`);
	} catch (e) {
		draw.disabled = true;
		note.setText(e instanceof Error ? e.message : String(e));
	}
}

function renderResult(app: App, el: HTMLElement, flow: IllustFlow<unknown>, a: FlowActions): void {
	const src = a.preview();
	const img = el.createEl("img", { cls: "bk-illust-preview", attr: { src, alt: flow.caption, title: "눌러서 크게 보기" } });
	img.addEventListener("click", () => new LargePicture(app, src).open());
	area(el, "설명글", flow.caption, 3, (v) => (flow.caption = v));
	const main = el.createDiv({ cls: "bk-illust-foot" });
	button(main, "원고에 넣기", () => a.insert(), true).disabled = !a.placeView().ok;
	const foot = el.createDiv({ cls: "bk-illust-foot" });
	button(foot, "버리기", () => flow.discard());
	foot.createDiv({ cls: "bk-illust-gap" });
	button(foot, "프롬프트 고치기", () => go(flow, "prompt", a));
	button(foot, "다시 그리기", () => a.draw()).title = "같은 프롬프트로 한 장 더. 크레딧이 또 들어요";
}

// ───────────────────────── 삽화 설정 ─────────────────────────

export interface SettingsActions {
	draft: ArtSettings;
	busy: boolean;
	add(files: File[]): void;
	remove(link: string): void;
	picture(link: string): Promise<string>;
	save(): void;
}

const REF_TYPES = "image/png,image/jpeg,image/webp";

/** The sub-page. What is typed goes into `draft`, so it survives a look at another side. */
export function renderSettings(el: HTMLElement, a: SettingsActions): void {
	const d = a.draft;
	el.setAttr("tabindex", "-1");
	el.addEventListener("paste", (e) => {
		const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
		if (!files.length) return;
		e.preventDefault();
		a.add(files);
	});
	const style = area(el, "그림 톤", d.style, 7, (v) => (d.style = v));
	button(el.createDiv({ cls: "bk-illust-foot" }), "처음 톤으로", () => {
		d.style = style.value = DEFAULT_STYLE;
	});
	area(el, "항상 넣거나 뺄 것 (안 적어도 돼요)", d.notes, 3, (v) => (d.notes = v), "예: 주인공은 안경 쓴 사람. 배경은 비워 두기");

	el.createEl("label", { text: `기준 그림 (${d.refs.length} / ${MAX_REFS})` });
	const refs = el.createDiv({ cls: "bk-illust-refs" });
	for (const link of d.refs) {
		const box = refs.createDiv({ cls: "bk-illust-ref" });
		const img = box.createEl("img", { attr: { alt: "기준 그림" } });
		a.picture(link).then(
			(src) => (img.src = src),
			(e: Error) => (img.alt = e.message),
		);
		button(box, "빼기", () => a.remove(link));
	}
	if (a.busy) el.createEl("p", { cls: "bk-illust-muted", text: "올리는 중" });
	else if (d.refs.length < MAX_REFS)
		button(el.createDiv({ cls: "bk-illust-foot" }), "파일 고르기", () => {
			const input = createEl("input", { attr: { type: "file", accept: REF_TYPES } });
			input.addEventListener("change", () => input.files?.[0] && a.add([input.files[0]]));
			input.click();
		});
	el.createEl("p", { cls: "bk-illust-muted", text: "기준 그림은 S3에 저장하고, 그릴 때마다 Higgsfield로 보내요. 복사한 그림은 이 칸을 누르고 붙여넣어도 돼요." });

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

	button(el.createDiv({ cls: "bk-illust-foot" }), "저장", () => a.save(), true);
}

export const notice = (e: unknown) => new Notice(e instanceof Error ? e.message : String(e), 8000);
