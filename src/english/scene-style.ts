/**
 * 「오늘의 장면」의 두 목록 (내가 궁금했던 표현 · 핵심 표현), one set of rules for both screens. The colours
 * are variables each screen gives (`--mlsc-line` · `--mlsc-soft` · `--mlsc-muted` · `--mlsc-accent`).
 */
export const SCENE_CSS = `
.mlsc-asked, .mlsc-keys { width: min(100%, 780px); }
.mlsc-asked:empty, .mlsc-keys:empty { display: none; }
.mlsc-asked { margin-bottom: 16px; }
.mlsc-keys { margin-top: 16px; }
.mlsc-h { font-size: 14px; font-weight: 600; color: var(--mlsc-accent); margin-bottom: 8px; }
.mlsc-list { display: grid; gap: 6px; }
.mlsc-row { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; padding: 10px 14px; border: 1px solid var(--mlsc-line); border-radius: 12px; background: var(--mlsc-soft); }
.mlsc-row.is-done .mlsc-t { opacity: .65; }
.mlsc-t { min-width: 0; flex: 1; display: grid; gap: 3px; overflow-wrap: anywhere; }
.mlsc-en { font-size: 18px; font-weight: 700; line-height: 1.45; }
.mlsc-ko { font-size: 15px; line-height: 1.55; }
.mlsc-note { font-size: 13.5px; color: var(--mlsc-muted); line-height: 1.55; }
.mlsc-row button.mlsc-ex { display: grid; gap: 1px; height: auto; margin-top: 3px; padding: 4px 0 4px 10px; border: 0; border-left: 2px solid var(--mlsc-line); border-radius: 0; background: transparent; box-shadow: none; color: inherit; font-size: 15px; line-height: 1.55; text-align: left; white-space: normal; justify-content: start; cursor: pointer; }
.mlsc-row button.mlsc-tick { flex: none; }
.mlsc-more { margin-top: 8px; }
.mlsc-more summary { cursor: pointer; color: var(--mlsc-accent); font-size: 14.5px; margin-bottom: 6px; }
`;
