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
