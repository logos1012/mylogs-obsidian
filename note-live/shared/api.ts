/** What the phone and the server say to each other. */
export interface State {
	/** The whole file; null = it is not there. */
	text: string | null;
	rev: string;
	canUndo: boolean;
	canRedo: boolean;
	/** When the server saw this text (ms). */
	at: number;
}
/** A sheet drawn from the note. */
export type How = "higgsfield" | "code";
export interface Picture {
	how: How;
	name: string;
	at: number;
	/** It was drawn from the words that are in the note now. */
	same: boolean;
}
export interface Pictures {
	/** The drawing command is there. */
	ready: boolean;
	/** Claude is there to draw it in code. */
	code: boolean;
	busy: How | "";
	error: string;
	/** Credits for one sheet. */
	cost: number;
	/** All that were ever drawn, the newest first. */
	pictures: Picture[];
}
