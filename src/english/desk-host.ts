/**
 * The 영어 스튜디오's 「오늘」 is the same desk as 「아침 시작」 영어 (`../morning/do-english.ts`). This is
 * what that desk asks of its screen, here: the day is kept only while the tab is open (cards, lessons
 * and records are in the vault), and 복습 goes up to the studio's own limit of the day.
 */

import type MyLogsPlugin from "../main.ts";
import type { DoHost } from "../morning/do-view.ts";
import type { MorningDay } from "../morning/model.ts";
import { DAILY_REVIEW_CAP } from "./model.ts";
import { MORNING_REVIEWS } from "../morning/eng-model.ts";
import { todayIso } from "./store.ts";

export function studioDesk(plugin: MyLogsPlugin, repaint: () => void): DoHost {
	const fresh = (): MorningDay => ({ log: {}, eng: { more: DAILY_REVIEW_CAP - MORNING_REVIEWS } });
	let date = todayIso();
	let day = fresh();
	return {
		plugin,
		get date() {
			return date;
		},
		day() {
			if (date !== todayIso()) {
				date = todayIso();
				day = fresh();
			}
			return day;
		},
		change(fn) {
			day = fn(this.day());
		},
		active: () => undefined,
		repaint,
		again: () => false,
		say: () => undefined,
		left: () => 0,
		open: (go) => void go(),
	};
}
