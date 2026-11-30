import type { SourceLine } from "../parser.ts";

/** Daily Pad drag (move strip, 시간표): a Desk day line or a Daily Pad 할 일 line. */
export const PAD_DRAG_MIME = "application/x-mylogs-pad-item";

export type PadDrag = { kind: "desk"; sl: SourceLine } | { kind: "pad"; section: string; tl: { offset: number; line: string } };
