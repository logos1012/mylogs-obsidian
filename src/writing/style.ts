/**
 * 글쓰기 스튜디오 styles. Kept with the view (added on open, removed on close) instead of `styles.css`,
 * like the other studios, so this screen can be built without touching the shared stylesheet.
 */
export const WRITING_CSS = `
.mlw { padding: 0 !important; outline: none; }
.mlw-faint { color: var(--text-faint); }
.mlw-ic { display: inline-flex; }
.mlw-ic svg { width: 15px; height: 15px; }
.mlw-empty { margin: 40px auto; max-width: 520px; padding: 28px; text-align: center; color: var(--text-muted); border: 1px dashed var(--background-modifier-border); border-radius: 12px; }
.mlw-empty p { margin: 6px 0; }
.mlw-empty button { margin-top: 10px; }

/* ── 서재 ── */
.mlw-lib { max-width: 1080px; margin: 0 auto; padding: 20px 24px 60px; }
.mlw-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.mlw-h { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; flex: 1; }
.mlw-h h2 { margin: 0; font-size: 1.45em; }
.mlw-chip { font-size: .82em; padding: 3px 10px; border-radius: 999px; background: var(--background-modifier-hover); color: var(--text-muted); }
.mlw-new { display: inline-flex; align-items: center; gap: 6px; }
.mlw-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 18px; }
.mlw-seg { display: inline-flex; padding: 3px; gap: 2px; border-radius: 9px; background: var(--background-modifier-hover); }
.mlw-seg-btn { display: inline-flex; align-items: center; gap: 6px; background: none !important; box-shadow: none !important; border: none; border-radius: 7px; padding: 5px 12px; height: auto; color: var(--text-muted); cursor: pointer; font-size: .9em; }
.mlw-seg-btn.is-on { background: var(--background-primary) !important; color: var(--text-normal); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,.08) !important; }
.mlw-search { flex: 1; min-width: 160px; max-width: 320px; margin-left: auto; }

/* 카드 */
.mlw-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 14px; }
.mlw-card { display: flex; flex-direction: column; gap: 8px; min-height: 170px; padding: 18px 18px 14px; border-radius: 12px; border: 1px solid var(--background-modifier-border); background: var(--background-primary); cursor: pointer; transition: border-color .12s, box-shadow .12s, transform .12s; }
.mlw-card:hover, .mlw-card:focus-visible { border-color: var(--interactive-accent); box-shadow: 0 4px 14px rgba(0,0,0,.06); transform: translateY(-1px); outline: none; }
.mlw-card-title { font-weight: 650; font-size: 1.05em; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.mlw-card-text { flex: 1; color: var(--text-muted); font-size: .88em; line-height: 1.6; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.mlw-card-foot { display: flex; justify-content: space-between; color: var(--text-faint); font-size: .78em; }
.is-untitled { color: var(--text-faint); font-weight: 500; }

/* 리스트 */
.mlw-month { margin-bottom: 22px; }
.mlw-month-h { display: flex; align-items: baseline; gap: 10px; padding: 0 4px 6px; border-bottom: 1px solid var(--background-modifier-border); margin-bottom: 4px; font-weight: 650; }
.mlw-month-h .mlw-faint { font-weight: 400; font-size: .82em; }
.mlw-row { display: flex; align-items: center; gap: 14px; padding: 10px 6px; border-radius: 8px; cursor: pointer; }
.mlw-row:hover, .mlw-row:focus-visible { background: var(--background-modifier-hover); outline: none; }
.mlw-row-day { width: 34px; flex: none; text-align: center; }
.mlw-row-d { font-size: 1.15em; font-weight: 650; line-height: 1.1; }
.mlw-row-w { font-size: .72em; color: var(--text-faint); }
.mlw-row-main { flex: 1; min-width: 0; }
.mlw-row-title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlw-row-text { color: var(--text-muted); font-size: .86em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }
.mlw-row-n { flex: none; color: var(--text-faint); font-size: .8em; }

/* 날짜 */
.mlw-cal-nav { display: flex; align-items: center; gap: 6px; margin-bottom: 10px; flex-wrap: wrap; }
.mlw-cal-title { font-weight: 650; font-size: 1.1em; min-width: 110px; text-align: center; }
.mlw-cal-today { font-size: .82em; padding: 3px 10px; height: auto; }
.mlw-cal-stats { margin-left: auto; font-size: .85em; }
.mlw-cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); border-top: 1px solid var(--background-modifier-border); border-left: 1px solid var(--background-modifier-border); border-radius: 10px; overflow: hidden; }
.mlw-cal-wd { padding: 6px; text-align: center; font-size: .78em; color: var(--text-muted); background: var(--background-secondary); border-right: 1px solid var(--background-modifier-border); border-bottom: 1px solid var(--background-modifier-border); }
.mlw-cal-cell { min-height: 104px; padding: 5px 5px 6px; border-right: 1px solid var(--background-modifier-border); border-bottom: 1px solid var(--background-modifier-border); display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.mlw-cal-cell.is-out { background: var(--background-secondary); }
.mlw-cal-cell.is-out .mlw-cal-day { color: var(--text-faint); }
.mlw-cal-day { font-size: .8em; color: var(--text-muted); padding: 1px 4px; align-self: flex-start; border-radius: 999px; }
.mlw-cal-cell.is-today .mlw-cal-day { background: var(--interactive-accent); color: var(--text-on-accent); font-weight: 600; }
.mlw-cal-item { font-size: .78em; line-height: 1.35; padding: 3px 6px; border-radius: 5px; background: rgba(var(--interactive-accent-rgb, 120, 100, 220), .12); color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
.mlw-cal-item:hover { background: rgba(var(--interactive-accent-rgb, 120, 100, 220), .22); }
.mlw-cal-more { font-size: .74em; color: var(--text-muted); padding: 0 6px; cursor: pointer; }
.mlw-cal-more:hover { color: var(--text-normal); }

/* ── 쓰기 ── */
.mlw-write { display: flex; height: 100%; min-height: 0; }
.mlw-side { width: 250px; flex: none; border-right: 1px solid var(--background-modifier-border); background: var(--background-secondary); overflow-y: auto; transition: width .15s, opacity .15s; }
.mlw-write.is-side-closed .mlw-side { width: 0; opacity: 0; border-right: none; overflow: hidden; }
.mlw-side-h { padding: 14px 14px 6px; font-size: .82em; color: var(--text-muted); }
.mlw-side-list { padding: 0 8px 30px; }
.mlw-side-month { font-size: .74em; color: var(--text-faint); padding: 12px 6px 4px; }
.mlw-side-item { padding: 8px 8px; border-radius: 7px; cursor: pointer; }
.mlw-side-item:hover { background: var(--background-modifier-hover); }
.mlw-side-item.is-on { background: var(--background-modifier-active-hover, var(--background-modifier-hover)); }
.mlw-side-title { font-size: .9em; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlw-side-meta { display: flex; justify-content: space-between; font-size: .74em; color: var(--text-faint); margin-top: 2px; }
.mlw-main { flex: 1; min-width: 0; overflow-y: auto; display: flex; flex-direction: column; }
.mlw-top { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 4px; padding: 8px 12px; background: var(--background-primary); border-bottom: 1px solid transparent; transition: opacity .2s; }
.mlw-spacer { flex: 1; }
.mlw-back, .mlw-focus-btn { display: inline-flex; align-items: center; gap: 5px; background: none !important; box-shadow: none !important; border: none; color: var(--text-muted); padding: 4px 8px; height: auto; cursor: pointer; font-size: .88em; border-radius: 6px; }
.mlw-back:hover, .mlw-focus-btn:hover { color: var(--text-normal); background: var(--background-modifier-hover) !important; }
.mlw-focus-btn.is-on { color: var(--interactive-accent); }
.mlw-col { width: 100%; max-width: 720px; margin: 0 auto; padding: 28px 32px 40vh; box-sizing: border-box; }
.mlw-title { width: 100%; border: none !important; box-shadow: none !important; background: transparent !important; resize: none; overflow: hidden; padding: 0; font-size: 2em; font-weight: 700; line-height: 1.3; font-family: var(--font-text); color: var(--text-normal); }
.mlw-title::placeholder { color: var(--text-faint); }
.mlw-meta { display: flex; gap: 14px; align-items: center; color: var(--text-faint); font-size: .82em; margin: 10px 0 22px; padding-bottom: 14px; border-bottom: 1px solid var(--background-modifier-border); }
.mlw-status { margin-left: auto; }
.mlw-body { width: 100%; border: none !important; box-shadow: none !important; background: transparent !important; resize: none; overflow: hidden; padding: 0; font-family: var(--font-text); font-size: 1.08em; line-height: 1.85; color: var(--text-normal); }
.mlw-body::placeholder { color: var(--text-faint); }
.mlw-conflict { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 12px; margin-bottom: 14px; border-radius: 8px; background: rgba(var(--color-orange-rgb), .12); color: var(--color-orange); font-size: .88em; }
.mlw-conflict span { flex: 1; }

/* 집중 모드: 글만 */
.mlw.is-focus .mlw-side { width: 0; opacity: 0; border-right: none; overflow: hidden; }
.mlw.is-focus .mlw-top { opacity: .12; }
.mlw.is-focus .mlw-top:hover, .mlw.is-focus .mlw-top:focus-within { opacity: 1; }
.mlw.is-focus .mlw-back, .mlw.is-focus .mlw-side-btn { display: none; }
.mlw.is-focus .mlw-meta { border-bottom-color: transparent; }
.mlw.is-focus .mlw-col { padding-top: 12vh; }
.mlw.is-focus .mlw-body { font-size: 1.14em; }
.workspace-leaf-content[data-type="mylogs-writing"]:has(.mlw.is-focus) .mylogs-appnav { display: none; }

/* 좁은 화면 */
@media (max-width: 760px) {
	.mlw-lib { padding: 14px 14px 80px; }
	.mlw-search { max-width: none; margin-left: 0; }
	.mlw-cards { grid-template-columns: 1fr; }
	.mlw-cal-cell { min-height: 64px; padding: 3px; }
	.mlw-cal-item { font-size: .7em; padding: 2px 4px; }
	.mlw-side { position: absolute; z-index: 5; height: 100%; box-shadow: 4px 0 14px rgba(0,0,0,.08); }
	.mlw-write { position: relative; }
	.mlw-col { padding: 18px 18px 50vh; }
	.mlw-title { font-size: 1.6em; }
}
.mlw.is-mobile .mlw-write:not(.is-side-closed) .mlw-side { position: absolute; z-index: 5; height: 100%; }
`;
