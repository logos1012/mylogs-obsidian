/**
 * 글쓰기 집중 모드 소리 — everything is synthesized with Web Audio (no audio files ship with the plugin):
 *
 *   음악       a slow generative piece per theme that never ends and never repeats exactly:
 *                설원  soft pads + a music box in C major pentatonic
 *                별밤  warm pads + sparse low piano in D major
 *                비    lo-fi electric-piano chords + a few notes
 *   자연 소리   설원 wind · 별밤 faint wind and crickets · 비 rain and patter
 *   타자 소리   a clack per key, a deeper thock for space, a little bell for Enter
 *
 * Each can be turned off. A theme change crossfades. `stop()` fades out and closes the context.
 */

import type { FocusTheme } from "./focus-model.ts";

type Kind = "key" | "space" | "enter" | "back";

const LOOKAHEAD = 1.2;
const TICK_MS = 250;

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];

interface MusicDef {
	/** Chords as MIDI notes; one every `chordSec`. */
	chords: number[][];
	chordSec: number;
	/** Melody scale (MIDI). */
	scale: number[];
	noteGap: [number, number];
	voice: "musicbox" | "piano" | "epiano";
	padLevel: number;
	/** Rain: the chord is also struck as a rolled e-piano chord. */
	strike?: boolean;
}

const MUSIC: Record<FocusTheme, MusicDef> = {
	snow: {
		// Cmaj7 · Am7 · Fmaj7 · G6
		chords: [
			[48, 55, 64, 71],
			[45, 52, 60, 67],
			[41, 52, 57, 64],
			[43, 50, 59, 64],
		],
		chordSec: 8,
		scale: [72, 74, 76, 79, 81, 84, 86, 88, 91],
		noteGap: [0.45, 2.2],
		voice: "musicbox",
		padLevel: 0.03,
	},
	night: {
		// Dmaj9 · Bm9 · Gmaj7 · A6/9
		chords: [
			[38, 54, 57, 61, 64],
			[35, 50, 54, 57, 61],
			[43, 50, 54, 59, 62],
			[45, 52, 54, 59, 64],
		],
		chordSec: 10,
		scale: [62, 64, 66, 69, 71, 74, 76, 78],
		noteGap: [1.4, 4.2],
		voice: "piano",
		padLevel: 0.034,
	},
	rain: {
		// Dm9 · G13 · Cmaj9 · Am9
		chords: [
			[38, 53, 57, 60, 64],
			[43, 53, 57, 59, 64],
			[36, 52, 55, 59, 62],
			[33, 52, 55, 59, 60],
		],
		chordSec: 6,
		scale: [62, 64, 65, 67, 69, 72, 74],
		noteGap: [1.2, 3.6],
		voice: "epiano",
		padLevel: 0.018,
		strike: true,
	},
};

/** Everything one theme plays; faded out and dropped on a theme change. */
interface Layer {
	theme: FocusTheme;
	music: GainNode;
	amb: GainNode;
	loops: AudioScheduledSourceNode[];
	nextChord: number;
	chordIdx: number;
	nextNote: number;
	nextTick: number;
	alive: boolean;
}

export class FocusSound {
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	private keysBus: GainNode | null = null;
	private reverb: ConvolverNode | null = null;
	private noise: AudioBuffer | null = null;
	private layer: Layer | null = null;
	private timer: number | null = null;
	private lastKey = 0;
	private resumeHook: (() => void) | null = null;

	music = true;
	ambience = true;
	keys = true;
	volume = 0.6;

	constructor(private readonly win: Window = window) {}

	/** Start (call from a click so the browser allows sound). */
	start(theme: FocusTheme): void {
		const AC = (this.win as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (this.win as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!AC) return;
		if (!this.ctx) {
			const ctx = new AC();
			this.ctx = ctx;
			const comp = ctx.createDynamicsCompressor();
			comp.threshold.value = -18;
			comp.ratio.value = 3;
			comp.connect(ctx.destination);
			this.master = ctx.createGain();
			this.master.gain.value = 0;
			this.master.connect(comp);
			this.keysBus = ctx.createGain();
			this.keysBus.gain.value = 0.55;
			this.keysBus.connect(comp);
			this.reverb = ctx.createConvolver();
			this.reverb.buffer = this.impulse(3.6);
			const wet = ctx.createGain();
			wet.gain.value = 0.5;
			this.reverb.connect(wet).connect(this.master);
			this.noise = this.noiseBuffer(3);
			this.master.gain.setTargetAtTime(this.volume, ctx.currentTime, 0.6);
			this.timer = this.win.setInterval(() => this.tick(), TICK_MS);
			if (ctx.state === "suspended") this.waitForGesture();
		}
		this.setTheme(theme);
	}

	/** Browsers keep a context made without a click suspended; resume it on the first key or click. */
	private waitForGesture(): void {
		const doc = this.win.document;
		const hook = () => {
			void this.ctx?.resume();
			doc.removeEventListener("keydown", hook, true);
			doc.removeEventListener("pointerdown", hook, true);
			this.resumeHook = null;
		};
		this.resumeHook = hook;
		doc.addEventListener("keydown", hook, true);
		doc.addEventListener("pointerdown", hook, true);
	}

	setTheme(theme: FocusTheme): void {
		const ctx = this.ctx;
		if (!ctx || !this.master) return;
		if (this.layer?.theme === theme) return;
		const old = this.layer;
		if (old) this.dropLayer(old, 2.2);
		const now = ctx.currentTime;
		const music = ctx.createGain();
		const amb = ctx.createGain();
		music.gain.value = 0;
		amb.gain.value = 0;
		music.connect(this.master);
		amb.connect(this.master);
		music.gain.setTargetAtTime(this.music ? 1 : 0, now + 0.3, 1.2);
		amb.gain.setTargetAtTime(this.ambience ? 1 : 0, now + 0.1, 1.2);
		const layer: Layer = { theme, music, amb, loops: [], nextChord: now + 0.2, chordIdx: 0, nextNote: now + 1.6, nextTick: now + 0.3, alive: true };
		this.layer = layer;
		this.startAmbience(layer);
		this.tick();
	}

	setMusic(on: boolean): void {
		this.music = on;
		const l = this.layer;
		if (l && this.ctx) l.music.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.5);
	}
	setAmbience(on: boolean): void {
		this.ambience = on;
		const l = this.layer;
		if (l && this.ctx) l.amb.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.5);
	}
	setKeys(on: boolean): void {
		this.keys = on;
	}
	setVolume(v: number): void {
		this.volume = v;
		if (this.ctx && this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.15);
	}

	/** Fade out and close. */
	stop(): void {
		const ctx = this.ctx;
		if (this.timer !== null) this.win.clearInterval(this.timer);
		this.timer = null;
		if (this.resumeHook) {
			this.win.document.removeEventListener("keydown", this.resumeHook, true);
			this.win.document.removeEventListener("pointerdown", this.resumeHook, true);
			this.resumeHook = null;
		}
		if (!ctx || !this.master) return;
		this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.35);
		this.keysBus?.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
		if (this.layer) this.layer.alive = false;
		this.ctx = null;
		this.layer = null;
		this.win.setTimeout(() => void ctx.close().catch(() => {}), 1800);
	}

	// ─────────── typing ───────────

	key(kind: Kind): void {
		const ctx = this.ctx;
		if (!this.keys || !ctx || !this.keysBus || ctx.state !== "running") return;
		const nowMs = performance.now();
		if (nowMs - this.lastKey < 22) return;
		this.lastKey = nowMs;
		const t = ctx.currentTime + 0.002;
		const out = this.keysBus;
		const heavy = kind === "space" || kind === "enter";
		// the type bar hitting paper: a short bright noise burst
		this.burst(out, t, kind === "back" ? rand(3200, 4200) : rand(2200, 3400), heavy ? 0.22 : 0.17, heavy ? 0.045 : 0.03, 1.3);
		// the key going down: a low thock
		const o = ctx.createOscillator();
		const g = ctx.createGain();
		o.type = "triangle";
		const f0 = heavy ? rand(120, 140) : rand(170, 210);
		o.frequency.setValueAtTime(f0, t);
		o.frequency.exponentialRampToValueAtTime(f0 * 0.45, t + 0.05);
		g.gain.setValueAtTime(heavy ? 0.28 : 0.18, t);
		g.gain.exponentialRampToValueAtTime(0.0001, t + (heavy ? 0.09 : 0.06));
		o.connect(g).connect(out);
		o.start(t);
		o.stop(t + 0.12);
		// a second, softer click a moment later (the key coming back up)
		this.burst(out, t + rand(0.035, 0.05), rand(1500, 2200), 0.05, 0.02, 1);
		if (kind === "enter") {
			// carriage return: a slide and the little bell
			this.burst(out, t + 0.06, 900, 0.05, 0.16, 0.6);
			this.bell(out, midi(96), t + 0.16, 0.06, 1.4);
		}
	}

	// ─────────── scheduling ───────────

	private tick(): void {
		const ctx = this.ctx;
		const l = this.layer;
		if (!ctx || !l || !l.alive) return;
		const horizon = ctx.currentTime + LOOKAHEAD;
		const def = MUSIC[l.theme];
		while (l.nextChord < horizon) {
			const chord = def.chords[l.chordIdx % def.chords.length];
			if (this.music) this.chord(l, def, chord, l.nextChord);
			l.chordIdx++;
			l.nextChord += def.chordSec;
		}
		while (l.nextNote < horizon) {
			if (this.music) this.melody(l, def, l.nextNote);
			l.nextNote += rand(def.noteGap[0], def.noteGap[1]);
		}
		while (l.nextTick < horizon) {
			l.nextTick += this.ambienceEvent(l, l.nextTick);
		}
	}

	private chord(l: Layer, def: MusicDef, notes: number[], t: number): void {
		const dur = def.chordSec;
		for (const n of notes) this.pad(l.music, midi(n), t, dur, def.padLevel / Math.sqrt(notes.length / 4));
		if (def.strike) {
			notes.slice(1).forEach((n, i) => this.epiano(l.music, midi(n), t + 0.04 * i + rand(0, 0.02), 0.05, 3.2));
			if (Math.random() < 0.5) notes.slice(1).forEach((n, i) => this.epiano(l.music, midi(n), t + dur / 2 + 0.05 * i, 0.03, 2.4));
		}
	}

	private melody(l: Layer, def: MusicDef, t: number): void {
		const n = pick(def.scale);
		const v = rand(0.5, 1);
		if (def.voice === "musicbox") {
			this.bell(l.music, midi(n), t, 0.05 * v, 2.6);
			if (Math.random() < 0.3) this.bell(l.music, midi(pick(def.scale)), t + rand(0.18, 0.32), 0.035 * v, 2.2);
		} else if (def.voice === "piano") {
			this.piano(l.music, midi(n), t, 0.07 * v, 4);
			if (Math.random() < 0.25) this.piano(l.music, midi(n - 12), t, 0.04 * v, 4);
		} else this.epiano(l.music, midi(n), t, 0.06 * v, 2.8);
	}

	// ─────────── voices ───────────

	private pad(out: AudioNode, f: number, t: number, dur: number, level: number): void {
		const ctx = this.ctx!;
		const g = ctx.createGain();
		const lp = ctx.createBiquadFilter();
		lp.type = "lowpass";
		lp.frequency.value = 900;
		lp.Q.value = 0.3;
		g.gain.setValueAtTime(0, t);
		g.gain.linearRampToValueAtTime(level, t + 2.6);
		g.gain.setValueAtTime(level, t + dur);
		g.gain.linearRampToValueAtTime(0, t + dur + 3.2);
		g.connect(lp);
		lp.connect(out);
		lp.connect(this.reverb!);
		for (const [type, mul, lvl] of [["sine", 1, 1], ["triangle", 1.004, 0.45], ["sine", 0.997, 0.6]] as const) {
			const o = ctx.createOscillator();
			const og = ctx.createGain();
			o.type = type;
			o.frequency.value = f * mul;
			og.gain.value = lvl;
			o.connect(og).connect(g);
			o.start(t);
			o.stop(t + dur + 3.4);
		}
	}

	private bell(out: AudioNode, f: number, t: number, level: number, decay: number): void {
		const ctx = this.ctx!;
		const g = ctx.createGain();
		g.gain.setValueAtTime(0, t);
		g.gain.linearRampToValueAtTime(level, t + 0.004);
		g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
		g.connect(out);
		if (this.reverb) g.connect(this.reverb);
		for (const [mul, lvl, d] of [[1, 1, 1], [2, 0.28, 0.5], [3.01, 0.12, 0.25], [4.2, 0.06, 0.15]] as const) {
			const o = ctx.createOscillator();
			const og = ctx.createGain();
			o.type = "sine";
			o.frequency.value = f * mul;
			og.gain.setValueAtTime(lvl, t);
			og.gain.exponentialRampToValueAtTime(0.0001, t + decay * d);
			o.connect(og).connect(g);
			o.start(t);
			o.stop(t + decay + 0.05);
		}
	}

	private piano(out: AudioNode, f: number, t: number, level: number, decay: number): void {
		const ctx = this.ctx!;
		const g = ctx.createGain();
		const lp = ctx.createBiquadFilter();
		lp.type = "lowpass";
		lp.frequency.setValueAtTime(Math.min(5200, f * 6), t);
		lp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 1.5), t + decay);
		g.gain.setValueAtTime(0, t);
		g.gain.linearRampToValueAtTime(level, t + 0.008);
		g.gain.exponentialRampToValueAtTime(level * 0.35, t + 0.5);
		g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
		g.connect(lp);
		lp.connect(out);
		lp.connect(this.reverb!);
		for (const [type, mul, lvl] of [["triangle", 1, 1], ["sine", 2, 0.25], ["sine", 1.0015, 0.5]] as const) {
			const o = ctx.createOscillator();
			const og = ctx.createGain();
			o.type = type;
			o.frequency.value = f * mul;
			og.gain.value = lvl;
			o.connect(og).connect(g);
			o.start(t);
			o.stop(t + decay + 0.05);
		}
	}

	private epiano(out: AudioNode, f: number, t: number, level: number, decay: number): void {
		const ctx = this.ctx!;
		const g = ctx.createGain();
		const lp = ctx.createBiquadFilter();
		lp.type = "lowpass";
		lp.frequency.value = 1800;
		g.gain.setValueAtTime(0, t);
		g.gain.linearRampToValueAtTime(level, t + 0.006);
		g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
		g.connect(lp);
		lp.connect(out);
		lp.connect(this.reverb!);
		// FM tine: a sine modulated by a fast-decaying sine
		const car = ctx.createOscillator();
		const mod = ctx.createOscillator();
		const modG = ctx.createGain();
		car.frequency.value = f;
		mod.frequency.value = f * 2;
		modG.gain.setValueAtTime(f * 1.4, t);
		modG.gain.exponentialRampToValueAtTime(f * 0.05, t + 0.6);
		mod.connect(modG).connect(car.frequency);
		car.connect(g);
		// slow tremolo, the lo-fi wobble
		const trem = ctx.createOscillator();
		const tremG = ctx.createGain();
		trem.frequency.value = 4.5;
		tremG.gain.value = level * 0.15;
		trem.connect(tremG).connect(g.gain);
		for (const o of [car, mod, trem]) {
			o.start(t);
			o.stop(t + decay + 0.05);
		}
	}

	private burst(out: AudioNode, t: number, freq: number, level: number, dur: number, q: number): void {
		const ctx = this.ctx!;
		const src = ctx.createBufferSource();
		src.buffer = this.noise;
		const bp = ctx.createBiquadFilter();
		bp.type = "bandpass";
		bp.frequency.value = freq;
		bp.Q.value = q;
		const g = ctx.createGain();
		g.gain.setValueAtTime(level, t);
		g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		src.connect(bp).connect(g).connect(out);
		src.start(t, Math.random() * 2);
		src.stop(t + dur + 0.02);
	}

	// ─────────── ambience ───────────

	private loopNoise(l: Layer, type: BiquadFilterType, freq: number, q: number, level: number): { gain: GainNode; filter: BiquadFilterNode } {
		const ctx = this.ctx!;
		const src = ctx.createBufferSource();
		src.buffer = this.noise;
		src.loop = true;
		const f = ctx.createBiquadFilter();
		f.type = type;
		f.frequency.value = freq;
		f.Q.value = q;
		const g = ctx.createGain();
		g.gain.value = level;
		src.connect(f).connect(g).connect(l.amb);
		src.start(ctx.currentTime, Math.random() * 2);
		l.loops.push(src);
		return { gain: g, filter: f };
	}

	private lfo(l: Layer, target: AudioParam, rate: number, depth: number): void {
		const ctx = this.ctx!;
		const o = ctx.createOscillator();
		const g = ctx.createGain();
		o.frequency.value = rate;
		g.gain.value = depth;
		o.connect(g).connect(target);
		o.start();
		l.loops.push(o);
	}

	private startAmbience(l: Layer): void {
		if (l.theme === "snow") {
			const wind = this.loopNoise(l, "lowpass", 480, 0.9, 0.055);
			this.lfo(l, wind.filter.frequency, 0.06, 260);
			this.lfo(l, wind.gain.gain, 0.09, 0.03);
			const hiss = this.loopNoise(l, "bandpass", 2400, 0.5, 0.006);
			this.lfo(l, hiss.gain.gain, 0.13, 0.004);
		} else if (l.theme === "night") {
			const wind = this.loopNoise(l, "lowpass", 320, 0.6, 0.03);
			this.lfo(l, wind.gain.gain, 0.05, 0.015);
		} else {
			this.loopNoise(l, "highpass", 500, 0.5, 0.09);
			const body = this.loopNoise(l, "bandpass", 1100, 0.6, 0.07);
			this.lfo(l, body.gain.gain, 0.11, 0.02);
			this.loopNoise(l, "lowpass", 220, 0.7, 0.05);
		}
	}

	/** One-off ambience sound at `t`; returns seconds until the next one. */
	private ambienceEvent(l: Layer, t: number): number {
		if (!this.ambience) return 0.5;
		if (l.theme === "rain") {
			// drops on the window
			this.burst(l.amb, t, rand(2000, 6000), rand(0.01, 0.035), rand(0.01, 0.025), 2.5);
			return rand(0.03, 0.16);
		}
		if (l.theme === "night") {
			if (Math.random() < 0.35) this.cricket(l.amb, t);
			return rand(1.2, 3.5);
		}
		return 1;
	}

	private cricket(out: AudioNode, t: number): void {
		const ctx = this.ctx!;
		const f = rand(4100, 4700);
		const pulses = 2 + Math.floor(Math.random() * 3);
		for (let i = 0; i < pulses; i++) {
			const s = t + i * 0.075;
			const o = ctx.createOscillator();
			const g = ctx.createGain();
			o.frequency.value = f;
			g.gain.setValueAtTime(0, s);
			g.gain.linearRampToValueAtTime(0.006, s + 0.01);
			g.gain.linearRampToValueAtTime(0, s + 0.045);
			o.connect(g).connect(out);
			if (this.reverb) g.connect(this.reverb);
			o.start(s);
			o.stop(s + 0.06);
		}
	}

	private dropLayer(l: Layer, fade: number): void {
		const ctx = this.ctx;
		l.alive = false;
		if (!ctx) return;
		l.music.gain.setTargetAtTime(0, ctx.currentTime, fade / 4);
		l.amb.gain.setTargetAtTime(0, ctx.currentTime, fade / 4);
		const loops = l.loops;
		this.win.setTimeout(() => {
			for (const s of loops) {
				try {
					s.stop();
				} catch {
					/* already stopped */
				}
			}
			l.music.disconnect();
			l.amb.disconnect();
		}, fade * 1000 + 600);
	}

	// ─────────── buffers ───────────

	private noiseBuffer(sec: number): AudioBuffer {
		const ctx = this.ctx!;
		const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * sec), ctx.sampleRate);
		const d = buf.getChannelData(0);
		// pink-ish noise (Paul Kellet's economy filter)
		let b0 = 0,
			b1 = 0,
			b2 = 0;
		for (let i = 0; i < d.length; i++) {
			const w = Math.random() * 2 - 1;
			b0 = 0.99765 * b0 + w * 0.099046;
			b1 = 0.963 * b1 + w * 0.2965164;
			b2 = 0.57 * b2 + w * 1.0526913;
			d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
		}
		return buf;
	}

	private impulse(sec: number): AudioBuffer {
		const ctx = this.ctx!;
		const len = Math.floor(ctx.sampleRate * sec);
		const buf = ctx.createBuffer(2, len, ctx.sampleRate);
		for (let c = 0; c < 2; c++) {
			const d = buf.getChannelData(c);
			for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
		}
		return buf;
	}
}
