/**
 * The last versions of the running note, kept outside the vault. It only looks on: whoever writes the
 * file (Duet, Obsidian, the phone, `note undo`), the text that comes is put on top, and a text that is the
 * one before, or the one that was taken back, is a step back or forward.
 */

import { randomBytes } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { bodyOf } from "../shared/outline.ts";

export const MOST = 50;
export interface Versions {
	past: string[];
	undone: string[];
}

export function saw(v: Versions, text: string): Versions {
	const body = bodyOf(text);
	const past = [...v.past];
	const undone = [...v.undone];
	if (past[past.length - 1] === body) return v;
	if (past.length > 1 && past[past.length - 2] === body) {
		undone.push(past.pop()!);
		return { past, undone: undone.slice(-MOST) };
	}
	past.push(body);
	if (undone[undone.length - 1] === body) undone.pop();
	else undone.length = 0;
	return { past: past.slice(-MOST), undone };
}

/** The body to go back to from `text` (null = the file is gone): the version before it. */
export function before(v: Versions, text: string | null): string | null {
	const top = v.past[v.past.length - 1];
	if (top === undefined) return null;
	if (text === null || bodyOf(text) !== top) return top;
	return v.past[v.past.length - 2] ?? null;
}

const texts = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string").slice(-MOST) : []);
export async function loadVersions(file: string): Promise<Versions> {
	try {
		const o = JSON.parse(await readFile(file, "utf8")) as Partial<Versions>;
		return { past: texts(o.past), undone: texts(o.undone) };
	} catch {
		return { past: [], undone: [] };
	}
}
export async function saveVersions(file: string, v: Versions): Promise<void> {
	const temp = `${file}.${randomBytes(4).toString("hex")}`;
	await writeFile(temp, JSON.stringify(v), { mode: 0o600 });
	await rename(temp, file);
}
