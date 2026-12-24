/** Which tabs the top bar shows (pure; `./nav.ts` draws them). */

/** Tabs left out of the bar unless switched on in the settings (the screens stay: command, ribbon, links). */
export const OPTIONAL_TABS: Record<string, "study" | "media"> = { "mylogs-study": "study", "mylogs-media": "media" };

/** The tabs of the bar: an optional one shows when it is switched on, or while its own screen is the one open. */
export function navTabs<V extends { type: string }>(views: readonly V[], current: string, on: { study?: boolean; media?: boolean } | undefined): V[] {
	return views.filter((v) => {
		const k = OPTIONAL_TABS[v.type];
		return !k || v.type === current || on?.[k] === true;
	});
}
