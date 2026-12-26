/** In the place of the 글쓰기 · 주제 글 boards and the window over other apps: those stay in Obsidian. */

class Quiet {
	open = false;
	draw(): void {}
	close(): void {}
	async leave(): Promise<void> {}
	async done(): Promise<void> {}
	async show(): Promise<boolean> {
		return false;
	}
	fulfilled(): boolean {
		return false;
	}
}
export { Quiet as BookBoard, Quiet as FloatWindow, Quiet as TopicBoard };
export const floatAvailable = () => false;
export const FLOAT_PLACE = "mylogs-morning-float-2";
