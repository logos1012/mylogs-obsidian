/**
 * The music of the morning: one quiet track that goes round without a gap, and a slow change to the
 * other one. Starts with the screen; where no sound may start before a click, `wake` starts it at
 * the first one. `stop` leaves nothing behind.
 */

export type Track = "morning" | "focus";

/** Fade in and out, seconds. */
const FADE = 2;
/** From one track to the other. */
const CROSS = 4;
const LAST = 0.8;

/**
 * The part of a decoded track to repeat, seconds. The files are cut so their end runs into their start,
 * but some decoders keep the silence AAC puts around the sound (up to about a tenth of a second):
 * that silence is left out. A track that is quiet by itself is not cut further.
 */
export function loopRange(channels: Float32Array[], rate: number): { start: number; end: number } {
	const n = Math.min(...channels.map((c) => c.length));
	const most = Math.min(Math.floor(rate * 0.12), Math.floor(n / 4));
	const still = (i: number) => channels.every((c) => Math.abs(c[i]) < 1e-4);
	let a = 0;
	while (a < most && still(a)) a++;
	let b = 0;
	while (b < most && still(n - 1 - b)) b++;
	// silence to the limit is the music's own
	return { start: (a === most ? 0 : a) / rate, end: (n - (b === most ? 0 : b)) / rate };
}

interface Playing {
	track: Track;
	source: AudioBufferSourceNode;
	gain: GainNode;
}

export class MorningMusic {
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	private playing: Playing | null = null;
	private want: Track | null = null;
	/** Decoded tracks: about 60 MB each, dropped with `stop`. */
	private readonly buffers = new Map<Track, Promise<AudioBuffer>>();
	private pause: ReturnType<typeof setTimeout> | null = null;
	on = true;
	volume = 0.25;
	/** Another sound is playing (집중 모드): silent until it ends. */
	private hushed = false;
	private readonly read: (t: Track) => Promise<ArrayBuffer>;

	constructor(read: (t: Track) => Promise<ArrayBuffer>) {
		this.read = read;
	}

	/** Play `track` from now on. The first call has to come from a click or a key. */
	play(track: Track): void {
		this.want = track;
		if (!this.on) return;
		if (!this.ctx) {
			const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			if (!AC) return;
			this.ctx = new AC();
			this.master = this.ctx.createGain();
			this.master.gain.value = this.level;
			this.master.connect(this.ctx.destination);
		}
		void this.ctx.resume().catch(() => undefined);
		if (this.playing?.track !== track) void this.change(track);
	}

	/** The sound could not start by itself: try again now that there was a click or a key. */
	wake(): void {
		if (this.ctx && this.on && !this.hushed && this.ctx.state === "suspended") void this.ctx.resume().catch(() => undefined);
	}
	/** "running" when sound can be heard, "suspended" when the platform holds it back, "" when nothing was started. */
	get state(): string {
		return this.ctx?.state ?? "";
	}

	private get level(): number {
		// what is heard goes up faster than the number: the low end of the slider gets more room
		return this.on && !this.hushed ? this.volume ** 1.6 : 0;
	}

	private buffer(track: Track, ctx: AudioContext): Promise<AudioBuffer> {
		const hit = this.buffers.get(track);
		if (hit) return hit;
		const p = this.read(track).then((b) => ctx.decodeAudioData(b));
		this.buffers.set(track, p);
		p.catch(() => this.buffers.delete(track));
		return p;
	}

	private async change(track: Track): Promise<void> {
		const ctx = this.ctx;
		if (!ctx || !this.master) return;
		let buffer: AudioBuffer;
		try {
			buffer = await this.buffer(track, ctx);
		} catch {
			return; // no sound today
		}
		// closed, or something else was asked for while it was read
		if (this.ctx !== ctx || !this.master || this.want !== track || this.playing?.track === track) return;
		const old = this.playing;
		const fade = old ? CROSS : FADE;
		const now = ctx.currentTime;
		const source = ctx.createBufferSource();
		source.buffer = buffer;
		source.loop = true;
		const range = loopRange(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)), buffer.sampleRate);
		source.loopStart = range.start;
		source.loopEnd = range.end;
		const gain = ctx.createGain();
		gain.gain.setValueAtTime(0, now);
		gain.gain.linearRampToValueAtTime(1, now + fade);
		source.connect(gain).connect(this.master);
		source.start(now, range.start);
		this.playing = { track, source, gain };
		if (old) {
			hold(old.gain, now);
			old.gain.gain.linearRampToValueAtTime(0, now + fade);
			old.source.stop(now + fade + 0.1);
			old.source.onended = () => old.gain.disconnect();
			this.buffers.delete(old.track);
		}
	}

	private glide(seconds: number): void {
		if (!this.ctx || !this.master) return;
		hold(this.master, this.ctx.currentTime);
		this.master.gain.linearRampToValueAtTime(this.level, this.ctx.currentTime + seconds);
	}

	setVolume(v: number): void {
		this.volume = Math.min(1, Math.max(0, v));
		this.glide(0.15);
	}

	setOn(on: boolean): void {
		this.on = on;
		if (on && this.want) this.play(this.want);
		this.settle();
	}

	hush(on: boolean): void {
		if (this.hushed === on) return;
		this.hushed = on;
		this.settle();
	}

	/** Fade to where it should be; a silent context sleeps. */
	private settle(): void {
		const ctx = this.ctx;
		if (!ctx) return;
		if (this.pause) clearTimeout(this.pause);
		this.pause = null;
		if (this.level) void ctx.resume().catch(() => undefined);
		else this.pause = setTimeout(() => void ctx.suspend().catch(() => undefined), (FADE + 0.2) * 1000);
		this.glide(FADE);
	}

	/** Fade out and let everything go. */
	stop(): void {
		const { ctx, master } = this;
		if (this.pause) clearTimeout(this.pause);
		this.pause = null;
		this.ctx = this.master = this.playing = this.want = null;
		this.buffers.clear();
		if (!ctx || !master) return;
		hold(master, ctx.currentTime);
		master.gain.linearRampToValueAtTime(0, ctx.currentTime + LAST);
		setTimeout(() => void ctx.close().catch(() => undefined), LAST * 1000 + 100);
	}
}

/** Stop a running ramp where it is now. */
function hold(g: GainNode, now: number): void {
	const v = g.gain.value;
	g.gain.cancelScheduledValues(now);
	g.gain.setValueAtTime(v, now);
}
