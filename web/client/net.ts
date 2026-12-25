/** Talking to the server on the mini. */

export interface Reply<T = unknown> {
	/** 0: the mini could not be reached. */
	status: number;
	body: T;
}
const LATE = 20_000;

/** Told whether the last word got through (`./main.ts` shows it). */
export const reach = { on: (_ok: boolean) => undefined as void };

export async function call<T = unknown>(path: string, body?: unknown, o: { keepalive?: boolean; ms?: number; signal?: AbortSignal } = {}): Promise<Reply<T>> {
	const stop = new AbortController();
	const timer = window.setTimeout(() => stop.abort(), o.ms ?? LATE);
	o.signal?.addEventListener("abort", () => stop.abort(), { once: true });
	try {
		const r = await fetch(path, {
			method: body === undefined ? "GET" : "POST",
			...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
			credentials: "same-origin",
			cache: "no-store",
			keepalive: o.keepalive,
			signal: stop.signal,
		});
		const v = (await r.json().catch(() => null)) as T;
		reach.on(true);
		return { status: r.status, body: v };
	} catch {
		if (!o.signal?.aborted) reach.on(false);
		return { status: 0, body: null as T };
	} finally {
		window.clearTimeout(timer);
	}
}
export const NO_REACH = "맥 미니에 닿지 못했어요";
