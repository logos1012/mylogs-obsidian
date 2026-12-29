/** One slow thing a book side panel waits for: what it is, since when, and what went wrong (pure, unit-tested). */
export class SideJob<W extends string> {
	waiting: "" | W = "";
	since = 0;
	problem = "";
	private turn = 0;
	private abort: AbortController | null = null;
	protected readonly changed: () => void;

	constructor(changed: () => void) {
		this.changed = changed;
	}

	/** One at a time. False when it failed, was stopped, or another one is running. */
	async run(kind: W, work: (signal: AbortSignal) => Promise<unknown>): Promise<boolean> {
		if (this.waiting) return false;
		const mine = ++this.turn;
		const ctl = new AbortController();
		this.abort = ctl;
		this.waiting = kind;
		this.problem = "";
		this.since = Date.now();
		this.changed();
		let ok = false;
		try {
			ok = (await work(ctl.signal)) !== false && mine === this.turn;
		} catch (e) {
			if (mine === this.turn) this.failed(e);
		}
		if (mine !== this.turn) return false;
		this.waiting = "";
		this.abort = null;
		this.changed();
		return ok;
	}

	protected failed(e: unknown): void {
		this.problem = e instanceof Error ? e.message : String(e);
	}

	stop(): void {
		this.turn++;
		this.abort?.abort();
		this.abort = null;
		this.waiting = "";
		this.changed();
	}
}
