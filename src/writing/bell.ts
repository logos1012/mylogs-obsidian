/** 글쓰기 주제 타이머가 끝날 때 울리는 종. */

/** A short two-note bell (no files). */
export function bell(): void {
	try {
		const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!Ctx) return;
		const ctx = new Ctx();
		const t0 = ctx.currentTime;
		for (const [f, at] of [
			[880, 0],
			[1320, 0.18],
		] as const) {
			const o = ctx.createOscillator();
			const g = ctx.createGain();
			o.type = "sine";
			o.frequency.value = f;
			g.gain.setValueAtTime(0.0001, t0 + at);
			g.gain.exponentialRampToValueAtTime(0.25, t0 + at + 0.02);
			g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 1.6);
			o.connect(g).connect(ctx.destination);
			o.start(t0 + at);
			o.stop(t0 + at + 1.7);
		}
		window.setTimeout(() => void ctx.close(), 2200);
	} catch {
		/* no sound */
	}
}
