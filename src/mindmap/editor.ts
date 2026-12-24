/**
 * One live mind map on a markdown outline (model.ts), drawn by Mind Elixir (MIT,
 * https://github.com/SSShooter/mind-elixir-core). MindNode-style keys come with it:
 *
 *   Tab 하위 노드 · Enter 아래 형제 · Shift+Enter 위 형제 · ⌘Enter 부모 · 글자/Space/F2 고치기
 *   ←→↑↓ 고르기 · ⌥↑↓ 순서 · Delete 지우기 · ⌘Z / ⌘⇧Z · ⌘= ⌘- 확대
 *
 * 분위기 (mood.ts): every node is a cream card with a black border on a background — 종이, or the
 * 집중 모드's 설원 · 별밤 · 비 picture with its weather — in a handwriting font. Where the host asks
 * for it (the mind map tab), the 집중 모드's music, nature sounds and typing sounds play while the
 * map is in use. The host stores the text.
 */

import { Menu, setIcon, type App } from "obsidian";
import MindElixir from "mind-elixir";
import ME_CSS from "mind-elixir/style.css";
import { fromMe, type Layout, LAYOUT_DIRECTION, type MeNode, type MindmapDoc, type MNode, parseMindmap, serializeMindmap, toMe } from "./model.ts";
import { CARD, lineColor, MAP_FONTS, type MapMood, type MapPrefs, mapFontDef, moodDef, MOODS, parseMapPrefs } from "./mood.ts";
import { ensureFonts, Particles } from "../writing/scene.ts";
import { FocusSound } from "../writing/sound.ts";
import type { FocusTheme } from "../writing/focus-model.ts";
import { tip } from "../ui/tip.ts";

type Mind = InstanceType<typeof MindElixir>;
type Topic = HTMLElement & { nodeObj: MeNode & { parent?: MeNode } };

const PREFS_KEY = "mylogs-mindmap-mood";
const LAYOUT_LABEL: Record<Layout, [string, string]> = {
	side: ["양쪽", "git-fork"],
	right: ["오른쪽", "arrow-right-from-line"],
	left: ["왼쪽", "arrow-left-from-line"],
	down: ["아래", "arrow-down-from-line"],
};

const EXTRA_FONT_ID = "mylogs-mindmap-fonts";
const EXTRA_FONT_URL = "https://fonts.googleapis.com/css2?family=Nanum+Brush+Script&family=East+Sea+Dokdo&display=swap";

/** Pencil wobble and charcoal grain for the 스케치 · 오선지 · 만년필 · 목탄 strokes (CSS `filter: url(#…)`). */
const ROUGH_DEFS = `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<filter id="mlmm-wobble" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="3" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="2.8" xChannelSelector="R" yChannelSelector="G"/></filter>
<filter id="mlmm-grain" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="7" result="w"/><feDisplacementMap in="SourceGraphic" in2="w" scale="3.4" xChannelSelector="R" yChannelSelector="G" result="d"/><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="1" seed="2" result="g"/><feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -2.6 0 0 0 1.9" result="m"/><feComposite in="d" in2="m" operator="in"/></filter>
</defs></svg>`;

let cssRefs = 0;
function useCss(doc: Document): () => void {
	if (!doc.getElementById("mylogs-mindmap-lib-css")) {
		doc.head.createEl("style", { attr: { id: "mylogs-mindmap-lib-css" } }).textContent = ME_CSS + MINDMAP_CSS;
		const holder = doc.body.createDiv({ attr: { id: "mylogs-mindmap-defs" } });
		holder.innerHTML = ROUGH_DEFS;
	}
	cssRefs++;
	return () => {
		if (--cssRefs > 0) return;
		doc.getElementById("mylogs-mindmap-lib-css")?.remove();
		doc.getElementById("mylogs-mindmap-defs")?.remove();
	};
}

interface SubLine {
	pT: number;
	pL: number;
	pW: number;
	pH: number;
	cT: number;
	cL: number;
	cW: number;
	cH: number;
	direction: string;
	isFirst?: boolean;
}

/**
 * Box edge to box edge, middle to middle (the library's default underlines the child). The
 * numbers are the `.me-parent` wrappers: sub nodes carry `--node-gap-x` padding on both sides,
 * a first-level node none.
 */
/** With the ink style a first-level node is underlined: its lines leave from the underline. */
const subBranch = (underlined: boolean) =>
	function (this: { container: HTMLElement }, { pT, pL, pW, pH, cT, cL, cW, cH, direction, isFirst }: SubLine): string {
	const gap = parseInt(this.container.style.getPropertyValue("--node-gap-x")) || 0;
	const pPad = isFirst ? 0 : gap;
	if (direction === "down") {
		const x1 = pL + pW / 2,
			y1 = pT + pH,
			x2 = cL + cW / 2,
			y2 = cT;
		const dy = (y2 - y1) / 2;
		return `M ${x1} ${y1} C ${x1} ${y1 + dy} ${x2} ${y2 - dy} ${x2} ${y2}`;
	}
	const lhs = direction === "lhs";
	const x1 = lhs ? pL + pPad : pL + pW - pPad;
	const y1 = underlined && isFirst ? pT + pH - 1 : pT + pH / 2;
	const x2 = lhs ? cL + cW - gap : cL + gap;
	const y2 = cT + cH / 2;
	const dx = (x2 - x1) / 2;
	return `M ${x1} ${y1} C ${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
	};

interface MainLine extends SubLine {
	containerHeight: number;
}

/** The library's center → first-level curve, ending on the node's underline. */
function mainToUnderline({ pT, pL, pW, pH, cT, cL, cW, cH, direction, containerHeight }: MainLine): string {
	if (direction === "down") return `M ${pL + pW / 2} ${pT + pH} C ${pL + pW / 2} ${(pT + pH + cT) / 2} ${cL + cW / 2} ${(pT + pH + cT) / 2} ${cL + cW / 2} ${cT}`;
	const lhs = direction === "lhs";
	const f = pT + pH / 2;
	const m = cT + cH - 1;
	const h = (1 - Math.abs(m - f) / (containerHeight || 1)) * 0.25 * (pW / 2);
	const d = lhs ? pL + pW / 2 - pW / 10 - h : pL + pW / 2 + pW / 10 + h;
	const end = lhs ? cL + cW : cL;
	return `M ${d} ${f} Q ${d} ${m} ${end} ${m}`;
}

/** Mind Elixir theme: black-bordered cream cards, one ink color for every branch. */
function theme(mood: MapMood) {
	const line = lineColor(mood);
	const def = moodDef(mood);
	const ink = def.ink;
	const fill = def.node === "card" ? CARD : "transparent";
	return {
		name: `MyLogs ${mood}`,
		generateSubBranch: subBranch(def.node === "ink"),
		...(def.node === "ink" ? { generateMainBranch: mainToUnderline } : {}),
		type: moodDef(mood).dark ? ("dark" as const) : ("light" as const),
		palette: Array.from({ length: 8 }, () => line),
		cssVar: {
			"--node-gap-x": "36px",
			"--node-gap-y": "12px",
			"--main-gap-x": "72px",
			"--main-gap-y": "34px",
			"--root-radius": "14px",
			"--main-radius": "10px",
			"--root-color": ink,
			"--root-bgcolor": fill,
			"--root-border-color": def.node === "card" ? ink : "transparent",
			"--main-border": def.node === "card" ? `2px solid ${ink}` : "0 solid transparent",
			"--main-color": ink,
			"--main-bgcolor": fill,
			"--main-bgcolor-transparent": fill,
			"--topic-padding": "5px 12px",
			"--color": ink,
			"--bgcolor": CARD,
			"--selected": "#b5452f",
			"--accent-color": "#b5452f",
			"--panel-color": ink,
			"--panel-bgcolor": CARD,
			"--panel-border-color": ink,
			"--map-padding": "60px 90px",
		},
	};
}

/** Drop stored branch colors: every box is the same black-bordered card now. */
function plain(n: MNode): MNode {
	return { ...n, color: undefined, children: n.children.map(plain) };
}

export interface MindmapHost {
	app: App;
	/** The outline changed: store this text. */
	changed(text: string): void;
	/** File name, the center's fallback title. */
	fallbackTitle(): string;
	/** The 집중 모드 picture for 설원 · 별밤 · 비 (null → a painted gradient). */
	backgroundUrl?(t: FocusTheme): string | null;
	/** Play music · nature · typing sounds while the map is in use (the mind map tab, not embeds). */
	sound?: boolean;
	/** Extra items in the toolbar (left side, e.g. ← 서재). */
	toolbarStart?(bar: HTMLElement): void;
	/** Extra menu items (⋯). */
	moreMenu?(m: Menu): void;
}

export class MindmapEditor {
	private mind: Mind | null = null;
	private doc: MindmapDoc | null = null;
	/** Text as last loaded or written (to skip echoes). */
	private text = "";
	private timer: number | null = null;
	private releaseCss: (() => void) | null = null;
	private barEl: HTMLElement | null = null;
	private bgEl: HTMLElement | null = null;
	private particles: Particles | null = null;
	private particlesOn = false;
	private sound: FocusSound | null = null;
	private prefs: MapPrefs;
	private editing = false;
	private building = false;
	private destroyed = false;

	constructor(
		private readonly host: MindmapHost,
		private readonly el: HTMLElement,
	) {
		this.prefs = loadPrefs(host.app);
	}

	get lastText(): string {
		return this.text;
	}

	/** Show `text` (first load or a change from elsewhere). Keeps the view when the map is open. */
	load(text: string): void {
		if ((this.mind || this.building) && text === this.text) return;
		this.text = text;
		const doc = parseMindmap(text, this.host.fallbackTitle());
		doc.root = plain(doc.root);
		this.doc = doc;
		if (this.building) return; // build() picks up this.doc
		if (!this.mind) return void this.build();
		if (this.editing) return; // do not pull the node out from under the cursor; the next save wins
		this.mind.refresh({ nodeData: toMe(doc.root) as never, direction: LAYOUT_DIRECTION[doc.layout] });
		this.renderBar();
	}

	private async build(): Promise<void> {
		this.building = true;
		const d = this.el.ownerDocument;
		const win = d.defaultView ?? window;
		this.releaseCss ??= useCss(d);
		this.el.empty();
		this.el.addClass("mlmm");
		this.bgEl = this.el.createDiv({ cls: "mlmm-bg" });
		const canvas = this.el.createEl("canvas", { cls: "mlmm-fx" });
		this.el.createDiv({ cls: "mlmm-shade" });
		const mapEl = this.el.createDiv({ cls: "mlmm-map" });
		this.barEl = this.el.createDiv({ cls: "mlmm-bar" });
		this.particles = new Particles(canvas, win, moodDef(this.prefs.mood).group === "scene" ? (this.prefs.mood as FocusTheme) : "snow");
		this.applyMood(false);
		this.applyFontVars();
		this.renderBar();
		// the handwriting font must be in before the boxes are measured
		await this.loadFont();
		this.building = false;
		if (this.destroyed || !this.doc) return;
		const doc = this.doc;
		const mind = new MindElixir({
			el: mapEl,
			direction: LAYOUT_DIRECTION[doc.layout],
			editable: true,
			contextMenu: false,
			toolBar: false,
			keypress: { Escape: () => this.mind?.clearSelection() },
			allowUndo: true,
			newTopicName: " ", // blank (the library falls back to "New Node" on "")
			theme: theme(this.prefs.mood) as never,
			alignment: "root",
			scaleMin: 0.2,
			scaleMax: 3,
		});
		this.mind = mind;
		await mind.init({ nodeData: toMe(doc.root) as never, direction: LAYOUT_DIRECTION[doc.layout] });
		mind.bus.addListener("operation", (op: { name: string }) => {
			if (op.name === "beginEdit") {
				this.editing = true;
				return;
			}
			if (op.name === "finishEdit") this.editing = false;
			this.queue();
		});
		// MindNode: typing on a selected node replaces its text; Space edits it with the cursor at the end.
		// The edit box opens synchronously (selected text, focused), so the key itself — and a Korean
		// IME composition — lands in it as the default action.
		mapEl.addEventListener(
			"keydown",
			(e) => {
				this.wake();
				const t = e.target as HTMLElement;
				if (t.id === "input-box") return this.typeSound(e);
				if (e.metaKey || e.ctrlKey || e.altKey) return;
				if (e.key === "Tab" || e.key === "Enter") this.sound?.key("enter");
				else if (e.key === "Delete" || e.key === "Backspace") this.sound?.key("back");
				const cur = mind.currentNode;
				if (!cur || mind.currentNodes.length !== 1) return;
				const ime = e.key === "Process" || e.keyCode === 229 || e.isComposing;
				if (e.key === " ") {
					e.preventDefault();
					e.stopPropagation();
					void mind.beginEdit(cur);
					const box = mapEl.querySelector<HTMLElement>("#input-box");
					if (box) {
						const s = d.getSelection();
						s?.selectAllChildren(box);
						s?.collapseToEnd();
					}
				} else if (ime || (e.key.length === 1 && !/\s/.test(e.key))) {
					e.stopPropagation(); // keep the library from preventDefault-ing the key
					this.sound?.key("key");
					void mind.beginEdit(cur);
				}
			},
			true,
		);
		// Obsidian menu instead of the library's
		mapEl.addEventListener("contextmenu", (e) => {
			const tpc = (e.target as HTMLElement).closest(".me-tpc") as Topic | null;
			e.preventDefault();
			if (tpc) {
				if (!mind.currentNodes.includes(tpc as never)) mind.selectNode(tpc as never);
				this.nodeMenu(e, tpc);
			} else this.mapMenu(e);
		});
		// focus the map so keys work right away
		mapEl.addEventListener("pointerdown", () => {
			this.wake();
			mind.container.focus({ preventScroll: true });
		});
		this.renderBar();
		const root = mind.container.querySelector<HTMLElement>(".me-root > .me-tpc");
		if (root && !doc.root.children.length) {
			mind.selectNode(root as never);
			mind.container.focus({ preventScroll: true });
		}
	}

	// ─────────── 분위기 ───────────

	private savePrefs(next: Partial<MapPrefs>): void {
		this.prefs = { ...this.prefs, ...next };
		this.host.app.saveLocalStorage(PREFS_KEY, JSON.stringify(this.prefs));
	}

	private applyMood(relink: boolean): void {
		const m = this.prefs.mood;
		const def = moodDef(m);
		const scene = def.group === "scene";
		this.el.dataset.mood = m;
		this.el.dataset.node = def.node;
		this.el.dataset.rough = def.rough;
		this.el.style.setProperty("--mlmm-ink", def.ink);
		this.el.style.setProperty("--mlmm-paper", def.paper);
		this.el.style.setProperty("--mlmm-lw", String(def.weight));
		this.el.style.setProperty("--mlmm-filter", def.rough ? `url(#mlmm-${def.rough})` : "none");
		if (this.bgEl) {
			if (!scene) this.bgEl.style.backgroundImage = "";
			else {
				const url = this.host.backgroundUrl?.(m as FocusTheme) ?? null;
				const fallback = FALLBACK_BG[m as FocusTheme];
				this.bgEl.style.backgroundImage = url ? `url("${url.replace(/"/g, '\\"')}"), ${fallback}` : fallback;
			}
		}
		const p = this.particles;
		if (p) {
			if (!scene) {
				if (this.particlesOn) p.stop();
				this.particlesOn = false;
				const c = this.el.querySelector<HTMLCanvasElement>(".mlmm-fx");
				c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
			} else {
				p.setTheme(m as FocusTheme);
				if (!this.particlesOn) p.start();
				this.particlesOn = true;
			}
		}
		this.sound?.setTheme(def.sound);
		if (relink && this.mind) this.mind.changeTheme(theme(m) as never, false);
	}

	/** Re-paint the picture (the host found it after the map was built). */
	refreshBackground(): void {
		this.applyMood(false);
	}

	/** A theme brings its own font; the font menu can change it after. */
	private async setMood(m: MapMood): Promise<void> {
		if (m === this.prefs.mood) return;
		this.flush();
		this.savePrefs({ mood: m, font: moodDef(m).font });
		this.applyMood(true);
		this.applyFontVars();
		this.renderBar();
		await this.loadFont();
		this.relayout();
	}

	private applyFontVars(): void {
		const f = mapFontDef(this.prefs.font);
		this.el.style.setProperty("--mlmm-font", f.family);
		this.el.style.setProperty("--mlmm-scale", String(f.scale));
	}

	private async loadFont(): Promise<void> {
		const d = this.el.ownerDocument;
		const f = mapFontDef(this.prefs.font);
		if (f.id === "plain") return;
		ensureFonts(d);
		if (!d.getElementById(EXTRA_FONT_ID)) {
			const l = d.head.createEl("link", { attr: { id: EXTRA_FONT_ID, rel: "stylesheet", href: EXTRA_FONT_URL } });
			l.addEventListener("error", () => l.remove());
		}
		const first = f.family.split(",")[0].trim();
		try {
			await Promise.race([d.fonts.load(`20px ${first}`), new Promise((r) => window.setTimeout(r, 2500))]);
		} catch {
			/* offline: the fallback font draws */
		}
	}

	private async setFont(id: MapPrefs["font"]): Promise<void> {
		this.savePrefs({ font: id });
		this.applyFontVars();
		await this.loadFont();
		this.relayout();
		this.renderBar();
	}

	/** Measure the boxes again (font change). */
	private relayout(): void {
		const mind = this.mind;
		const doc = this.doc;
		if (!mind || !doc) return;
		this.flush();
		mind.refresh({ nodeData: toMe(doc.root) as never, direction: LAYOUT_DIRECTION[doc.layout] });
	}

	/** Sound starts with the first click or key in the map (browsers need a gesture). */
	private wake(): void {
		if (!this.host.sound || this.sound || this.destroyed) return;
		const s = new FocusSound(this.el.ownerDocument.defaultView ?? window);
		s.music = this.prefs.music;
		s.ambience = this.prefs.ambience;
		s.keys = this.prefs.keys;
		s.volume = this.prefs.volume;
		s.start(moodDef(this.prefs.mood).sound);
		this.sound = s;
	}

	/** Quiet until the map is used again (another tab became active). */
	sleep(): void {
		this.sound?.stop();
		this.sound = null;
	}

	private typeSound(e: KeyboardEvent): void {
		const s = this.sound;
		if (!s || e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.key === "Enter") s.key("enter");
		else if (e.key === " ") s.key("space");
		else if (e.key === "Backspace" || e.key === "Delete") s.key("back");
		else if (e.key.length === 1 || e.key === "Process" || e.key === "Unidentified") s.key("key");
	}

	// ─────────── saving ───────────

	private queue(): void {
		if (this.timer) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => this.flush(), 250);
	}

	/** Write now (when something is pending). */
	flush(): void {
		if (this.timer) window.clearTimeout(this.timer);
		this.timer = null;
		const mind = this.mind;
		const doc = this.doc;
		if (!mind || !doc) return;
		const data = mind.getData();
		doc.root = fromMe(data.nodeData as unknown as MeNode);
		const text = serializeMindmap(doc);
		if (text === this.text) return;
		this.text = text;
		this.host.changed(text);
	}

	/** The picked branches, top to bottom (a branch inside another picked one is left out). Empty when only the center is picked. */
	picked(): MNode[] {
		const nodes = (this.mind?.currentNodes ?? []) as unknown as Topic[];
		const objs = new Set(nodes.map((n) => n.nodeObj));
		const inside = (n: Topic["nodeObj"]): boolean => !!n.parent && (objs.has(n.parent as Topic["nodeObj"]) || inside(n.parent as Topic["nodeObj"]));
		return nodes
			.filter((n) => !n.nodeObj.root && !inside(n.nodeObj))
			.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
			.map((n) => fromMe(n.nodeObj));
	}

	setLayout(l: Layout): void {
		const mind = this.mind;
		const doc = this.doc;
		if (!mind || !doc) return;
		doc.layout = l;
		if (l === "side") mind.initSide();
		else if (l === "right") mind.initRight();
		else if (l === "left") mind.initLeft();
		else mind.initDown();
		this.renderBar();
		this.flush();
	}

	private zoom(f: number): void {
		const mind = this.mind;
		if (mind) mind.scale(Math.min(3, Math.max(0.2, mind.scaleVal * f)));
	}

	// ─────────── toolbar ───────────

	private renderBar(): void {
		const bar = this.barEl;
		const doc = this.doc;
		if (!bar || !doc) return;
		bar.empty();
		this.host.toolbarStart?.(bar);
		bar.createDiv({ cls: "mlmm-spacer" });
		const pill = bar.createDiv({ cls: "mlmm-pill" });
		const menuBtn = (icon: string, label: string, hint: string, fill: (m: Menu) => void) => {
			const b = pill.createEl("button", { cls: "mlmm-btn", attr: { type: "button" } });
			setIcon(b.createSpan({ cls: "mlmm-ic" }), icon);
			b.createSpan({ text: label });
			tip(b, hint);
			b.addEventListener("click", (e) => {
				const m = new Menu();
				fill(m);
				m.showAtMouseEvent(e);
			});
		};
		const mood = moodDef(this.prefs.mood);
		menuBtn(mood.icon, mood.label, "테마", (m) => {
			let group = "";
			for (const x of MOODS) {
				if (group && x.group !== group) m.addSeparator();
				group = x.group;
				m.addItem((i) =>
					i
						.setTitle(x.label)
						.setIcon(x.icon)
						.setChecked(x.id === this.prefs.mood)
						.onClick(() => void this.setMood(x.id)),
				);
			}
		});
		const font = mapFontDef(this.prefs.font);
		menuBtn("type", font.label, "글씨체", (m) => {
			for (const f of MAP_FONTS)
				m.addItem((i) =>
					i
						.setTitle(f.label)
						.setChecked(f.id === this.prefs.font)
						.onClick(() => void this.setFont(f.id)),
				);
		});
		menuBtn(LAYOUT_LABEL[doc.layout][1], LAYOUT_LABEL[doc.layout][0], "가지 놓는 방향", (m) => {
			for (const l of Object.keys(LAYOUT_LABEL) as Layout[])
				m.addItem((i) =>
					i
						.setTitle(LAYOUT_LABEL[l][0])
						.setIcon(LAYOUT_LABEL[l][1])
						.setChecked(doc.layout === l)
						.onClick(() => this.setLayout(l)),
				);
		});
		const icon = (parent: HTMLElement, ic: string, label: string, fn: (b: HTMLElement) => void) => {
			const b = parent.createEl("button", { cls: "clickable-icon mlmm-icbtn", attr: { type: "button", "aria-label": label } });
			setIcon(b, ic);
			b.addEventListener("click", () => fn(b));
			return b;
		};
		if (this.host.sound) {
			const snd = bar.createDiv({ cls: "mlmm-pill" });
			const toggle = (ic: string, label: string, key: "music" | "ambience" | "keys", apply: (s: FocusSound, on: boolean) => void) => {
				const b = icon(snd, ic, label, () => {
					const on = !this.prefs[key];
					this.savePrefs({ [key]: on } as Partial<MapPrefs>);
					b.toggleClass("is-off", !on);
					this.wake();
					if (this.sound) apply(this.sound, on);
				});
				b.toggleClass("is-off", !this.prefs[key]);
			};
			toggle("music", "음악", "music", (s, on) => s.setMusic(on));
			toggle("wind", "자연 소리", "ambience", (s, on) => s.setAmbience(on));
			toggle("keyboard", "타자 소리", "keys", (s, on) => s.setKeys(on));
			const vol = snd.createEl("input", { cls: "mlmm-vol", attr: { type: "range", min: "0", max: "100", "aria-label": "음량" } });
			vol.value = String(Math.round(this.prefs.volume * 100));
			vol.addEventListener("input", () => {
				const v = Number(vol.value) / 100;
				this.savePrefs({ volume: v });
				this.sound?.setVolume(v);
			});
		}
		const view = bar.createDiv({ cls: "mlmm-pill" });
		icon(view, "zoom-out", "축소 (⌘-)", () => this.zoom(1 / 1.2));
		icon(view, "zoom-in", "확대 (⌘=)", () => this.zoom(1.2));
		icon(view, "scan", "한눈에 (화면에 맞추기)", () => this.mind?.scaleFit());
		icon(view, "locate-fixed", "가운데로", () => {
			this.mind?.scale(1);
			this.mind?.toCenter();
		});
		icon(view, "circle-help", "단축키", () => this.keysHelp());
		if (this.host.moreMenu)
			icon(view, "more-horizontal", "더 보기", (b) => {
				const m = new Menu();
				this.host.moreMenu!(m);
				const r = b.getBoundingClientRect();
				m.showAtPosition({ x: r.left, y: r.bottom + 4 });
			});
	}

	private keysHelp(): void {
		const el = this.el.querySelector(".mlmm-keys");
		if (el) return void el.remove();
		const box = this.el.createDiv({ cls: "mlmm-keys" });
		const rows: [string, string][] = [
			["Tab", "하위 노드"],
			["Enter", "아래 형제 노드"],
			["⇧ Enter", "위 형제 노드"],
			["⌘ Enter", "부모 노드 끼우기"],
			["글자 · Space · F2", "노드 고치기"],
			["Enter / Esc (고치는 중)", "끝내기 / 되돌리기"],
			["⇧ Enter (고치는 중)", "노드 안에서 줄바꿈"],
			["← → ↑ ↓", "노드 옮겨 다니기"],
			["⌥ ↑ ↓", "순서 바꾸기"],
			["Delete", "지우기"],
			["⌘Z · ⌘⇧Z", "되돌리기 · 다시"],
			["⌘= · ⌘- · ⌘0", "확대 · 축소 · 원래 크기"],
			["끌기", "노드를 다른 노드 위 · 옆으로"],
		];
		for (const [k, v] of rows) {
			const r = box.createDiv({ cls: "mlmm-key" });
			r.createSpan({ cls: "mlmm-kbd", text: k });
			r.createSpan({ text: v });
		}
		box.addEventListener("click", () => box.remove());
	}

	// ─────────── menus ───────────

	private nodeMenu(e: MouseEvent, tpc: Topic): void {
		const mind = this.mind!;
		const isRoot = !!tpc.nodeObj.root;
		const m = new Menu();
		m.addItem((i) => i.setTitle("하위 노드").setIcon("corner-down-right").onClick(() => void mind.addChild()));
		if (!isRoot) {
			m.addItem((i) => i.setTitle("형제 노드").setIcon("plus").onClick(() => void mind.insertSibling("after")));
			m.addItem((i) => i.setTitle("부모 노드 끼우기").setIcon("arrow-up-left").onClick(() => void mind.insertParent()));
		}
		m.addItem((i) => i.setTitle("고치기").setIcon("pencil").onClick(() => void mind.beginEdit()));
		if (tpc.nodeObj.children?.length) {
			const open = tpc.nodeObj.expanded !== false;
			m.addItem((i) => i.setTitle(open ? "접기" : "펴기").setIcon(open ? "chevrons-down-up" : "chevrons-up-down").onClick(() => mind.expandNode(tpc as never, !open)));
		}
		if (!isRoot) {
			m.addSeparator();
			m.addItem((i) => i.setTitle("위로").setIcon("arrow-up").onClick(() => void mind.moveUpNode()));
			m.addItem((i) => i.setTitle("아래로").setIcon("arrow-down").onClick(() => void mind.moveDownNode()));
			m.addSeparator();
			m.addItem((i) =>
				i
					.setTitle("지우기")
					.setIcon("trash-2")
					.setWarning(true)
					.onClick(() => void mind.removeNodes(mind.currentNodes)),
			);
		}
		m.showAtMouseEvent(e);
	}

	private mapMenu(e: MouseEvent): void {
		const m = new Menu();
		const mind = this.mind!;
		m.addItem((i) => i.setTitle("가운데로").setIcon("locate-fixed").onClick(() => mind.toCenter()));
		m.addItem((i) => i.setTitle("한눈에").setIcon("scan").onClick(() => mind.scaleFit()));
		m.addItem((i) => i.setTitle("모두 펴기").setIcon("chevrons-up-down").onClick(() => this.expandAll(true)));
		m.addItem((i) => i.setTitle("모두 접기 (첫 가지만)").setIcon("chevrons-down-up").onClick(() => this.expandAll(false)));
		m.showAtMouseEvent(e);
	}

	private expandAll(open: boolean): void {
		const mind = this.mind;
		const doc = this.doc;
		if (!mind || !doc) return;
		this.flush();
		const walk = (n: MNode) =>
			n.children.forEach((c) => {
				c.collapsed = !open && c.children.length > 0;
				walk(c);
			});
		walk(doc.root);
		mind.refresh({ nodeData: toMe(doc.root) as never, direction: LAYOUT_DIRECTION[doc.layout] });
		this.flush();
	}

	focus(): void {
		this.mind?.container.focus({ preventScroll: true });
	}

	destroy(): void {
		this.flush();
		this.destroyed = true;
		this.sleep();
		if (this.particlesOn) this.particles?.stop();
		this.particlesOn = false;
		try {
			this.mind?.destroy();
		} catch {
			/* already gone */
		}
		this.mind = null;
		this.el.empty();
		this.releaseCss?.();
		this.releaseCss = null;
	}
}

function loadPrefs(app: App): MapPrefs {
	const raw = app.loadLocalStorage(PREFS_KEY) as unknown;
	try {
		return parseMapPrefs(typeof raw === "string" ? JSON.parse(raw) : raw);
	} catch {
		return parseMapPrefs(null);
	}
}

/** When the 집중 모드 picture is missing. */
const FALLBACK_BG: Record<FocusTheme, string> = {
	snow: "linear-gradient(180deg, #8e9cc4 0%, #b9c3e0 38%, #dfe4f2 70%, #f5f7fc 100%)",
	night: "radial-gradient(ellipse at 50% 0%, #2c3a78 0%, #141b40 45%, #070a1c 100%)",
	rain: "linear-gradient(180deg, #1d2b36 0%, #2d4150 55%, #3e5664 100%)",
};

/** Paper tooth: SVG noise tinted (r, g, b), alpha `a`, tiled. */
function grain(r: number, g: number, b: number, a: number, freq = ".85"): string {
	const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='${freq}' numOctaves='3' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 ${r}  0 0 0 0 ${g}  0 0 0 0 ${b}  0 0 0 ${a} 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>`;
	return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
}

/** Five-line staves, one every 128px (오선지). */
const STAVES = `url("data:image/svg+xml;utf8,${encodeURIComponent(
	"<svg xmlns='http://www.w3.org/2000/svg' width='10' height='128' preserveAspectRatio='none'><g stroke='rgba(95,72,50,.26)' stroke-width='.9'><line x1='0' x2='10' y1='40' y2='40'/><line x1='0' x2='10' y1='49' y2='49'/><line x1='0' x2='10' y1='58' y2='58'/><line x1='0' x2='10' y1='67' y2='67'/><line x1='0' x2='10' y1='76' y2='76'/></g></svg>",
)}")`;

const VIGNETTE = "radial-gradient(ellipse at 50% 45%, rgba(255,255,255,0) 55%, rgba(80,60,40,.16) 100%)";

export const MINDMAP_CSS = `
.mlmm { position: relative; height: 100%; min-height: 0; overflow: hidden; background: #f1e9d8; --mlmm-font: 'Nanum Pen Script', cursive; --mlmm-scale: 1; --mlmm-ink: #1f1b16; --mlmm-lw: 1; --mlmm-filter: none; }
.mlmm-bg { position: absolute; inset: 0; background-size: cover; background-position: center; }
.mlmm[data-mood="paper"] .mlmm-bg { background-color: #f1e9d8; background-image: ${grain(0.35, 0.28, 0.2, 0.09)}, radial-gradient(ellipse at 50% 40%, rgba(255,250,236,.9) 0%, rgba(241,233,216,0) 70%), radial-gradient(circle, rgba(90,70,50,.13) 1px, transparent 1.2px); background-size: 180px 180px, 100% 100%, 26px 26px; }
.mlmm[data-mood="sketch"] .mlmm-bg { background-color: #f5f3ec; background-image: ${grain(0.3, 0.3, 0.3, 0.11, ".95")}, ${VIGNETTE}; background-size: 180px 180px, 100% 100%; }
.mlmm[data-mood="score"] .mlmm-bg { background-color: #f2eadb; background-image: ${grain(0.4, 0.3, 0.2, 0.1)}, ${STAVES}, ${VIGNETTE}; background-size: 180px 180px, 100% 128px, 100% 100%; }
.mlmm[data-mood="pen"] .mlmm-bg { background-color: #f7f3e8; background-image: ${grain(0.35, 0.3, 0.25, 0.08)}, linear-gradient(to right, transparent 0 86px, rgba(196,70,70,.38) 86px 87.5px, transparent 87.5px), repeating-linear-gradient(to bottom, transparent 0 33px, rgba(70,110,170,.2) 33px 34px), ${VIGNETTE}; background-size: 180px 180px, 100% 100%, 100% 34px, 100% 100%; }
.mlmm[data-mood="charcoal"] .mlmm-bg { background-color: #c6a477; background-image: ${grain(0.32, 0.22, 0.12, 0.16, ".04 .5")}, ${grain(0.25, 0.17, 0.1, 0.12)}, radial-gradient(ellipse at 50% 45%, rgba(255,240,215,.18) 0%, rgba(60,40,20,.22) 100%); background-size: 260px 260px, 180px 180px, 100% 100%; }
.mlmm-fx { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.mlmm-shade { position: absolute; inset: 0; pointer-events: none; }
.mlmm[data-mood="snow"] .mlmm-shade { background: rgba(255,255,255,.12); }
.mlmm[data-mood="night"] .mlmm-shade, .mlmm[data-mood="rain"] .mlmm-shade { background: rgba(0,0,0,.18); }
.mlmm[data-mood="paper"] .mlmm-shade { box-shadow: inset 0 0 120px rgba(120,90,50,.18); }
.mlmm-map { position: absolute !important; inset: 0; } /* Mind Elixir sets inline position: relative on its el */
.mlmm-bar { position: absolute; top: 10px; left: 12px; right: 12px; z-index: 4; display: flex; align-items: center; gap: 8px; pointer-events: none; }
.mlmm-bar > * { pointer-events: auto; }
.mlmm-spacer { flex: 1; pointer-events: none !important; }
.mlmm-pill { display: flex; align-items: center; gap: 2px; padding: 3px; border-radius: 12px; background: rgba(255,250,240,.82); border: 1.5px solid rgba(31,27,22,.85); box-shadow: 0 3px 12px rgba(0,0,0,.12); backdrop-filter: blur(6px); color: #1f1b16; }
.mlmm .mlmm-btn { display: inline-flex; align-items: center; gap: 5px; height: auto; padding: 4px 9px; font-size: .84em; background: transparent !important; box-shadow: none !important; border: none; color: #1f1b16 !important; border-radius: 8px; cursor: pointer; }
.mlmm-btn:hover, .mlmm-icbtn:hover { background: rgba(31,27,22,.08) !important; }
.mlmm-ic { display: inline-flex; }
.mlmm-ic svg { width: 14px; height: 14px; }
.mlmm-icbtn { padding: 4px !important; color: #1f1b16 !important; }
.mlmm-icbtn.is-off { opacity: .35; }
.mlmm-vol { width: 70px; margin: 0 6px; accent-color: #1f1b16; }
.mlmm .map-container { background: transparent !important; font-family: var(--mlmm-font); }
.mlmm .map-container:focus-visible { outline: none; }

/* every node */
.mlmm .map-container .me-tpc { color: var(--mlmm-ink); font-size: calc(16px * var(--mlmm-scale)); line-height: 1.4; white-space: pre-wrap; max-width: 340px; }
.mlmm .map-container .me-root > .me-tpc { font-size: calc(24px * var(--mlmm-scale)); position: relative; }
.mlmm .map-container .me-main > .me-wrapper > .me-parent > .me-tpc { font-size: calc(18px * var(--mlmm-scale)); }
.mlmm .map-container .lines path { stroke-width: calc(2.4px * var(--mlmm-lw)); stroke-linecap: round; }
.mlmm .map-container .subLines path { stroke-width: calc(1.8px * var(--mlmm-lw)); stroke-linecap: round; }
.mlmm[data-rough="wobble"] .map-container .lines, .mlmm[data-rough="wobble"] .map-container .subLines { filter: url(#mlmm-wobble); }
.mlmm[data-rough="grain"] .map-container .lines, .mlmm[data-rough="grain"] .map-container .subLines { filter: url(#mlmm-grain); }

/* card: cream box, black border */
.mlmm[data-node="card"] .map-container .me-tpc { background: #fffaf0; border: 2px solid var(--mlmm-ink) !important; border-radius: 9px; box-shadow: 2px 3px 0 rgba(31,27,22,.18); }
.mlmm[data-node="card"] .map-container .me-root > .me-tpc { font-weight: 700; padding: 12px 24px; border-radius: 14px; box-shadow: 3px 4px 0 rgba(31,27,22,.25); }
.mlmm[data-node="card"] .map-container .me-main > .me-wrapper > .me-parent > .me-tpc { font-weight: 700; padding: 7px 16px; }

/* sketch: a box drawn twice by hand */
.mlmm[data-node="sketch"] .map-container .me-tpc { background: var(--mlmm-paper); border: none !important; border-radius: 3px; box-shadow: none; padding: 6px 14px; font-weight: 400; }
.mlmm[data-node="sketch"] .map-container .me-tpc::before, .mlmm[data-node="sketch"] .map-container .me-tpc::after { content: ""; position: absolute; pointer-events: none; border: calc(1.7px * var(--mlmm-lw)) solid var(--mlmm-ink); filter: var(--mlmm-filter); }
.mlmm[data-node="sketch"] .map-container .me-tpc::before { inset: -2px -3px; border-radius: 255px 12px 225px 12px / 12px 225px 12px 255px; }
.mlmm[data-node="sketch"] .map-container .me-tpc::after { inset: 2px -7px -3px -1px; border-width: calc(1.1px * var(--mlmm-lw)); border-radius: 12px 225px 12px 255px / 255px 12px 225px 12px; transform: rotate(-.7deg); opacity: .5; }
.mlmm[data-node="sketch"] .map-container .me-root > .me-tpc { padding: 12px 28px; }
.mlmm[data-node="sketch"] .map-container .me-root > .me-tpc::before { border-width: calc(2.3px * var(--mlmm-lw)); }

/* ink: just the words — the center circled, the main branches underlined */
.mlmm[data-node="ink"] .map-container .me-tpc { background: transparent; border: none !important; box-shadow: none; padding: 3px 9px; font-weight: 400; }
.mlmm[data-node="ink"] .map-container .me-root > .me-tpc { background: var(--mlmm-paper); }
.mlmm[data-node="ink"] .map-container .me-root > .me-tpc { padding: 14px 30px; border-radius: 50%; }
.mlmm[data-node="ink"] .map-container .me-root > .me-tpc::before, .mlmm[data-node="ink"] .map-container .me-root > .me-tpc::after { content: ""; position: absolute; pointer-events: none; border: calc(2px * var(--mlmm-lw)) solid var(--mlmm-ink); border-radius: 50%; filter: var(--mlmm-filter); }
.mlmm[data-node="ink"] .map-container .me-root > .me-tpc::before { inset: -2px -6px; transform: rotate(-2.5deg); }
.mlmm[data-node="ink"] .map-container .me-root > .me-tpc::after { inset: 3px -12px -4px -2px; border-width: calc(1.3px * var(--mlmm-lw)); border-radius: 48% 52% 46% 54%; transform: rotate(2deg); opacity: .55; }
.mlmm[data-node="ink"] .map-container .me-main > .me-wrapper > .me-parent > .me-tpc::after { content: ""; position: absolute; left: -1px; right: -1px; bottom: 0; border-bottom: calc(2px * var(--mlmm-lw)) solid var(--mlmm-ink); border-radius: 0 0 40% 60%; filter: var(--mlmm-filter); pointer-events: none; transform: rotate(-.8deg); }

/* selection and editing */
.mlmm .map-container .selected { outline: 2px dashed #b5452f; outline-offset: 5px; border-radius: 6px; }
.mlmm[data-node="card"] .map-container .selected { outline: 2.5px solid #d9643a; outline-offset: 3px; }
.mlmm .map-container #input-box { font-family: var(--mlmm-font); line-height: 1.4; border-radius: 6px; border: none; outline: 2px dashed #b5452f; outline-offset: 4px; background: rgba(255,252,244,.96) !important; color: var(--mlmm-ink) !important; white-space: pre-wrap; overflow-wrap: anywhere; max-width: 340px !important; min-width: 40px !important; }
.mlmm[data-node="card"] .map-container #input-box { border: 2px solid var(--mlmm-ink); border-radius: 9px; outline: 2.5px solid #d9643a; outline-offset: 3px; background: #fffaf0 !important; }
.mlmm .map-container .me-epd { opacity: .7; }
.mlmm .map-container .me-epd:hover { opacity: 1; }

.mlmm-keys { position: absolute; right: 12px; top: 54px; z-index: 5; background: #fffaf0; color: #1f1b16; border: 2px solid #1f1b16; border-radius: 12px; padding: 10px 14px; box-shadow: 3px 4px 0 rgba(31,27,22,.2); font-size: .84em; min-width: 270px; cursor: pointer; }
.mlmm-key { display: flex; justify-content: space-between; gap: 14px; padding: 3px 0; }
.mlmm-kbd { font-family: var(--font-monospace); color: #6b6158; white-space: nowrap; }
.mlmm .mlmm-back { display: inline-flex; align-items: center; gap: 5px; background: rgba(255,250,240,.82) !important; box-shadow: 0 3px 12px rgba(0,0,0,.12) !important; border: 1.5px solid rgba(31,27,22,.85); color: #1f1b16 !important; padding: 5px 11px; height: auto; font-size: .86em; border-radius: 12px; cursor: pointer; backdrop-filter: blur(6px); }
.mlmm .mlmm-back:hover { background: #fffaf0 !important; }
.mlmm-clock { margin-left: 8px; padding: 5px 11px; border-radius: 12px; background: rgba(255,250,240,.82); border: 1.5px solid rgba(31,27,22,.85); color: #1f1b16; font-family: var(--font-monospace); font-size: .86em; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; backdrop-filter: blur(6px); transition: color .3s; }
.mlmm-clock.is-near { color: #c2782a; }
.mlmm-clock.is-over { color: #c0392b; }
.mlmm-title { font-weight: 700; padding: 5px 12px; border-radius: 12px; background: rgba(255,250,240,.82); border: 1.5px solid rgba(31,27,22,.85); color: #1f1b16; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 40%; font-family: var(--mlmm-font); }
`;
