/**
 * 글쓰기 집중 모드 화면: a full-window scene over Obsidian.
 *
 *   배경        the theme picture (`{요소}/99 작업실/배경/설원·별밤·비.jpg`), else a gradient
 *   효과        canvas: 눈 내림 · 반짝이는 별과 별똥별 · 빗줄기
 *   엽서        the card the editor mounts into (stamp + postmark), handwriting fonts and ruled lines
 *   막대        theme, 음악 · 자연 소리 · 타자 소리 switches, volume, font, full screen — shows on mouse move
 *
 * Opening grows the scene out of the 집중 button in a circle while the picture settles and the card
 * rises; closing runs it backwards. Sounds live in `sound.ts`.
 */

import { Menu, setIcon } from "obsidian";
import { applyInk, diffText, FONTS, type FocusPaper, type FocusPrefs, type FocusTheme, INK_MS, inkPieces, type InkRun, PAPERS, postmarkDate, THEMES, themeDef } from "./focus-model.ts";
import { FocusSound } from "./sound.ts";

const OPEN_MS = 1250;
const CLOSE_MS = 850;
const UI_IDLE_MS = 2600;
const FONT_LINK_ID = "mylogs-writing-fonts";
const FONT_URL = "https://fonts.googleapis.com/css2?family=Nanum+Pen+Script&family=Gaegu:wght@400;700&family=Gowun+Batang:wght@400;700&family=Courier+Prime:wght@400;700&family=Nanum+Gothic+Coding:wght@400;700&display=swap";

export interface SceneHost {
	prefs: FocusPrefs;
	savePrefs(p: FocusPrefs): void;
	/** Resource URL of the theme picture, or null for the gradient. */
	backgroundUrl(t: FocusTheme): string | null;
	/** The user asked to leave (button / Esc). */
	requestExit(): void;
	/** `YYYY-MM-DD` of the piece (postmark). */
	date: string;
}

export class FocusScene {
	readonly root: HTMLElement;
	/** Where the editor mounts its postcard fields. */
	readonly slot: HTMLElement;
	readonly sound: FocusSound;
	private readonly doc: Document;
	private readonly win: Window;
	private bgs: HTMLElement[] = [];
	private bgOn = 0;
	private particles: Particles;
	private stampIcon: HTMLElement;
	private uiTimer: number | null = null;
	private closed = false;
	private fsBtn: HTMLElement | null = null;
	private cleanup: (() => void)[] = [];

	constructor(
		doc: Document,
		private readonly host: SceneHost,
		origin: { x: number; y: number } | null,
	) {
		this.doc = doc;
		this.win = doc.defaultView ?? window;
		ensureFonts(doc);
		const p = host.prefs;
		const root = doc.body.createDiv({ cls: "mlwf", attr: { "data-theme": p.theme, role: "dialog", "aria-modal": "true" } });
		this.root = root;
		const ox = origin?.x ?? this.win.innerWidth - 80;
		const oy = origin?.y ?? 40;
		root.style.setProperty("--ox", `${ox}px`);
		root.style.setProperty("--oy", `${oy}px`);
		this.applyFont();
		root.dataset.paper = p.paper;

		for (let i = 0; i < 2; i++) this.bgs.push(root.createDiv({ cls: "mlwf-bg" }));
		this.paintBg(this.bgs[0], p.theme);
		this.bgs[0].addClass("is-on");
		const canvas = root.createEl("canvas", { cls: "mlwf-fx" });
		root.createDiv({ cls: "mlwf-shade" });
		this.particles = new Particles(canvas, this.win, p.theme);

		const scroll = root.createDiv({ cls: "mlwf-scroll" });
		const card = scroll.createDiv({ cls: "mlwf-card" });
		const stamp = card.createDiv({ cls: "mlwf-stamp", attr: { "aria-hidden": "true" } });
		this.stampIcon = stamp.createDiv({ cls: "mlwf-stamp-in" });
		setIcon(this.stampIcon, themeDef(p.theme).stampIcon);
		card.appendChild(postmark(doc, postmarkDate(host.date)));
		this.slot = card.createDiv({ cls: "mlwf-slot" });

		this.buildBar(root);

		this.sound = new FocusSound(this.win);
		this.sound.music = p.music;
		this.sound.ambience = p.ambience;
		this.sound.keys = p.keys;
		this.sound.volume = p.volume;

		const onMove = () => this.showUi();
		root.addEventListener("pointermove", onMove);
		root.addEventListener("keydown", (e) => this.onKey(e), true);
		const onFs = () => this.syncFs();
		doc.addEventListener("fullscreenchange", onFs);
		this.cleanup.push(() => doc.removeEventListener("fullscreenchange", onFs));
	}

	/** Animate in and start sound (call from the click). */
	open(): void {
		this.sound.start(this.host.prefs.theme);
		this.particles.start();
		this.win.requestAnimationFrame(() => this.win.requestAnimationFrame(() => this.root.addClass("is-open")));
		this.showUi();
	}

	/** Animate out, stop sound and remove. */
	close(): Promise<void> {
		if (this.closed) return Promise.resolve();
		this.closed = true;
		this.sound.stop();
		if (this.doc.fullscreenElement) void this.doc.exitFullscreen().catch(() => {});
		this.root.removeClass("is-open");
		this.root.addClass("is-closing");
		return new Promise((resolve) =>
			this.win.setTimeout(() => {
				this.destroy();
				resolve();
			}, CLOSE_MS),
		);
	}

	/** Remove now, no animation (view closed). */
	destroy(): void {
		this.closed = true;
		this.sound.stop();
		this.particles.stop();
		if (this.uiTimer !== null) this.win.clearTimeout(this.uiTimer);
		for (const f of this.cleanup) f();
		this.cleanup = [];
		this.root.remove();
	}

	get theme(): FocusTheme {
		return this.host.prefs.theme;
	}

	get isClosed(): boolean {
		return this.closed;
	}

	// ─────────── theme · prefs ───────────

	private setPrefs(next: Partial<FocusPrefs>): void {
		const p = { ...this.host.prefs, ...next };
		this.host.prefs = p;
		this.host.savePrefs(p);
	}

	setTheme(t: FocusTheme): void {
		if (t === this.host.prefs.theme) return;
		this.setPrefs({ theme: t });
		this.root.dataset.theme = t;
		const next = this.bgs[1 - this.bgOn];
		this.paintBg(next, t);
		next.addClass("is-on");
		this.bgs[this.bgOn].removeClass("is-on");
		this.bgOn = 1 - this.bgOn;
		setIcon(this.stampIcon, themeDef(t).stampIcon);
		this.particles.setTheme(t);
		this.sound.setTheme(t);
		this.root.findAll(".mlwf-theme").forEach((b) => b.toggleClass("is-on", b.dataset.theme === t));
		this.root.dispatchEvent(new CustomEvent("mlwf-theme", { detail: t }));
	}

	private paintBg(el: HTMLElement, t: FocusTheme): void {
		const url = this.host.backgroundUrl(t);
		const def = themeDef(t);
		el.style.backgroundImage = url ? `url("${url.replace(/"/g, '\\"')}"), ${def.fallback}` : def.fallback;
	}

	/** Switch the paper (and its font, when it has one). */
	setPaper(id: FocusPaper): void {
		const def = PAPERS.find((x) => x.id === id) ?? PAPERS[0];
		// The typewriter font belongs to the typewriter paper: leaving it brings the handwriting back.
		const font = def.font ?? (this.host.prefs.font === "typewriter" ? "pen" : this.host.prefs.font);
		this.setPrefs({ paper: id, font });
		this.root.dataset.paper = id;
		this.applyFont();
	}

	private applyFont(): void {
		const f = FONTS.find((x) => x.id === this.host.prefs.font) ?? FONTS[0];
		this.root.dataset.font = f.id;
		this.root.style.setProperty("--mlwf-font", f.family);
		this.root.dispatchEvent(new CustomEvent("mlwf-font"));
	}

	// ─────────── bar ───────────

	private buildBar(root: HTMLElement): void {
		const bar = root.createDiv({ cls: "mlwf-bar" });
		const exit = bar.createEl("button", { cls: "mlwf-btn mlwf-exit", attr: { type: "button" } });
		setIcon(exit.createSpan({ cls: "mlwf-ic" }), "minimize-2");
		exit.appendText("집중 끝");
		exit.addEventListener("click", () => this.host.requestExit());

		const themes = bar.createDiv({ cls: "mlwf-themes" });
		for (const t of THEMES) {
			const b = themes.createEl("button", { cls: `mlwf-btn mlwf-theme${t.id === this.host.prefs.theme ? " is-on" : ""}`, attr: { type: "button", "data-theme": t.id } });
			setIcon(b.createSpan({ cls: "mlwf-ic" }), t.icon);
			b.appendText(t.label);
			b.addEventListener("click", () => this.setTheme(t.id));
		}

		const right = bar.createDiv({ cls: "mlwf-right" });
		const toggle = (icon: string, label: string, key: "music" | "ambience" | "keys", apply: (on: boolean) => void) => {
			const b = right.createEl("button", { cls: "mlwf-btn mlwf-toggle", attr: { type: "button", "aria-label": label } });
			setIcon(b.createSpan({ cls: "mlwf-ic" }), icon);
			b.createSpan({ cls: "mlwf-tlabel", text: label });
			const sync = () => {
				const on = this.host.prefs[key];
				b.toggleClass("is-off", !on);
				b.setAttr("aria-pressed", String(on));
				b.setAttr("title", `${label} ${on ? "끄기" : "켜기"}`);
			};
			sync();
			b.addEventListener("click", () => {
				const on = !this.host.prefs[key];
				this.setPrefs({ [key]: on } as Partial<FocusPrefs>);
				apply(on);
				sync();
			});
		};
		toggle("music", "음악", "music", (on) => this.sound.setMusic(on));
		toggle("wind", "자연 소리", "ambience", (on) => this.sound.setAmbience(on));
		toggle("keyboard", "타자 소리", "keys", (on) => this.sound.setKeys(on));

		const vol = right.createEl("input", { cls: "mlwf-vol", attr: { type: "range", min: "0", max: "100", "aria-label": "음량", title: "음악 · 자연 소리 음량" } });
		vol.value = String(Math.round(this.host.prefs.volume * 100));
		vol.addEventListener("input", () => {
			const v = Number(vol.value) / 100;
			this.sound.setVolume(v);
			this.setPrefs({ volume: v });
		});

		const paper = right.createEl("button", { cls: "mlwf-btn mlwf-icon", attr: { type: "button", "aria-label": "종이", title: "종이" } });
		setIcon(paper, "sticky-note");
		paper.addEventListener("click", (ev) => {
			const m = new Menu();
			for (const x of PAPERS)
				m.addItem((i) =>
					i
						.setTitle(`${x.label} — ${x.desc}`)
						.setIcon(x.icon)
						.setChecked(x.id === this.host.prefs.paper)
						.onClick(() => this.setPaper(x.id)),
				);
			m.showAtMouseEvent(ev);
		});

		const font = right.createEl("button", { cls: "mlwf-btn mlwf-icon", attr: { type: "button", "aria-label": "글씨체", title: "글씨체" } });
		setIcon(font, "type");
		font.addEventListener("click", (ev) => {
			const m = new Menu();
			for (const f of FONTS)
				m.addItem((i) =>
					i
						.setTitle(f.label)
						.setChecked(f.id === this.host.prefs.font)
						.onClick(() => {
							this.setPrefs({ font: f.id });
							this.applyFont();
						}),
				);
			m.showAtMouseEvent(ev);
		});

		if (this.doc.fullscreenEnabled) {
			const fs = right.createEl("button", { cls: "mlwf-btn mlwf-icon", attr: { type: "button", "aria-label": "전체 화면", title: "전체 화면" } });
			setIcon(fs, "maximize");
			fs.addEventListener("click", () => {
				if (this.doc.fullscreenElement) void this.doc.exitFullscreen().catch(() => {});
				else void this.doc.documentElement.requestFullscreen().catch(() => {});
			});
			this.fsBtn = fs;
		}
	}

	private syncFs(): void {
		if (!this.fsBtn) return;
		const on = !!this.doc.fullscreenElement;
		setIcon(this.fsBtn, on ? "minimize" : "maximize");
		this.fsBtn.setAttr("aria-label", on ? "전체 화면 끝" : "전체 화면");
	}

	private showUi(): void {
		this.root.addClass("ui-on");
		if (this.uiTimer !== null) this.win.clearTimeout(this.uiTimer);
		this.uiTimer = this.win.setTimeout(() => {
			if (!this.root.querySelector(".mlwf-bar:hover, .mlwf-bar :focus")) this.root.removeClass("ui-on");
		}, UI_IDLE_MS);
	}

	private onKey(e: KeyboardEvent): void {
		if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			this.host.requestExit();
			return;
		}
		const inText = (e.target as HTMLElement | null)?.tagName === "TEXTAREA";
		if (!inText) return;
		this.root.removeClass("ui-on");
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.key === "Enter") this.sound.key("enter");
		else if (e.key === " ") this.sound.key("space");
		else if (e.key === "Backspace" || e.key === "Delete") this.sound.key("back");
		else if (e.key.length === 1 || e.key === "Process" || e.key === "Unidentified") this.sound.key("key");
	}
}

// ───────────────────────── ink mirror ─────────────────────────

/**
 * Draws the textarea's text behind it (the textarea's own text is transparent, its caret and
 * selection stay), with what was just typed fading in like ink. Both share every text metric
 * (class `mlwf-text`), so the lines wrap identically.
 */
export class InkMirror {
	private prev: string;
	private runs: InkRun[] = [];
	private clearTimer: number | null = null;

	constructor(
		private readonly ta: HTMLTextAreaElement,
		private readonly mirror: HTMLElement,
	) {
		this.prev = ta.value;
		this.render(performance.now());
		ta.addEventListener("input", () => this.update());
	}

	/** The value changed from outside (load from file): no ink. */
	reset(): void {
		this.prev = this.ta.value;
		this.runs = [];
		this.render(performance.now());
	}

	private update(): void {
		const now = performance.now();
		const next = this.ta.value;
		this.runs = applyInk(this.runs, diffText(this.prev, next), now);
		this.prev = next;
		this.render(now);
		const win = this.ta.ownerDocument.defaultView ?? window;
		if (this.clearTimer !== null) win.clearTimeout(this.clearTimer);
		this.clearTimer = win.setTimeout(() => {
			this.runs = [];
			this.render(performance.now());
		}, INK_MS + 50);
	}

	private render(now: number): void {
		const m = this.mirror;
		m.empty();
		for (const p of inkPieces(this.ta.value, this.runs, now)) {
			if (p.age === null) m.appendText(p.text);
			else {
				const s = m.createSpan({ cls: "mlwf-ink", text: p.text });
				s.style.animationDelay = `-${Math.round(p.age)}ms`;
			}
		}
		m.appendText("​");
	}
}

// ───────────────────────── particles ─────────────────────────

interface Flake {
	x: number;
	y: number;
	r: number;
	vy: number;
	phase: number;
	sway: number;
	a: number;
}
interface Star {
	x: number;
	y: number;
	r: number;
	a: number;
	speed: number;
	phase: number;
}
interface Drop {
	x: number;
	y: number;
	len: number;
	v: number;
	a: number;
}
interface Shooting {
	x: number;
	y: number;
	vx: number;
	vy: number;
	life: number;
}

/** Canvas weather: snow, twinkling stars (+ a shooting star now and then), rain. Frame-rate independent. */
export class Particles {
	private ctx: CanvasRenderingContext2D | null;
	private w = 0;
	private h = 0;
	private dpr = 1;
	private frame: number | null = null;
	private last = 0;
	private alpha = 0;
	private fadingTo: FocusTheme | null = null;
	private flakes: Flake[] = [];
	private stars: Star[] = [];
	private drops: Drop[] = [];
	private shooting: Shooting | null = null;
	private nextShoot = 6;
	private time = 0;
	private wind = 0;
	private sprite: HTMLCanvasElement;
	private ro: ResizeObserver | null = null;
	private reduced: boolean;

	constructor(
		private readonly canvas: HTMLCanvasElement,
		private readonly win: Window,
		private theme: FocusTheme,
	) {
		this.ctx = canvas.getContext("2d");
		this.reduced = !!win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
		this.sprite = canvas.ownerDocument.createElement("canvas");
		this.sprite.width = this.sprite.height = 64;
		const s = this.sprite.getContext("2d");
		if (s) {
			const g = s.createRadialGradient(32, 32, 0, 32, 32, 32);
			g.addColorStop(0, "rgba(255,255,255,1)");
			g.addColorStop(0.35, "rgba(255,255,255,.85)");
			g.addColorStop(1, "rgba(255,255,255,0)");
			s.fillStyle = g;
			s.fillRect(0, 0, 64, 64);
		}
	}

	start(): void {
		const RO = (this.win as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
		if (RO) {
			this.ro = new RO(() => this.resize());
			this.ro.observe(this.canvas);
		}
		this.resize();
		this.last = performance.now();
		const loop = (ts: number) => {
			const dt = Math.min(0.05, (ts - this.last) / 1000);
			this.last = ts;
			this.step(dt);
			this.frame = this.win.requestAnimationFrame(loop);
		};
		this.frame = this.win.requestAnimationFrame(loop);
	}

	stop(): void {
		if (this.frame !== null) this.win.cancelAnimationFrame(this.frame);
		this.frame = null;
		this.ro?.disconnect();
	}

	setTheme(t: FocusTheme): void {
		if (t === this.theme && !this.fadingTo) return;
		this.fadingTo = t;
	}

	private resize(): void {
		const r = this.canvas.getBoundingClientRect();
		this.dpr = Math.min(2, this.win.devicePixelRatio || 1);
		this.w = Math.max(1, r.width);
		this.h = Math.max(1, r.height);
		this.canvas.width = Math.round(this.w * this.dpr);
		this.canvas.height = Math.round(this.h * this.dpr);
		this.seed();
	}

	private density(per: number): number {
		const n = Math.round((this.w * this.h) / per);
		return this.reduced ? Math.round(n / 3) : n;
	}

	private seed(): void {
		const { w, h } = this;
		const rnd = (a: number, b: number) => a + Math.random() * (b - a);
		if (this.theme === "snow") {
			this.flakes = Array.from({ length: Math.min(420, this.density(5200)) }, () => {
				const r = Math.pow(Math.random(), 2.2) * 3.4 + 0.6;
				return { x: rnd(0, w), y: rnd(-h, h), r, vy: 12 + r * 13 + rnd(0, 10), phase: rnd(0, Math.PI * 2), sway: rnd(6, 22), a: rnd(0.45, 0.95) };
			});
		} else if (this.theme === "night") {
			this.stars = Array.from({ length: Math.min(260, this.density(7000)) }, () => ({
				x: rnd(0, w),
				y: Math.pow(Math.random(), 1.3) * h * 0.8,
				r: Math.pow(Math.random(), 3) * 1.8 + 0.4,
				a: rnd(0.3, 0.95),
				speed: rnd(0.6, 2.4),
				phase: rnd(0, Math.PI * 2),
			}));
		} else {
			this.drops = Array.from({ length: Math.min(380, this.density(4200)) }, () => ({ x: rnd(-w * 0.1, w * 1.1), y: rnd(-h, h), len: rnd(12, 30), v: rnd(700, 1100), a: rnd(0.12, 0.38) }));
		}
	}

	private step(dt: number): void {
		const ctx = this.ctx;
		if (!ctx) return;
		this.time += dt;
		// theme crossfade: fade out, reseed, fade in
		if (this.fadingTo) {
			this.alpha = Math.max(0, this.alpha - dt * 1.6);
			if (this.alpha === 0) {
				this.theme = this.fadingTo;
				this.fadingTo = null;
				this.shooting = null;
				this.seed();
			}
		} else this.alpha = Math.min(1, this.alpha + dt * 0.7);
		ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		ctx.clearRect(0, 0, this.w, this.h);
		ctx.globalAlpha = 1;
		if (this.theme === "snow") this.drawSnow(ctx, dt);
		else if (this.theme === "night") this.drawNight(ctx, dt);
		else this.drawRain(ctx, dt);
	}

	private drawSnow(ctx: CanvasRenderingContext2D, dt: number): void {
		this.wind = Math.sin(this.time * 0.12) * 14 + Math.sin(this.time * 0.37) * 6;
		const { w, h } = this;
		for (const f of this.flakes) {
			f.y += f.vy * dt * (this.reduced ? 0.5 : 1);
			f.phase += dt * 0.9;
			f.x += (this.wind * (f.r / 3) + Math.sin(f.phase) * f.sway * 0.35) * dt;
			if (f.y - f.r > h) {
				f.y = -f.r * 4;
				f.x = Math.random() * w;
			}
			if (f.x < -20) f.x = w + 10;
			else if (f.x > w + 20) f.x = -10;
			const d = f.r * 3.2;
			ctx.globalAlpha = f.a * this.alpha;
			ctx.drawImage(this.sprite, f.x - d / 2, f.y - d / 2, d, d);
		}
	}

	private drawNight(ctx: CanvasRenderingContext2D, dt: number): void {
		for (const s of this.stars) {
			const tw = 0.55 + 0.45 * Math.sin(this.time * s.speed + s.phase);
			ctx.globalAlpha = s.a * tw * this.alpha;
			const d = s.r * 4.5;
			ctx.drawImage(this.sprite, s.x - d / 2, s.y - d / 2, d, d);
			if (s.r > 1.5 && tw > 0.85) {
				// a little cross sparkle on the brightest
				ctx.globalAlpha = (tw - 0.85) * 3 * s.a * this.alpha;
				ctx.fillStyle = "#fff";
				ctx.fillRect(s.x - d, s.y - 0.4, d * 2, 0.8);
				ctx.fillRect(s.x - 0.4, s.y - d, 0.8, d * 2);
			}
		}
		if (this.reduced) return;
		this.nextShoot -= dt;
		if (!this.shooting && this.nextShoot <= 0) {
			const fromLeft = Math.random() < 0.5;
			this.shooting = { x: fromLeft ? Math.random() * this.w * 0.5 : this.w * (0.5 + Math.random() * 0.5), y: Math.random() * this.h * 0.35, vx: (fromLeft ? 1 : -1) * (520 + Math.random() * 260), vy: 200 + Math.random() * 120, life: 1 };
			this.nextShoot = 7 + Math.random() * 12;
		}
		const sh = this.shooting;
		if (sh) {
			sh.x += sh.vx * dt;
			sh.y += sh.vy * dt;
			sh.life -= dt * 1.1;
			const tail = 0.18;
			const g = ctx.createLinearGradient(sh.x, sh.y, sh.x - sh.vx * tail, sh.y - sh.vy * tail);
			g.addColorStop(0, "rgba(255,255,255,.95)");
			g.addColorStop(1, "rgba(255,255,255,0)");
			ctx.globalAlpha = Math.max(0, sh.life) * this.alpha;
			ctx.strokeStyle = g;
			ctx.lineWidth = 1.6;
			ctx.beginPath();
			ctx.moveTo(sh.x, sh.y);
			ctx.lineTo(sh.x - sh.vx * tail, sh.y - sh.vy * tail);
			ctx.stroke();
			if (sh.life <= 0) this.shooting = null;
		}
	}

	private drawRain(ctx: CanvasRenderingContext2D, dt: number): void {
		const { w, h } = this;
		const slant = -0.12;
		ctx.lineCap = "round";
		ctx.strokeStyle = "rgba(210,225,240,1)";
		ctx.lineWidth = 1;
		for (const d of this.drops) {
			d.y += d.v * dt * (this.reduced ? 0.4 : 1);
			d.x += d.v * slant * dt * (this.reduced ? 0.4 : 1);
			if (d.y - d.len > h) {
				d.y = -d.len - Math.random() * h * 0.3;
				d.x = Math.random() * w * 1.2;
			}
			ctx.globalAlpha = d.a * this.alpha;
			ctx.beginPath();
			ctx.moveTo(d.x, d.y);
			ctx.lineTo(d.x - d.len * slant, d.y - d.len);
			ctx.stroke();
		}
	}
}

// ───────────────────────── bits ─────────────────────────

export function ensureFonts(doc: Document): void {
	if (doc.getElementById(FONT_LINK_ID)) return;
	const l = doc.head.createEl("link", { attr: { id: FONT_LINK_ID, rel: "stylesheet", href: FONT_URL } });
	l.addEventListener("error", () => l.remove());
}

/** A round postmark with the date and wavy cancel lines. */
function postmark(doc: Document, date: string): SVGElement {
	const NS = "http://www.w3.org/2000/svg";
	const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>, parent: Element): SVGElementTagNameMap[K] => {
		const e = doc.createElementNS(NS, tag);
		for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
		parent.appendChild(e);
		return e;
	};
	const svg = doc.createElementNS(NS, "svg");
	svg.setAttribute("viewBox", "0 0 190 80");
	svg.setAttribute("class", "mlwf-postmark");
	svg.setAttribute("aria-hidden", "true");
	for (let i = 0; i < 4; i++) el("path", { d: `M0 ${22 + i * 12} q 10 -6 20 0 t 20 0 t 20 0 t 20 0 t 20 0 t 20 0`, fill: "none" }, svg);
	el("circle", { cx: "150", cy: "40", r: "34", fill: "none" }, svg);
	el("circle", { cx: "150", cy: "40", r: "27", fill: "none", "stroke-dasharray": "2 3" }, svg);
	const t1 = el("text", { x: "150", y: "36", "text-anchor": "middle" }, svg);
	t1.textContent = "MyLogs";
	const t2 = el("text", { x: "150", y: "50", "text-anchor": "middle", class: "mlwf-pm-date" }, svg);
	t2.textContent = date;
	return svg;
}

export const OPEN_DURATION = OPEN_MS;
