/** 작품 화면 styles (added with WRITING_CSS by the work view). */
export const WORK_CSS = `
.mlww { display: flex; flex-direction: column; height: 100%; overflow: hidden !important; }
.mlww-top { flex: none; display: flex; align-items: center; gap: 6px; padding: 6px 10px; border-bottom: 1px solid var(--background-modifier-border); background: var(--background-primary); flex-wrap: wrap; }
.mlww-title { font-weight: 700; font-size: 1.02em; padding: 3px 8px; border-radius: 6px; cursor: pointer; max-width: 260px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlww-title:hover { background: var(--background-modifier-hover); }
.mlww-modes { margin-left: 6px; }
.mlww-modes .mlw-seg-btn { padding: 4px 10px; font-size: .84em; }
.mlww-compile { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; height: auto; font-size: .86em; }
.mlww-prog { display: flex; flex-direction: column; gap: 3px; min-width: 128px; padding: 3px 10px; border-radius: 8px; cursor: pointer; font-size: .78em; }
.mlww-prog:hover { background: var(--background-modifier-hover); }
.mlww-prog-today { white-space: nowrap; }
.mlww-prog-n { font-weight: 650; color: var(--text-normal); }
.mlww-prog-all { color: var(--text-faint); white-space: nowrap; }
.mlww-bar { height: 4px; border-radius: 99px; background: var(--background-modifier-border); overflow: hidden; min-width: 60px; }
.mlww-bar.is-mini { display: inline-block; width: 60px; vertical-align: middle; margin-right: 6px; }
.mlww-bar-fill { display: block; height: 100%; border-radius: 99px; background: var(--interactive-accent); transition: width .3s; }
.mlww-bar-fill.is-done { background: var(--color-green); }

.mlww-body { flex: 1; min-height: 0; display: grid; grid-template-columns: 250px minmax(0, 1fr) 280px; }
.mlww-body.no-binder { grid-template-columns: minmax(0, 1fr) 280px; }
.mlww-body.no-insp { grid-template-columns: 250px minmax(0, 1fr); }
.mlww-body.no-binder.no-insp { grid-template-columns: minmax(0, 1fr); }

/* 바인더 */
.mlww-binder { overflow-y: auto; background: var(--background-secondary); border-right: 1px solid var(--background-modifier-border); padding: 6px 6px 40px; user-select: none; }
.mlww-b-sec { margin-bottom: 10px; }
.mlww-b-h { display: flex; align-items: center; gap: 6px; padding: 6px 6px 4px; font-size: .76em; font-weight: 650; color: var(--text-muted); letter-spacing: .02em; border-radius: 6px; }
.mlww-b-h .mlw-ic svg { width: 13px; height: 13px; }
.mlww-b-h-label { flex: 1; }
.mlww-b-count { font-weight: 400; color: var(--text-faint); }
.mlww-b-add { padding: 2px !important; height: auto !important; opacity: .7; }
.mlww-b-add:hover { opacity: 1; }
.mlww-b-add svg { width: 14px; height: 14px; }
.mlww-b-clear { font-size: .9em; padding: 1px 8px; height: auto; }
.mlww-b-row { display: flex; align-items: center; gap: 5px; padding: 4px 6px; border-radius: 6px; cursor: pointer; font-size: .88em; position: relative; outline: none; }
.mlww-b-row:hover { background: var(--background-modifier-hover); }
.mlww-b-row:focus-visible { box-shadow: inset 0 0 0 1px var(--interactive-accent); }
.mlww-b-row.is-sel { background: rgba(var(--interactive-accent-rgb, 120,100,220), .16); }
.mlww-b-row.is-excluded .mlww-b-title { color: var(--text-faint); text-decoration: line-through; text-decoration-color: var(--background-modifier-border); }
.mlww-b-row.is-dragging { opacity: .4; }
.mlww-b-row.drop-before::before, .mlww-b-row.drop-after::after { content: ""; position: absolute; left: 6px; right: 6px; height: 2px; background: var(--interactive-accent); border-radius: 2px; }
.mlww-b-row.drop-before::before { top: -1px; }
.mlww-b-row.drop-after::after { bottom: -1px; }
.mlww-b-row.drop-in, .mlww-b-h.drop-in { background: rgba(var(--interactive-accent-rgb, 120,100,220), .22); }
.mlww-b-twisty { width: 14px; flex: none; display: inline-flex; color: var(--text-faint); }
.mlww-b-twisty svg { width: 13px; height: 13px; }
.mlww-b-icon { flex: none; display: inline-flex; color: var(--text-muted); }
.mlww-b-icon svg { width: 14px; height: 14px; }
.mlww-b-title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlww-b-n { flex: none; font-size: .8em; color: var(--text-faint); }
.mlww-b-label, .mlww-b-status { flex: none; width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
.mlww-b-status { width: 6px; height: 6px; border-radius: 2px; }
.mlww-b-empty { padding: 8px 10px; color: var(--text-faint); font-size: .86em; cursor: pointer; }
.mlww-b-empty:hover { color: var(--text-normal); }
[data-color="red"] { --c: var(--color-red); } [data-color="orange"] { --c: var(--color-orange); } [data-color="yellow"] { --c: var(--color-yellow); }
[data-color="green"] { --c: var(--color-green); } [data-color="cyan"] { --c: var(--color-cyan); } [data-color="blue"] { --c: var(--color-blue); }
[data-color="purple"] { --c: var(--color-purple); } [data-color="pink"] { --c: var(--color-pink); }
.mlww-b-label, .mlww-b-status { background: var(--c, var(--text-faint)); }

/* 가운데 */
.mlww-mid { min-width: 0; min-height: 0; display: flex; }
.mlww-main { flex: 1; min-width: 0; overflow-y: auto; position: relative; }
.mlww-mid.has-ref .mlww-main { flex: 1.3; }
.mlww-col { padding-top: 22px; }
.mlww-col .mlw-meta { flex-wrap: wrap; }
.mlww-doc-target { display: inline-flex; align-items: center; }
.mlww-editnav { position: sticky; bottom: 0; display: flex; align-items: center; gap: 6px; max-width: 720px; margin: -40vh auto 0; padding: 10px 32px 14px; background: linear-gradient(transparent, var(--background-primary) 40%); box-sizing: border-box; }
.mlww-navbtn { display: inline-flex; align-items: center; gap: 5px; background: none !important; box-shadow: none !important; border: none; color: var(--text-muted); padding: 4px 8px; height: auto; font-size: .84em; border-radius: 6px; cursor: pointer; max-width: 40%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlww-navbtn:hover { color: var(--text-normal); background: var(--background-modifier-hover) !important; }
.mlww-filebox { padding: 20px; text-align: center; height: 100%; box-sizing: border-box; }
.mlww-img { max-width: 100%; max-height: 100%; object-fit: contain; }
.mlww-pdf { width: 100%; height: 100%; border: none; min-height: 480px; }

/* 코르크보드 */
.mlww-main.is-cork { background: color-mix(in srgb, #b8875a 12%, var(--background-primary)); }
.mlww-cork-h { display: flex; align-items: baseline; gap: 10px; padding: 16px 22px 4px; flex-wrap: wrap; }
.mlww-cork-title { font-weight: 700; font-size: 1.15em; }
.mlww-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 18px; padding: 14px 22px 60px; }
.mlww-card { position: relative; display: flex; flex-direction: column; min-height: 170px; padding: 12px 14px 10px; background: #fffdf7; color: #2b2b2b; border-radius: 3px;
	box-shadow: 0 1px 2px rgba(0,0,0,.12), 0 6px 16px rgba(60,40,10,.10);
	background-image: linear-gradient(#fffdf7 30px, transparent 30px), repeating-linear-gradient(transparent 0 21px, rgba(80,120,200,.18) 21px 22px);
	background-position: 0 0, 0 10px; cursor: grab; transition: transform .12s, box-shadow .12s; }
.theme-dark .mlww-card { background-color: #2b2a26; color: #e8e4da; background-image: linear-gradient(#2b2a26 30px, transparent 30px), repeating-linear-gradient(transparent 0 21px, rgba(150,170,220,.14) 21px 22px); }
.mlww-card:hover { transform: translateY(-2px) rotate(-.3deg); box-shadow: 0 2px 4px rgba(0,0,0,.14), 0 12px 24px rgba(60,40,10,.14); }
.mlww-card.is-sel { outline: 2px solid var(--interactive-accent); outline-offset: 2px; }
.mlww-card.is-dragging { opacity: .45; }
.mlww-card.drop-before { box-shadow: -5px 0 0 var(--interactive-accent), 0 6px 16px rgba(60,40,10,.10); }
.mlww-card.drop-after { box-shadow: 5px 0 0 var(--interactive-accent), 0 6px 16px rgba(60,40,10,.10); }
.mlww-card-label { position: absolute; left: 0; right: 0; top: 0; height: 4px; background: var(--c); border-radius: 3px 3px 0 0; }
.mlww-card-top { display: flex; align-items: center; gap: 6px; height: 24px; border-bottom: 1px solid rgba(200,70,70,.35); margin-bottom: 4px; }
.mlww-card-ic { display: inline-flex; opacity: .55; }
.mlww-card-ic svg { width: 13px; height: 13px; }
.mlww-card-title { font-weight: 700; font-size: .95em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlww-card-syn { flex: 1; width: 100%; resize: none; border: none !important; box-shadow: none !important; background: transparent !important; padding: 0 !important; color: inherit; font-size: .86em; line-height: 22px; font-family: var(--font-text); }
.mlww-card-syn::placeholder { color: inherit; opacity: .38; }
.mlww-card-foot { display: flex; align-items: center; gap: 6px; font-size: .74em; margin-top: 4px; }
.mlww-card-lab { opacity: .7; }
.mlww-card.is-add { align-items: center; justify-content: center; gap: 6px; flex-direction: row; background: transparent !important; background-image: none !important; border: 2px dashed rgba(120,90,50,.3); box-shadow: none; color: var(--text-muted); cursor: pointer; min-height: 120px; }
.mlww-card.is-add:hover { color: var(--text-normal); transform: none; }
.mlww-pill { display: inline-block; padding: 1px 8px; border-radius: 99px; font-size: .92em; background: color-mix(in srgb, var(--c, var(--text-faint)) 18%, transparent); color: var(--c, var(--text-muted)); cursor: pointer; white-space: nowrap; }
.mlww-pill.is-empty { background: none; color: var(--text-faint); }

/* 아웃라인 */
.mlww-ol { width: calc(100% - 32px); margin: 14px 16px 60px; border-collapse: collapse; font-size: .86em; }
.mlww-ol th { white-space: nowrap; text-align: left; font-weight: 600; color: var(--text-muted); font-size: .9em; padding: 6px 8px; border-bottom: 1px solid var(--background-modifier-border); position: sticky; top: 0; background: var(--background-primary); z-index: 1; }
.mlww-ol td { padding: 5px 8px; border-bottom: 1px solid var(--background-modifier-border-hover, var(--background-modifier-border)); vertical-align: top; }
.mlww-ol tr.is-sel td { background: rgba(var(--interactive-accent-rgb, 120,100,220), .10); }
.mlww-ol tr.is-excluded .mlww-ol-title { color: var(--text-faint); text-decoration: line-through; }
.mlww-ol tfoot td { color: var(--text-muted); font-weight: 600; border-bottom: none; }
.mlww-ol .c-title { min-width: 170px; white-space: nowrap; }
.mlww-ol .c-title .mlww-b-icon { margin-right: 5px; vertical-align: -2px; }
.mlww-ol-title { cursor: pointer; font-weight: 600; }
.mlww-ol-title:hover { color: var(--interactive-accent); }
.mlww-ol .c-syn { width: 40%; }
.mlww-ol-syn { width: 100%; resize: vertical; min-height: 24px; border: none !important; box-shadow: none !important; background: transparent !important; padding: 0 !important; font-size: 1em; color: var(--text-muted); font-family: var(--font-text); field-sizing: content; }
.mlww-ol-syn:focus { color: var(--text-normal); }
.mlww-ol .c-n { text-align: right; white-space: nowrap; color: var(--text-muted); font-variant-numeric: tabular-nums; }
.mlww-ol .c-cp { text-align: center; }
.mlww-lab { cursor: pointer; display: inline-flex; align-items: center; gap: 5px; color: var(--text-muted); white-space: nowrap; }

/* 이어 보기 */
.mlww-scriv { padding-top: 10px; }
.mlww-seg-doc { padding: 4px 0 10px; border-bottom: 1px dashed var(--background-modifier-border); margin-bottom: 18px; }
.mlww-seg-doc .mlw-title { font-size: 1.3em; }
.mlww-seg-doc .mlw-meta { margin: 4px 0 12px; padding-bottom: 8px; }
.mlww-seg-doc.is-sel .mlw-title { color: var(--interactive-accent); }

/* 참고 창 */
.mlww-ref { flex: 1; min-width: 0; display: flex; flex-direction: column; border-left: 1px solid var(--background-modifier-border); background: var(--background-primary-alt, var(--background-secondary)); }
.mlww-ref-h { display: flex; align-items: center; gap: 4px; padding: 6px 8px; border-bottom: 1px solid var(--background-modifier-border); }
.mlww-ref-pick { flex: 1; min-width: 0; font-size: .85em; }
.mlww-ref-body { flex: 1; overflow-y: auto; padding: 16px 22px 60px; }
.mlww-ref-title { margin: 0 0 6px; font-size: 1.3em; }
.mlww-ref-syn { color: var(--text-muted); font-size: .88em; margin-bottom: 14px; padding: 8px 10px; border-radius: 6px; background: var(--background-modifier-hover); }
.mlww-ref-md { font-size: .95em; line-height: 1.75; }

/* 인스펙터 */
.mlww-insp { overflow-y: auto; border-left: 1px solid var(--background-modifier-border); background: var(--background-secondary); padding: 12px 14px 40px; font-size: .88em; }
.mlww-i-h { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 1.05em; margin-bottom: 12px; }
.mlww-i-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mlww-i-f { margin-bottom: 12px; min-width: 0; }
.mlww-i-l { font-size: .82em; font-weight: 650; color: var(--text-muted); margin-bottom: 4px; }
.mlww-i-f textarea, .mlww-i-f input[type="text"], .mlww-i-f input[type="number"], .mlww-i-f select { width: 100%; font-size: .95em; }
.mlww-i-f textarea { resize: vertical; line-height: 1.55; font-family: var(--font-text); }
.mlww-i-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.mlww-i-check { display: flex; align-items: flex-end; padding-bottom: 6px; }
.mlww-i-check label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
.mlww-i-prog { margin: -4px 0 14px; color: var(--text-muted); font-size: .86em; display: flex; flex-direction: column; gap: 4px; }
.mlww-i-notes { background: color-mix(in srgb, var(--color-yellow) 8%, var(--background-primary)) !important; }
.mlww-i-snapbar { display: flex; gap: 4px; margin-bottom: 6px; }
.mlww-i-snapbar button:first-child { display: inline-flex; align-items: center; gap: 5px; font-size: .9em; flex: 1; justify-content: center; }
.mlww-snap { display: flex; align-items: center; gap: 6px; padding: 5px 4px; border-bottom: 1px solid var(--background-modifier-border); }
.mlww-snap-t { flex: 1; min-width: 0; font-size: .92em; }
.mlww-snap-name { margin-left: 6px; padding: 0 6px; border-radius: 4px; background: var(--background-modifier-hover); font-size: .9em; }
.mlww-snap-acts { display: flex; gap: 2px; }
.mlww-snap-acts button { font-size: .82em; padding: 2px 8px; height: auto; }
.mlww-i-kv { display: flex; gap: 10px; padding: 4px 0; }
.mlww-i-kv .mlww-i-l { width: 44px; flex: none; margin: 0; }
.mlww-i-none { font-size: .9em; }

/* 스냅샷 비교 */
.mlww-snap-modal { width: min(860px, 92vw); }
.mlww-diff-legend { display: flex; gap: 12px; font-size: .82em; margin-bottom: 8px; }
.mlww-diff-legend span { padding: 1px 8px; border-radius: 4px; }
.mlww-diff { max-height: 56vh; overflow-y: auto; border: 1px solid var(--background-modifier-border); border-radius: 8px; padding: 10px 0; font-family: var(--font-text); font-size: .92em; line-height: 1.7; }
.mlww-diff-l { padding: 0 14px; white-space: pre-wrap; }
.is-del { background: rgba(var(--color-red-rgb), .13); color: var(--text-normal); }
.mlww-diff-l.is-del { text-decoration: line-through; text-decoration-color: rgba(var(--color-red-rgb), .5); }
.is-add { background: rgba(var(--color-green-rgb), .15); }
.mlww-diff-l.is-same { color: var(--text-muted); }

/* 컴파일 */
.mlww-compile-modal { width: min(620px, 92vw); }
.mlww-cp-h { margin-top: 10px; }
.mlww-cp-list { max-height: 30vh; overflow-y: auto; border: 1px solid var(--background-modifier-border); border-radius: 8px; padding: 6px; }
.mlww-cp-row { display: flex; align-items: center; gap: 6px; padding: 3px 4px; cursor: pointer; font-size: .9em; }

/* 분량 기록 */
.mlww-log { display: flex; align-items: flex-end; gap: 4px; height: 150px; padding: 10px 4px; border-bottom: 1px solid var(--background-modifier-border); }
.mlww-log-col { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 100%; min-width: 8px; }
.mlww-log-bar { width: 100%; max-width: 22px; background: var(--interactive-accent); border-radius: 3px 3px 0 0; opacity: .85; }
.mlww-log-d { font-size: .68em; color: var(--text-faint); margin-top: 3px; }

/* 집중 모드: 장면 넘기기 */
.mlww-fnav { display: flex; align-items: center; gap: 10px; justify-content: space-between; margin-top: 18px; padding-top: 10px; border-top: 1px dashed var(--rule, rgba(0,0,0,.15)); font-size: 13px; color: var(--ink-soft, #777); font-family: var(--font-interface); }
.mlww-fnav-btn { background: none !important; box-shadow: none !important; border: none; color: var(--ink, #333); padding: 4px 10px; height: auto; border-radius: 6px; cursor: pointer; font-size: 13px; opacity: .75; }
.mlww-fnav-btn:hover:not(:disabled) { opacity: 1; background: rgba(0,0,0,.05) !important; }
.mlww-fnav-btn:disabled { opacity: .25; cursor: default; }
.mlww-fnav-mid { font-variant-numeric: tabular-nums; }

/* 좁은 화면 */
@media (max-width: 900px) {
	.mlww-body { grid-template-columns: 200px minmax(0, 1fr); }
	.mlww-body .mlww-insp { position: absolute; right: 0; top: 0; bottom: 0; width: 280px; z-index: 4; box-shadow: -4px 0 14px rgba(0,0,0,.1); }
	.mlww-body.no-binder { grid-template-columns: minmax(0, 1fr); }
	.mlww-mode-label { display: none; }
	.mlww-prog { display: none; }
}
.mlww-body { position: relative; }
@media (max-width: 600px) {
	.mlww-body, .mlww-body.no-insp { grid-template-columns: minmax(0, 1fr); }
	.mlww-binder { position: absolute; left: 0; top: 0; bottom: 0; width: 240px; z-index: 4; box-shadow: 4px 0 14px rgba(0,0,0,.1); }
	.mlww-mid.has-ref { flex-direction: column; }
}
.mlww-mapbox { height: 100%; min-height: 460px; display: flex; flex-direction: column; }
.mlww-mapbox.is-ref { min-height: 360px; }
.mlww-map { flex: 1; min-height: 0; border: 2px solid #1f1b16; border-radius: 12px; overflow: hidden; }
`;
