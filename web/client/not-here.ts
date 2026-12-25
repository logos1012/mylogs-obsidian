/** In the place of 글쓰기 · 주제 글 · 마인드맵 and the window over other apps: those stay in Obsidian. */

class Quiet {
	onState?: () => void;
	open = false;
	draw(): void {}
	mount(): void {}
	refresh(): void {}
	shut(): void {}
	close(): void {}
	async leave(): Promise<void> {}
	async done(): Promise<void> {}
	async show(): Promise<boolean> {
		return false;
	}
	fulfilled(): boolean {
		return false;
	}
	mapSource(): null {
		return null;
	}
}
export { Quiet as BookWrite, Quiet as FloatWindow, Quiet as MapSide, Quiet as TopicWrite };
export const floatAvailable = () => false;
export const FLOAT_PLACE = "mylogs-morning-float-2";
