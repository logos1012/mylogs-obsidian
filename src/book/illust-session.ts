/**
 * 삽화 — one dialog's way from a passage to a picture: 제안 → 수정 → 프롬프트 → 그리기.
 * The two outside calls (AI engine, Higgsfield) and the download are injected. Nothing here stores
 * anything: the picture stays in memory until the writer puts it in the manuscript.
 */

import { AI_SYSTEM, type ArtKind, type ArtSettings, composePrompt, parseProposals, parseScene, privateText, proposalRequest, promptRequest, refreshPrompt, type Round, withoutAddresses } from "./illust-model.ts";

export interface Picture {
	bytes: ArrayBuffer;
	type: string;
}

export interface SessionDeps {
	/** The settings as they are now (they may be edited while the dialog is open). */
	settings(): Promise<ArtSettings>;
	ask(prompt: string, o: { instructions: string; signal: AbortSignal }): Promise<string>;
	/** One paid job; resolves the temporary address of the result. */
	generate(settings: ArtSettings, prompt: string, signal: AbortSignal): Promise<string>;
	download(url: string): Promise<Picture>;
}

export const PRIVATE_WARNING = "이메일이나 전화번호는 빼 주세요. 이 글은 밖으로 보내져요.";

const shared = (s: ArtSettings) => JSON.stringify([s.style, s.notes, !!s.refs.length]);

export class IllustSession {
	readonly kind: ArtKind = "illustration";
	subject = "";
	wish = "";
	rounds: Round[] = [];
	proposals: string[] = [];
	/** The proposal in hand, maybe edited. */
	chosen = "";
	prompt = "";
	/** The model of the last picture. */
	model = "";
	picture: Picture | null = null;
	/** A paid result that could not be fetched yet. Memory only. */
	private address = "";
	private abort: AbortController | null = null;
	/** The settings the prompt was put together with. */
	private made = "";
	private readonly deps: SessionDeps;

	constructor(deps: SessionDeps) {
		this.deps = deps;
	}

	get busy(): boolean {
		return !!this.abort;
	}
	get unfetched(): boolean {
		return !!this.address;
	}

	/** Run one outside call. Its answer is dropped when it was cancelled in the meantime. */
	private async run<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
		if (this.abort) return null;
		const ctl = new AbortController();
		this.abort = ctl;
		try {
			const v = await work(ctl.signal);
			return ctl.signal.aborted ? null : v;
		} catch (e) {
			if (ctl.signal.aborted) return null;
			throw new Error(withoutAddresses(e instanceof Error ? e.message : String(e)));
		} finally {
			if (this.abort === ctl) this.abort = null;
		}
	}

	cancel(): void {
		this.abort?.abort();
		this.abort = null;
	}

	/** Ask for three scenes; `request` is what the writer wants changed about the ones shown. */
	async propose(request = ""): Promise<boolean> {
		if (privateText(`${this.subject}\n${this.wish}\n${this.chosen}\n${request}`)) throw new Error(PRIVATE_WARNING);
		const rounds = this.proposals.length ? [...this.rounds, { proposals: this.proposals, picked: this.chosen.trim(), request: request.trim() }] : this.rounds;
		const got = await this.run(async (signal) => {
			const settings = await this.deps.settings();
			return parseProposals(await this.deps.ask(proposalRequest({ subject: this.subject, wish: this.wish, settings, rounds }), { instructions: AI_SYSTEM, signal }));
		});
		if (!got) return false;
		this.rounds = rounds;
		this.proposals = got;
		this.chosen = "";
		return true;
	}

	async writePrompt(): Promise<boolean> {
		const proposal = this.chosen.trim();
		if (!proposal) throw new Error("제안을 하나 골라 주세요.");
		if (privateText(`${this.subject}\n${proposal}`)) throw new Error(PRIVATE_WARNING);
		const got = await this.run(async (signal) => {
			const settings = await this.deps.settings();
			const scene = parseScene(await this.deps.ask(promptRequest({ subject: this.subject, wish: this.wish, settings, rounds: this.rounds }, proposal), { instructions: AI_SYSTEM, signal }));
			this.made = shared(settings);
			return composePrompt(scene, settings);
		});
		if (!got) return false;
		this.prompt = got;
		return true;
	}

	/** Start from what made a picture before (바꾸기). */
	async recall(prompt: string, proposal: string): Promise<void> {
		this.chosen = proposal;
		this.proposals = proposal ? [proposal] : [];
		const settings = await this.deps.settings();
		this.made = shared(settings);
		this.prompt = refreshPrompt(prompt, settings);
	}

	/** The book's look may have been edited: put the prompt together again. Untouched when it was not. */
	async refresh(): Promise<void> {
		if (!this.prompt) return;
		const settings = await this.deps.settings();
		if (shared(settings) === this.made) return;
		this.made = shared(settings);
		this.prompt = refreshPrompt(this.prompt, settings);
	}

	/** One picture from the prompt as shown. */
	async draw(): Promise<boolean> {
		const prompt = this.prompt.trim();
		if (!prompt) throw new Error("프롬프트가 비었어요.");
		if (privateText(prompt)) throw new Error(PRIVATE_WARNING);
		const made = await this.run(async (signal) => {
			const settings = await this.deps.settings();
			return { url: await this.deps.generate(settings, prompt, signal), model: settings.model };
		});
		if (!made) return false;
		this.model = made.model;
		this.address = made.url;
		return this.fetchResult();
	}

	/** Fetch the paid result (again, when the first try failed: no second job). */
	async fetchResult(): Promise<boolean> {
		const url = this.address;
		if (!url) return false;
		const got = await this.run(() => this.deps.download(url));
		if (!got) return false;
		this.picture = got;
		this.address = "";
		return true;
	}

	/** Give up a result that never arrived; the picture before it stays. */
	dropUnfetched(): void {
		this.address = "";
	}

	discard(): void {
		this.picture = null;
		this.address = "";
	}
}
