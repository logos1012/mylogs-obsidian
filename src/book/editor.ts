/**
 * 책 쓰기 — the paper. One long sheet with the book's type; what you type goes straight into the
 * file text (state.ts), and decorations only dress it. No page breaks while writing: moving text
 * between pages under the cursor is what breaks Korean IME input. Pages are 「책으로 보기」 (pages.ts).
 *
 * Nothing on the writing lines is replaced by widgets, so an IME composition never sits next to a
 * non-editable node. Only whole lines are: hidden parts and pictures, where the cursor cannot stand.
 */

import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { type EditorState, type Extension, type Range, StateEffect, StateField, type TransactionSpec, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, WidgetType } from "@codemirror/view";
import { setIcon } from "obsidian";
import { canMoveFigure, type Direction, moveFigure } from "./figure-move.ts";
import { changedSpan, type Figure, figureLine, lineSepOf, parseFigure, parseNote, quoteRange, revisionNotes } from "./model.ts";
import { isSubtitle } from "./pages.ts";
import { bookState, docInfo, endPlace, enter, fileText, fillSlot, insertBlock, joinBack, joinNext, noteTarget, standAt } from "./state.ts";

export interface EditorHost {
	/** Words changed (typing, pictures, undo). */
	changed(): void;
	/** Address to show for a picture in the manuscript (memory only). */
	picture(target: string): Promise<string>;
	/** Store a picture; resolves the link the manuscript keeps. */
	store(f: File): Promise<string>;
	choose(): Promise<File | null>;
	/** Text on its way in from the clipboard. */
	pasted(text: string): string;
	notice(msg: string): void;
	/** frontmatter `part` over the chapter title. */
	part(): string;
	/** The cursor moved or the text changed, from here or from elsewhere (side panels follow). */
	moved(docChanged: boolean): void;
	/** 삽화: more buttons on a picture's bar and on an empty place. */
	figureTools?(bar: HTMLElement, el: HTMLElement, f: Figure): void;
	slotTools?(el: HTMLElement): void;
}

const WIDTHS: [number, string][] = [[40, "작게"], [60, "보통"], [80, "크게"], [100, "꽉"]];

// ───────────────────────── 올리는 중인 사진 ─────────────────────────

interface Upload {
	id: number;
	/** Position of the paragraph (or `[그림: …]` line) it belongs to; follows edits. */
	pos: number;
	file: File;
	slot: boolean;
	error: string;
}
const setUpload = StateEffect.define<Upload>({ map: (u, m) => ({ ...u, pos: m.mapPos(u.pos, -1) }) });
const dropUpload = StateEffect.define<number>();
const redraw = StateEffect.define<null>();

const uploads = StateField.define<Upload[]>({
	create: () => [],
	update(list, tr) {
		let out = tr.docChanged ? list.map((u) => ({ ...u, pos: tr.changes.mapPos(u.pos, -1) })) : list;
		for (const e of tr.effects) {
			if (e.is(setUpload)) out = [...out.filter((u) => u.id !== e.value.id), e.value];
			if (e.is(dropUpload)) out = out.filter((u) => u.id !== e.value);
		}
		return out;
	},
});

/** Where a 퇴고 메모 is being typed for; follows edits, null when none is. */
const setNoting = StateEffect.define<number | null>();
const noting = StateField.define<number | null>({
	create: () => null,
	update(pos, tr) {
		let out = pos === null || !tr.docChanged ? pos : tr.changes.mapPos(pos, -1);
		for (const e of tr.effects) if (e.is(setNoting)) out = e.value;
		return out;
	},
});

// ───────────────────────── 퇴고 하이라이트 ─────────────────────────

/** The selected words of the open notes. */
function paint(state: EditorState): DecorationSet {
	const doc = state.doc;
	const lines: string[] = [];
	for (const l of doc.iterLines()) lines.push(l);
	const out: Range<Decoration>[] = [];
	for (const n of revisionNotes(lines, docInfo(doc).layout.blocks)) {
		const r = n.done ? null : quoteRange(lines, n);
		if (!r) continue;
		const from = doc.line(r.from.line + 1).from + r.from.ch;
		const to = doc.line(r.to.line + 1).from + r.to.ch;
		if (to > from) out.push(Decoration.mark({ class: "bk-hl", attributes: { "data-note": String(n.line) } }).range(from, to));
	}
	return Decoration.set(out, true);
}

const highlights = StateField.define<DecorationSet>({
	create: paint,
	// mid-syllable the tint only moves along: taking it off the letters being composed would break the IME
	update: (d, tr) => (tr.isUserEvent("input.type.compose") ? d.map(tr.changes) : tr.docChanged || tr.selection ? paint(tr.state) : d),
	provide: (f) => EditorView.decorations.from(f),
});

// ───────────────────────── 꾸밈 ─────────────────────────

const LINE_CLS: Record<string, string> = { para: "bk-p", list: "bk-li", quote: "bk-quote", hr: "bk-hr", table: "bk-raw", code: "bk-raw", box: "bk-raw", blank: "bk-p" };
const TOKENS: [RegExp, string, number][] = [
	[/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "bk-strong", 2],
	[/~~(?=\S)(.+?)~~/g, "bk-del", 2],
	[/==(?=\S)(.+?)==/g, "bk-mark", 2],
	[/(?<![*\w])\*(?=[^\s*])([^*]+?)(?<=[^\s*])\*(?!\*)/g, "bk-em", 1],
];

function decorate(state: EditorState, ed: BookEditor): DecorationSet {
	const doc = state.doc;
	const { layout } = docInfo(doc);
	const out: Range<Decoration>[] = [];
	const active = doc.lineAt(state.selection.main.head).number;
	const pending = state.field(uploads);
	for (const h of layout.hidden) out.push(Decoration.replace({ block: true, widget: hiddenWidget }).range(doc.line(h.from + 1).from, doc.line(h.to + 1).to));
	const isIn = (i: number) => layout.hidden.some((h) => i >= h.from && i <= h.to);
	let slots = 0;
	// first lines of the paragraphs with an open note, and of the one a note is being typed for
	const noted = new Set<number>();
	let above = -1;
	for (const b of layout.blocks) {
		if (b.note && above >= 0 && !parseNote(doc.line(b.from + 1).text)!.done) noted.add(above);
		else if (b.kind !== "blank" && !isIn(b.from)) above = b.from;
	}
	const asked = state.field(noting);
	const asking = asked === null ? -1 : (noteTarget(doc, asked)?.from ?? -1);
	for (const b of layout.blocks) {
		if (isIn(b.from)) continue;
		for (let i = b.from; i <= b.to; i++) {
			const line = doc.line(i + 1);
			if (b.kind === "figure") {
				out.push(Decoration.replace({ block: true, widget: new FigureWidget(b.fig!, ed) }).range(line.from, line.to));
				continue;
			}
			if (b.kind === "slot") {
				const up = pending.find((u) => u.slot && u.pos >= line.from && u.pos <= line.to);
				out.push(Decoration.replace({ block: true, widget: new SlotWidget(b.label ?? "", up ?? null, ed, slots++) }).range(line.from, line.to));
				continue;
			}
			let cls = LINE_CLS[b.kind] ?? "bk-p";
			const attributes: Record<string, string> = {};
			if (b.kind === "heading") {
				cls = b.level === 1 ? "bk-h1" : b.level === 2 ? (isSubtitle(layout.blocks, b) ? "bk-sub" : "bk-h2") : "bk-h3";
				if (b.level === 1 && ed.host.part()) attributes["data-part"] = ed.host.part();
			}
			if (b.kind === "list") attributes.style = `--lv:${b.level ?? 0}`;
			if (layout.seps.has(i)) cls = "bk-sep";
			if (i === b.from && noted.has(i)) cls += " bk-noted";
			if (b.from === asking) cls += " bk-noting";
			if (i + 1 === active) cls += " is-active";
			out.push(Decoration.line({ class: cls, attributes }).range(line.from));
			if (b.mark && line.length) out.push(Decoration.mark({ class: `bk-tok bk-tok-${b.kind}${b.ordered ? " is-num" : ""}` }).range(line.from, line.from + Math.min(b.mark, line.length)));
			if (b.kind === "blank" || b.kind === "code" || b.kind === "table" || b.kind === "hr") continue;
			const base = b.mark ?? 0;
			const text = line.text.slice(base);
			for (const [re, c, n] of TOKENS)
				for (const m of text.matchAll(re)) {
					const from = line.from + base + m.index;
					const to = from + m[0].length;
					out.push(Decoration.mark({ class: "bk-sym" }).range(from, from + n), Decoration.mark({ class: c }).range(from + n, to - n), Decoration.mark({ class: "bk-sym" }).range(to - n, to));
				}
		}
	}
	for (const u of pending) {
		if (u.slot) continue;
		const line = doc.lineAt(Math.min(u.pos, doc.length));
		out.push(Decoration.widget({ block: true, side: 1, widget: new SlotWidget("", u, ed, -1) }).range(line.to));
	}
	return Decoration.set(out, true);
}

/** Zero-height stand-in for the parts that are not in the book. */
class HiddenWidget extends WidgetType {
	eq(): boolean {
		return true;
	}
	toDOM(view: EditorView): HTMLElement {
		return view.dom.ownerDocument.createElement("div");
	}
	get estimatedHeight(): number {
		return 0;
	}
}
const hiddenWidget = new HiddenWidget();

class FigureWidget extends WidgetType {
	constructor(
		readonly f: Figure,
		readonly ed: BookEditor,
	) {
		super();
	}
	eq(o: FigureWidget): boolean {
		return figureLine(o.f) === figureLine(this.f);
	}
	get estimatedHeight(): number {
		return 260;
	}
	ignoreEvent(): boolean {
		return true;
	}

	toDOM(): HTMLElement {
		const { f, ed } = this;
		const el = createDiv({ cls: "bk-fig", attr: { contenteditable: "false" } });
		const frame = el.createDiv({ cls: "bk-fig-frame is-loading" });
		frame.style.width = `${f.width}%`;
		const show = () => {
			frame.empty();
			frame.addClass("is-loading");
			frame.removeClass("is-error");
			ed.host
				.picture(f.target)
				.then((src) => {
					const img = frame.createEl("img", { attr: { alt: f.caption, draggable: "false" } });
					img.addEventListener("load", () => {
						frame.removeClass("is-loading");
						ed.view?.requestMeasure();
					});
					img.addEventListener("error", () => fail("사진을 열지 못했어요"));
					img.src = src;
				})
				.catch((e: unknown) => fail(e instanceof Error ? e.message : "사진을 불러오지 못했어요"));
		};
		const fail = (msg: string) => {
			frame.empty();
			frame.removeClass("is-loading");
			frame.addClass("is-error");
			frame.createDiv({ text: msg });
			const again = frame.createEl("button", { cls: "bk-link", text: "다시 불러오기", attr: { type: "button" } });
			again.addEventListener("click", show);
			ed.view?.requestMeasure();
		};
		show();
		// A long caption wraps and the box grows with it (a one-line input cut it off). Still one line in the file.
		const cap = el.createEl("textarea", { cls: "bk-fig-cap", attr: { rows: "1", placeholder: "설명글", "aria-label": "사진 설명글", spellcheck: "false" } });
		cap.value = f.caption;
		const fit = () => {
			cap.style.height = "auto";
			cap.style.height = `${cap.scrollHeight}px`;
			ed.view?.requestMeasure();
		};
		cap.addEventListener("input", () => {
			if (/[\r\n]/.test(cap.value)) cap.value = cap.value.replace(/\s*[\r\n]+\s*/g, " ");
			fit();
		});
		// its width is known only once it is on the paper
		const seen = new ResizeObserver(fit);
		seen.observe(cap);
		const commit = () => {
			if (cap.value.trim() !== f.caption) ed.editFigure(el, f, { caption: cap.value });
		};
		cap.addEventListener("change", commit);
		cap.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.isComposing) {
				e.preventDefault();
				cap.blur();
				ed.view?.focus();
			}
		});
		const bar = el.createDiv({ cls: "bk-fig-bar" });
		for (const [w, label] of WIDTHS) {
			const b = bar.createEl("button", { text: label, cls: Math.abs(f.width - w) <= 2 ? "is-on" : "", attr: { type: "button" } });
			b.addEventListener("click", () => ed.editFigure(el, f, { width: w, caption: cap.value }));
		}
		const moves = ([[-1, "위로"], [1, "아래로"]] as const).map(([dir, label]) => {
			const b = bar.createEl("button", { text: label, attr: { type: "button" } });
			// the caption keeps the focus: saving it on blur would redraw the picture under the click
			b.addEventListener("mousedown", (e) => e.preventDefault());
			b.addEventListener("click", () => {
				const v = ed.view;
				if (!v || !el.isConnected) return;
				const pos = v.posAtDOM(el);
				commit();
				ed.moveFigure(pos, dir);
				window.requestAnimationFrame(sync);
			});
			return { b, dir };
		});
		// asked when the bar comes up: the paper around the picture changes without redrawing it
		const sync = () => {
			const v = ed.view;
			if (v && el.isConnected) for (const m of moves) m.b.disabled = !canMoveFigure(v.state, v.posAtDOM(el), m.dir);
		};
		el.addEventListener("pointerenter", sync);
		el.addEventListener("focusin", sync);
		const swap = bar.createEl("button", { text: "파일로 바꾸기", attr: { type: "button" } });
		swap.addEventListener("click", () => void ed.swapFigure(el, f));
		ed.host.figureTools?.(bar, el, f);
		const del = bar.createEl("button", { text: "지우기", attr: { type: "button" } });
		del.addEventListener("click", () => ed.editFigure(el, f, null));
		return el;
	}
}

/** An empty `[그림: …]` place, or a picture on its way up. */
class SlotWidget extends WidgetType {
	constructor(
		readonly label: string,
		readonly up: Upload | null,
		readonly ed: BookEditor,
		readonly no: number,
	) {
		super();
	}
	eq(o: SlotWidget): boolean {
		return o.label === this.label && o.no === this.no && o.up?.id === this.up?.id && o.up?.error === this.up?.error;
	}
	get estimatedHeight(): number {
		return 130;
	}
	ignoreEvent(e: Event): boolean {
		return !/^(drag|drop)/.test(e.type);
	}
	toDOM(): HTMLElement {
		const { up, ed } = this;
		const el = createDiv({ cls: `bk-slot${up ? (up.error ? " is-error" : " is-busy") : ""}`, attr: { contenteditable: "false" } });
		const btn = (text: string, fn: () => void) => {
			const b = el.createEl("button", { cls: "bk-link", text, attr: { type: "button" } });
			b.addEventListener("click", fn);
		};
		if (up && !up.error) {
			el.createDiv({ cls: "bk-spin" });
			el.createDiv({ text: "사진을 올리는 중" });
			return el;
		}
		if (up) {
			el.createDiv({ text: up.error });
			const row = el.createDiv({ cls: "bk-slot-row" });
			for (const [t, fn] of [["다시 시도", () => ed.retry(up)], ["그만두기", () => ed.giveUp(up)]] as const) {
				const b = row.createEl("button", { cls: "bk-link", text: t, attr: { type: "button" } });
				b.addEventListener("click", fn);
			}
			return el;
		}
		setIcon(el.createDiv({ cls: "bk-slot-ic" }), "image");
		el.createDiv({ cls: "bk-slot-t", text: this.label || "그림" });
		btn("사진 넣기", () => void ed.chooseInto(el));
		ed.host.slotTools?.(el);
		return el;
	}
}

// ───────────────────────── 편집기 ─────────────────────────

export class BookEditor {
	view: EditorView | null = null;
	private uploadId = 0;
	private readonly ext: Extension;

	constructor(
		readonly host: EditorHost,
		readonly el: HTMLElement,
	) {
		const deco = StateField.define<DecorationSet>({
			create: (s) => decorate(s, this),
			update: (d, tr) => (tr.docChanged || tr.selection || tr.effects.length ? decorate(tr.state, this) : d),
			provide: (f) => EditorView.decorations.from(f),
		});
		this.ext = [
			history(),
			uploads,
			noting,
			highlights,
			deco,
			keymap.of([
				{ key: "Enter", run: enter },
				{ key: "Shift-Enter", run: (v) => (v.dispatch(v.state.replaceSelection("\n"), { scrollIntoView: true, userEvent: "input" }), true) },
				{ key: "Backspace", run: joinBack, shift: joinBack },
				{ key: "Mod-Backspace", run: joinBack },
				{ key: "Alt-Backspace", run: joinBack },
				{ key: "Delete", run: joinNext },
				{ key: "Mod-b", run: (v) => this.wrap(v, "**") },
				{ key: "Mod-i", run: (v) => this.wrap(v, "*") },
			]),
			// Tab leaves the paper; ⌘Enter · line moving stay out of a manuscript
			keymap.of([...defaultKeymap.filter((k) => !/^(Mod-Enter|Alt-Arrow|Shift-Alt-Arrow|Mod-\/|Alt-A|Mod-\[|Mod-\]|Mod-Alt-\\|Shift-Mod-k)/.test(k.key ?? "")), ...historyKeymap]),
			EditorView.lineWrapping,
			EditorView.contentAttributes.of({ spellcheck: "false", autocorrect: "off", autocapitalize: "off", "aria-label": "본문" }),
			EditorView.clipboardInputFilter.of((t) => this.host.pasted(t)),
			EditorView.scrollMargins.of(() => ({ top: 90, bottom: 150 })),
			EditorView.updateListener.of((u) => {
				if (u.docChanged && !u.transactions.every((t) => t.annotation(Transaction.remote))) this.host.changed();
				if (u.docChanged || u.selectionSet) this.host.moved(u.docChanged);
			}),
			EditorView.domEventHandlers({
				paste: (e, v) => {
					const files = pictures(e.clipboardData);
					// text wins: Word and Pages put a picture of the text next to it
					if (!files.length || e.clipboardData?.getData("text/plain").trim()) return false;
					e.preventDefault();
					this.addPhotos(files, v.state.selection.main.head);
					return true;
				},
				dragover: (e) => {
					if (!e.dataTransfer?.types.includes("Files")) return false;
					e.preventDefault();
					e.dataTransfer.dropEffect = "copy";
					return true;
				},
				drop: (e, v) => {
					if (!e.dataTransfer?.files.length) return false;
					e.preventDefault();
					const files = pictures(e.dataTransfer);
					if (!files.length) {
						this.host.notice("PNG · JPG · GIF · WEBP 사진만 넣을 수 있어요");
						return true;
					}
					const slot = (e.target as HTMLElement).closest?.<HTMLElement>(".bk-slot");
					const pos = slot ? v.posAtDOM(slot) : v.posAtCoords({ x: e.clientX, y: e.clientY }, false);
					this.addPhotos(files, pos, !!slot);
					return true;
				},
			}),
		];
	}

	/** Show a file's text. The cursor goes to the end (or where it was, for a chapter seen before). */
	open(text: string, keep?: EditorState | null): void {
		const again = keep && fileText(keep) === text ? keep : null;
		const state = again ?? bookState(text, lineSepOf(text), this.ext);
		if (!this.view) this.view = new EditorView({ state, parent: this.el });
		else this.view.setState(state);
		if (!again) {
			const v = this.view;
			const { blocked } = docInfo(v.state.doc);
			// only move the cursor; opening never writes
			if (blocked.some((b) => !b)) v.dispatch({ selection: { anchor: standAt(v.state.doc, v.state.doc.length, -1) } });
		} else this.view.dispatch({ effects: redraw.of(null) });
	}

	get state(): EditorState | null {
		return this.view?.state ?? null;
	}
	get text(): string {
		return this.view ? fileText(this.view.state) : "";
	}
	get composing(): boolean {
		return !!this.view?.composing;
	}
	get uploading(): boolean {
		return !!this.view?.state.field(uploads).some((u) => !u.error);
	}

	focus(): void {
		this.view?.focus();
	}

	/** Line of the cursor, from 0. */
	get cursorLine(): number {
		return this.view ? this.view.state.doc.lineAt(this.view.state.selection.main.head).number - 1 : 0;
	}

	/** Put the cursor at `pos` and bring that line near the top of the paper. */
	goTo(pos: number): void {
		const v = this.view;
		if (!v) return;
		v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 90 }), userEvent: "select.pointer" });
		v.focus();
	}

	run(spec: TransactionSpec | null): void {
		if (spec) this.view?.dispatch(spec);
	}

	get noting(): number | null {
		return this.view?.state.field(noting, false) ?? null;
	}

	/** Show which paragraph a note is being typed for (null = none). */
	setNoting(pos: number | null): void {
		if (this.noting !== pos) this.view?.dispatch({ effects: setNoting.of(pos) });
	}

	/** Click on the empty paper under the text: write at the end (a new line when there is none). */
	focusEnd(): void {
		const v = this.view;
		if (!v) return;
		v.dispatch(endPlace(v.state));
		v.focus();
	}

	/** Finish a caption being typed (before a save or leaving). */
	settle(): void {
		const a = this.el.ownerDocument.activeElement as HTMLElement | null;
		if (a?.hasClass("bk-fig-cap") && this.el.contains(a)) a.blur();
	}

	/** The file changed elsewhere: only the changed span moves, so the cursor and undo survive. */
	apply(text: string, undoable = false): void {
		const v = this.view;
		if (!v || text === this.text) return;
		if (lineSepOf(text) !== v.state.lineBreak) return this.open(text);
		const doc = v.state.toText(text);
		const span = changedSpan(v.state.doc.toString(), doc.toString())!;
		v.dispatch({ changes: { from: span.from, to: span.aTo, insert: doc.slice(span.from, span.bTo) }, filter: false, annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(undoable)] });
	}

	/** Change locked text (frontmatter) on purpose. `next` gets and returns the whole file text. */
	rewrite(next: (text: string) => string): void {
		const v = this.view;
		if (!v) return;
		const text = next(this.text);
		if (text === this.text) return;
		this.apply(text);
		this.host.changed();
	}

	/** Branches of a mind map, after the paragraph the cursor is in. */
	insert(md: string): void {
		const v = this.view;
		if (!v || !md) return;
		v.dispatch(insertBlock(v.state, md));
		v.focus();
	}

	private wrap(v: EditorView, mark: string): boolean {
		const r = v.state.selection.main;
		const n = mark.length;
		const line = v.state.doc.lineAt(r.from);
		if (r.to > line.to) return true;
		const on = v.state.sliceDoc(r.from - n, r.from) === mark && v.state.sliceDoc(r.to, r.to + n) === mark;
		v.dispatch(
			on
				? { changes: [{ from: r.from - n, to: r.from }, { from: r.to, to: r.to + n }], userEvent: "input" }
				: { changes: [{ from: r.from, insert: mark }, { from: r.to, insert: mark }], selection: { anchor: r.anchor + n, head: r.head + n }, userEvent: "input" },
		);
		return true;
	}

	// ─────────── 사진 ───────────

	async choosePhoto(): Promise<void> {
		const pos = this.view?.state.selection.main.head ?? 0;
		const f = await this.host.choose();
		if (f) this.addPhotos([f], pos);
	}

	async chooseInto(slot: HTMLElement): Promise<void> {
		const f = await this.host.choose();
		if (f && this.view && slot.isConnected) this.addPhotos([f], this.view.posAtDOM(slot), true);
	}

	addPhotos(files: File[], pos: number, slot = false): void {
		files.forEach((file, i) => void this.upload({ id: ++this.uploadId, pos, file, slot: slot && i === 0, error: "" }));
	}

	retry(u: Upload): void {
		const now = this.view?.state.field(uploads).find((x) => x.id === u.id);
		if (now) void this.upload({ ...now, error: "" });
	}

	giveUp(u: Upload): void {
		this.view?.dispatch({ effects: dropUpload.of(u.id) });
	}

	private async upload(u: Upload): Promise<void> {
		const v = this.view;
		if (!v) return;
		v.dispatch({ effects: setUpload.of(u) });
		let link = "";
		let error = "";
		try {
			link = await this.host.store(u.file);
		} catch (e) {
			error = e instanceof Error ? e.message : "사진을 올리지 못했어요";
		}
		const now = v.state.field(uploads, false)?.find((x) => x.id === u.id);
		if (!now || this.view !== v) return; // given up, or the chapter is closed: the manuscript stays as it is
		if (error) {
			v.dispatch({ effects: setUpload.of({ ...now, error }) });
			return;
		}
		const label = now.slot ? (docInfo(v.state.doc).blockOf(v.state.doc.lineAt(now.pos).number - 1)?.label ?? "") : "";
		const md = figureLine({ form: "md", target: link, caption: label, width: 100 });
		const spec: TransactionSpec = (now.slot && fillSlot(v.state, now.pos, md)) || insertBlock(v.state, md, now.pos);
		v.dispatch({ ...spec, effects: dropUpload.of(u.id) });
	}

	/** 「위로」·「아래로」: the picture stays in sight, the cursor stays on its line. */
	moveFigure(pos: number, dir: Direction): void {
		const v = this.view;
		const moved = v && moveFigure(v.state, pos, dir);
		if (moved) v.dispatch(moved.spec, { effects: EditorView.scrollIntoView(moved.pos, { y: "nearest", yMargin: 90 }), sequential: true });
	}

	/** Rewrite one picture line (null = take it off the paper; the stored picture stays). */
	editFigure(el: HTMLElement, f: Figure, change: Partial<Figure> | null): void {
		const v = this.view;
		if (!v || !el.isConnected) return;
		const line = v.state.doc.lineAt(v.posAtDOM(el));
		const now = parseFigure(line.text);
		if (!now || now.target !== f.target) return;
		if (change) {
			const next = figureLine({ ...now, ...change });
			if (next !== line.text) v.dispatch({ changes: { from: line.from, to: line.to, insert: next }, userEvent: "input.photo" });
			return;
		}
		v.dispatch({ changes: { from: line.from, to: line.to }, userEvent: "delete" });
		v.focus();
	}

	async swapFigure(el: HTMLElement, f: Figure): Promise<void> {
		const file = await this.host.choose();
		if (!file) return;
		try {
			const target = await this.host.store(file);
			this.editFigure(el, f, { target, form: "md" });
		} catch (e) {
			this.host.notice(e instanceof Error ? e.message : "사진을 올리지 못했어요");
		}
	}

	destroy(): void {
		this.view?.destroy();
		this.view = null;
	}
}

function pictures(d: DataTransfer | null): File[] {
	return [...(d?.files ?? [])].filter((f) => f.type.startsWith("image/"));
}

