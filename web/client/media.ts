/** In the place of `src/morning/media.ts`: the same, but nothing is read ahead (a phone pays for its data). */
export * from "../../src/morning/media.ts";
import { MorningMedia as Base } from "../../src/morning/media.ts";

export class MorningMedia extends Base {
	override async keep(): Promise<void> {}
}
