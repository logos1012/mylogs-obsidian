/**
 * Study styles (from the 2026-12-03 시안 v2). Added by the view on open and removed on close, so this
 * screen never touches the shared `styles.css`. Colours come from the Obsidian theme, so light and dark
 * both work; only the highlighter yellow is fixed.
 */
export const STUDY_CSS = `
.mylogs-study-container { padding: 0 !important; overflow: hidden !important; position: relative; }
/* 루미 button and quick-memo button sit where the chat box is: the chat is 루미 here. */
.workspace-leaf-content:has(.mylogs-study-container) > :is(button.lumi-fab, button.mylogs-memo-fab) { display: none; }
:is(.mst, .mst-pop, .mst-hcard, .mst-bk, .mst-menu, .mst-seltool, .mst-toast) { --st-bg: var(--background-secondary-alt, var(--background-secondary)); --st-panel: var(--background-primary); --st-panel2: var(--background-secondary); --st-hover: var(--background-modifier-hover); --st-line: var(--background-modifier-border); --st-text: var(--text-normal); --st-muted: var(--text-muted); --st-dim: var(--text-faint); --st-acc: var(--interactive-accent); --st-accsoft: color-mix(in srgb, var(--interactive-accent) 16%, transparent); --st-hl: rgba(250, 204, 21, .34); --st-hl2: rgba(250, 190, 0, .6); --st-warn: #f5b301; --st-ok: var(--color-green, #3fb27f); --st-bad: var(--color-red, #e5534b); }
.mst { position: absolute; inset: 0; display: flex; flex-direction: column; background: var(--st-bg); color: var(--st-text); font-size: 14px; line-height: 1.5; }
.mst * { box-sizing: border-box; }
.mst button { font: inherit; }
.mst-grow { flex: 1; }
.mst-ic { display: inline-grid; place-items: center; width: 18px; height: 18px; }
.mst-ic svg { width: 18px; height: 18px; }
.mst-muted { color: var(--st-muted); }
.mst-link { color: var(--st-acc); cursor: pointer; text-decoration: underline; }

/* Obsidian does not let text of a custom view be selected: the reading areas say so. */
.mst-reader, .mst-reader *, .mst-rbody, .mst-rbody *, .mst-pop, .mst-pop *, .mst-hcard { -webkit-user-select: text; user-select: text; }
.mst-reader .mst-chip, .mst-reader .mst-rlabel, .mst-reader .mst-sn, .mst-reader .mst-rng, .mst-reader button, .mst-cite, .mst-rbody button { -webkit-user-select: none; user-select: none; }
.mst-reader .mst-tx { cursor: text; }

/* buttons */
.mst .mst-ib { width: 34px; height: 34px; padding: 0; border-radius: 50%; display: inline-grid; place-items: center; background: none; box-shadow: none; border: 0; color: var(--st-muted); cursor: pointer; flex: none; }
.mst .mst-ib:hover { background: var(--st-hover); color: var(--st-text); }
.mst .mst-ib.is-sm { width: 26px; height: 26px; }
.mst .mst-pill { height: 34px; padding: 0 14px; border-radius: 17px; border: 1px solid var(--st-line); background: none; box-shadow: none; display: inline-flex; align-items: center; gap: 6px; color: var(--st-text); white-space: nowrap; cursor: pointer; }
.mst .mst-pill:hover { background: var(--st-hover); }
.mst .mst-pill.is-sm { height: 28px; padding: 0 11px; font-size: 12.5px; }
.mst .mst-pill.is-xs { height: 24px; padding: 0 9px; font-size: 12px; }
.mst .mst-pill.is-pri { background: var(--st-acc); color: var(--text-on-accent, #fff); border-color: transparent; font-weight: 550; }
.mst .mst-pill.is-pri:hover { filter: brightness(1.08); }
.mst .mst-pill:disabled { opacity: .6; cursor: default; }

/* home */
.mst-home { flex: 1; overflow: auto; padding: 36px 48px 60px; max-width: 1180px; width: 100%; margin: 0 auto; }
.mst-home-title { font-size: 32px; font-weight: 450; letter-spacing: -.02em; }
.mst-home-sub { color: var(--st-muted); margin: 6px 0 24px; }
.mst-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; }
.mst-card { height: 190px; border-radius: 22px; padding: 16px 18px; display: flex; flex-direction: column; position: relative; cursor: pointer; background: var(--card, var(--st-panel)); color: #f1f1f1; transition: transform .12s; }
.mst-card:hover { transform: translateY(-2px); }
.mst-card-emoji { font-size: 30px; line-height: 1; }
.mst-card-title { margin-top: auto; font-size: 17px; font-weight: 550; line-height: 1.3; }
.mst-card-meta { margin-top: 4px; font-size: 12px; opacity: .78; }
.mst-card-more { position: absolute; right: 6px; top: 6px; color: #e8e8e8 !important; }
.mst-card.is-new { background: none; border: 1.5px dashed var(--st-line); align-items: center; justify-content: center; gap: 10px; color: var(--st-acc); }
.mst-card-plus { width: 52px; height: 52px; border-radius: 50%; background: var(--st-accsoft); display: grid; place-items: center; }
.mst-card-plus svg { width: 26px; height: 26px; }
.mst-card-new { font-weight: 550; }

/* frame */
.mst-bar { height: 52px; flex: none; display: flex; align-items: center; gap: 8px; padding: 0 14px; }
.mst-bar-emoji { font-size: 20px; }
.mst-bar-title { font-size: 17px; font-weight: 550; margin-right: 6px; }
.mst-nb { position: relative; flex: 1; min-height: 0; display: grid; grid-template-columns: var(--cs, 300px) minmax(0, 1fr) var(--cr, 390px); gap: 10px; padding: 0 10px 10px; }
.mst-panel { background: var(--st-panel); border-radius: 18px; display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; position: relative; }
.mst-ph { height: 48px; flex: none; display: flex; align-items: center; gap: 2px; padding: 0 8px 0 16px; }
.mst-ph-t { font-weight: 550; font-size: 14px; flex: 1; }
.mst-panel.is-col > :not(.mst-ph) { display: none; }
.mst-panel.is-col .mst-ph { padding: 0; flex-direction: column; height: auto; padding-top: 10px; gap: 6px; }
.mst-panel.is-col .mst-ph-t, .mst-panel.is-col .mst-ph .mst-grow { display: none; }
.mst-panel.is-col .mst-ph .mst-ib:not(:last-child) { display: none; }
.mst-pbody { flex: 1; min-height: 0; overflow: auto; }
.mst-empty { padding: 24px 16px; text-align: center; color: var(--st-muted); display: flex; flex-direction: column; align-items: center; gap: 10px; }
.mst-empty.is-big { flex: 1; justify-content: center; padding: 48px 28px; }
.mst-empty-ic svg { width: 44px; height: 44px; color: var(--st-dim); }
.mst-empty-t { font-size: 20px; color: var(--st-text); }
.mst-empty-d { max-width: 440px; line-height: 1.7; }
.mst-row { display: flex; gap: 8px; margin-top: 6px; }

/* left */
.mst-lsplit { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.mst-srcwrap { flex: 0 0 calc(var(--split, 0.4) * 100%); min-height: 0; display: flex; flex-direction: column; }
.mst-rowh { flex: none; height: 9px; margin: -4px 0; position: relative; z-index: 3; cursor: row-resize; display: grid; place-items: center; }
.mst-rowh::before { content: ""; width: 100%; height: 1px; background: var(--st-line); }
.mst-rowh::after { content: ""; position: absolute; width: 34px; height: 3px; border-radius: 2px; background: var(--st-dim); opacity: 0; transition: opacity .12s; }
.mst-rowh:hover::after, .mst-rowh:active::after { opacity: .8; }
.mst-rowh:hover::before, .mst-rowh:active::before { background: var(--st-acc); height: 2px; }
.mst-srcwrap.is-min { flex: 0 0 auto; }
.mst-shead { display: flex; align-items: center; gap: 6px; padding: 0 8px 0 16px; height: 34px; flex: none; font-size: 12px; color: var(--st-dim); }
.mst-shead-t { flex: 1; display: flex; align-items: center; gap: 4px; cursor: pointer; font-weight: 550; letter-spacing: .02em; }
.mst-shead-t.is-static { flex: none; cursor: default; }
.mst-allrow, .mst-srow, .mst-frow { display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 3px 10px 3px 12px; cursor: pointer; position: relative; }
.mst-allrow { color: var(--st-muted); font-size: 12.5px; cursor: default; }
.mst-srow:hover, .mst-frow:hover { background: var(--st-hover); }
.mst-srow.is-active { background: var(--st-accsoft); color: var(--st-acc); }
.mst-frow { font-weight: 550; }
.mst-frow.is-drop { outline: 2px dashed var(--st-acc); outline-offset: -3px; background: var(--st-accsoft); }
.mst-folder-ic { color: var(--st-acc); }
.mst-nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.mst-cnt { color: var(--st-dim); font-size: 12px; font-weight: 400; }
.mst-more { display: none !important; position: absolute; right: 36px; top: 4px; background: var(--st-hover) !important; }
.mst-srow:hover .mst-more, .mst-frow:hover .mst-more { display: inline-grid !important; }
.mst-kb { font-size: 9px; font-weight: 700; letter-spacing: .3px; padding: 2px 3px; border-radius: 5px; color: var(--k); background: color-mix(in srgb, var(--k) 18%, transparent); text-align: center; width: 34px; flex: none; }
.mst-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--st-line); flex: none; }
.mst-dot.is-done { background: var(--st-ok); }
.mst-dot.is-check { background: var(--st-warn); }
.mst-cb { width: 16px; height: 16px; border-radius: 4px; border: 2px solid var(--st-dim); display: inline-grid; place-items: center; flex: none; font-size: 11px; line-height: 1; font-weight: 700; color: var(--text-on-accent, #fff); cursor: pointer; }
.mst-cb.is-on, .mst-cb.is-mid { background: var(--st-acc); border-color: var(--st-acc); }
.mst-tocwrap { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.mst-troot { padding: 6px 14px; font-size: 12px; color: var(--st-dim); }
.mst-troot.mst-ttitle { color: var(--st-text); font-weight: 600; line-height: 1.45; }
.mst-tnum { min-width: 20px; flex: none; font-size: 11.5px; color: var(--st-dim); text-align: right; margin-right: 4px; }
.mst-trow.is-on .mst-tnum { color: var(--st-acc); }
.mst-toctabs.mst-vtabs { margin-left: -6px; }
.mst .mst-toctabs .mst-vtab { height: 24px; padding: 0 9px; font-size: 12px; }
.mst-trow { display: flex; align-items: center; gap: 4px; min-height: 30px; padding: 3px 10px 3px 6px; cursor: pointer; font-size: 13px; position: relative; }
.mst-trow:hover { background: var(--st-hover); }
.mst-trow.is-grp { font-weight: 550; color: var(--st-muted); }
.mst-trow.is-path { color: var(--st-acc); }
.mst-trow.is-on { background: var(--st-accsoft); color: var(--st-acc); }
.mst-trow.is-on::before { content: ""; position: absolute; left: 0; top: 4px; bottom: 4px; width: 3px; border-radius: 2px; background: var(--st-acc); }
.mst-trow.is-dim .mst-tt { color: var(--st-dim); }
.mst-tchev { width: 18px; display: grid; place-items: center; flex: none; }
.mst-tchev svg { width: 14px; height: 14px; }
.mst-tt { flex: 1; min-width: 0; line-height: 1.35; }
.mst-bd { font-size: 10.5px; background: var(--st-hl); color: var(--st-text); padding: 0 6px; border-radius: 8px; flex: none; }
.mst-pd { font-size: 10.5px; color: var(--st-dim); border: 1px solid var(--st-line); padding: 0 6px; border-radius: 8px; flex: none; }

/* center */
.mst-mhead { display: flex; align-items: center; gap: 10px; padding: 0 12px 0 18px; height: 48px; flex: none; border-bottom: 1px solid var(--st-line); }
.mst-crumb { flex: 1; min-width: 0; display: flex; align-items: center; gap: 4px; color: var(--st-dim); font-size: 12.5px; overflow: hidden; white-space: nowrap; }
.mst-crumb-last { color: var(--st-text); font-weight: 550; overflow: hidden; text-overflow: ellipsis; }
.mst-sep { opacity: .6; }
.mst-seg { display: flex; gap: 2px; background: var(--st-panel2); border-radius: 17px; padding: 3px; flex: none; }
.mst-seg button { height: 26px; padding: 0 13px; border-radius: 13px; color: var(--st-muted); font-size: 12.5px; background: none; box-shadow: none; border: 0; white-space: nowrap; cursor: pointer; }
.mst-seg button.is-on { background: var(--st-accsoft); color: var(--st-acc); }
.mst-reader { flex: 1; overflow: auto; min-height: 0; }
.mst-doc { max-width: 760px; margin: 0 auto; padding: 26px 34px 120px; }
.mst-meta { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.mst-meta span { font-size: 12px; color: var(--st-muted); background: var(--st-panel2); padding: 2px 10px; border-radius: 12px; }
.mst-h1 { font-size: 28px; font-weight: 450; letter-spacing: -.02em; line-height: 1.3; margin: 6px 0 16px; }
.mst-tip { display: flex; gap: 10px; align-items: center; background: var(--st-accsoft); color: var(--st-acc); border-radius: 12px; padding: 8px 12px; font-size: 13px; margin-bottom: 14px; }
.mst-tip .mst-grow { color: var(--st-text); }
.mst-warn { background: color-mix(in srgb, var(--st-warn) 18%, transparent); border-radius: 10px; padding: 8px 12px; font-size: 13px; margin-bottom: 12px; }
.mst-tldr { background: var(--st-panel2); border-radius: 14px; padding: 14px 16px; line-height: 1.75; margin-bottom: 12px; font-size: 15px; }
.mst-tldr-l { color: var(--st-acc); font-weight: 550; margin-bottom: 4px; font-size: 12px; letter-spacing: .03em; }
.mst-where { margin-bottom: 12px; font-size: 13px; color: var(--st-dim); }
.mst-wc { display: inline-flex; margin: 3px 4px 0 0; border: 1px solid var(--st-line); border-radius: 12px; padding: 1px 10px; color: var(--st-muted); cursor: pointer; }
.mst-wc:hover { background: var(--st-hover); }
.mst-sec { margin-top: 30px; }
.mst-sec-h { display: flex; align-items: center; gap: 10px; margin-bottom: 4px; }
.mst-sn { width: 26px; height: 26px; border-radius: 50%; background: var(--st-accsoft); color: var(--st-acc); display: grid; place-items: center; font-size: 13px; font-weight: 600; flex: none; }
.mst-sec-t { font-size: 19px; font-weight: 550; line-height: 1.35; }
.mst-rng { margin-left: auto; font-size: 12px; color: var(--st-dim); white-space: nowrap; }
.mst-item { display: flex; gap: 10px; align-items: flex-start; padding: 6px 0; line-height: 1.8; font-size: 15px; }
.mst-item::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--st-acc); margin-top: 12px; flex: none; opacity: .8; }
.mst-item.is-para { padding: 5px 0; line-height: 1.95; }
.mst-item.is-para::before { display: none; }
.mst-item.is-para { flex-direction: column; gap: 2px; padding: 8px 0; }
.mst-item.is-para .mst-chips { justify-content: flex-start; max-width: none; margin-top: 0; }
.mst-tldr-p + .mst-tldr-p { margin-top: 8px; }
.mst-item.is-d1 { margin-left: 18px; }
.mst-item.is-d2, .mst-item.is-d3 { margin-left: 36px; }
.mst-tx { flex: 1; min-width: 0; }
.mst-chips { display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end; max-width: 140px; margin-top: 3px; }
.mst .mst-chip { font-size: 11px; color: var(--st-dim); background: var(--st-panel2); border-radius: 10px; padding: 0 8px; height: 20px; border: 0; box-shadow: none; font-variant-numeric: tabular-nums; cursor: pointer; }
.mst .mst-chip:hover { color: var(--st-acc); background: var(--st-accsoft); }
.mst-raw { display: flex; gap: 12px; padding: 8px 0; line-height: 1.75; }
.mst-rlabel { flex: none; font-size: 11px; color: var(--st-acc); background: var(--st-accsoft); height: 20px; padding: 0 8px; border-radius: 10px; display: grid; place-items: center; margin-top: 4px; font-variant-numeric: tabular-nums; max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mst-raw .mst-tx { font-size: 14.5px; }
.mst-raw.is-cited .mst-tx { background: var(--st-hl); border-radius: 4px; }
.mst .mst-back { display: inline-flex; align-items: center; gap: 6px; color: var(--st-acc); margin-bottom: 12px; font-size: 13px; background: none; border: 0; box-shadow: none; cursor: pointer; padding: 0; }
/* pictures in the 정리본 */
.mst-ins { height: 0; position: relative; opacity: 0; transition: opacity .12s; z-index: 2; }
.mst-item:hover + .mst-ins, .mst-figure:hover + .mst-ins, .mst-ins:hover, .mst-sec-h:hover + .mst-ins { opacity: 1; }
.mst .mst-ins-btn { position: absolute; left: 0; top: -13px; height: 26px; padding: 0 11px 0 8px; border-radius: 13px; display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--st-acc); background: var(--st-panel); border: 1px solid var(--st-line); box-shadow: 0 2px 8px rgba(0,0,0,.25); cursor: pointer; }
.mst .mst-ins-btn:hover { background: var(--st-accsoft); }
.mst-ins-btn .mst-ic, .mst-ins-btn .mst-ic svg { width: 15px; height: 15px; }
.mst-figure { position: relative; margin: 14px 0 10px; padding: 0; text-align: center; }
.mst-figure .mst-img { max-width: 100%; max-height: 520px; border-radius: 12px; border: 1px solid var(--st-line); background: #fff; cursor: zoom-in; }
.mst-img-bad { padding: 28px 16px; border: 1.5px dashed var(--st-line); border-radius: 12px; color: var(--st-dim); font-size: 13px; }
.mst-cap { margin-top: 6px; font-size: 13px; color: var(--st-muted); }
.mst-figure .mst-chips { justify-content: center; max-width: none; margin-top: 4px; }
.mst-figact { position: absolute; right: 8px; top: 8px; display: none; gap: 2px; background: var(--st-panel); border: 1px solid var(--st-line); border-radius: 16px; padding: 2px; }
.mst-figure:hover .mst-figact { display: flex; }
.mst-item.is-dropimg, .mst-figure.is-dropimg { outline: 2px dashed var(--st-acc); outline-offset: 4px; border-radius: 6px; }
.mst-light { position: fixed; inset: 0; z-index: 950; background: rgba(0,0,0,.82); display: grid; place-items: center; cursor: zoom-out; padding: 30px; }
.mst-light img { max-width: 96vw; max-height: 88vh; border-radius: 10px; background: #fff; }
.mst-light-cap { position: fixed; left: 0; right: 0; bottom: 14px; text-align: center; color: #eee; font-size: 14px; }
mark[data-h] { background: var(--st-hl); color: inherit; border-radius: 3px; border-bottom: 2px solid var(--st-warn); cursor: pointer; padding: 0 1px; transition: background .15s; }
mark[data-h]:hover, mark[data-h].is-on { background: var(--st-hl2); }
mark[data-h][data-last][data-n]::after { content: attr(data-n); font-size: 10px; font-weight: 700; color: #202124; background: var(--st-warn); border-radius: 8px; padding: 0 5px; margin-left: 3px; vertical-align: 2px; }
mark[data-h].is-pulse { animation: mst-pulse 1.2s 2; }
@keyframes mst-pulse { 0%, 100% { background: var(--st-hl); } 50% { background: var(--st-hl2); box-shadow: 0 0 0 4px var(--st-hl); } }

/* 내 주석 */
.mst-notes { max-width: 760px; margin: 0 auto; padding: 20px 34px 100px; }
.mst-ntool { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; color: var(--st-muted); }
.mst-ntool-t { color: var(--st-text); font-weight: 550; }
.mst-tg { width: 34px; height: 20px; border-radius: 10px; background: var(--st-line); position: relative; cursor: pointer; flex: none; }
.mst-tg::after { content: ""; position: absolute; left: 2px; top: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--st-panel); transition: .15s; }
.mst-tg.is-on { background: var(--st-acc); }
.mst-tg.is-on::after { left: 16px; }
.mst-ncard { border: 1px solid var(--st-line); border-radius: 16px; padding: 12px 14px; margin-bottom: 12px; }
.mst-nh { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--st-dim); margin-bottom: 8px; }
.mst-nn { background: var(--st-warn); color: #202124; font-weight: 700; border-radius: 9px; padding: 0 7px; font-size: 11px; }
.mst-nq { border-left: 3px solid var(--st-warn); background: var(--st-hl); border-radius: 0 8px 8px 0; padding: 6px 10px; font-size: 14px; margin-bottom: 8px; cursor: pointer; }
.mst-qa { margin: 8px 0; }
.mst-q { font-weight: 550; display: flex; gap: 8px; }
.mst-q::before { content: "Q"; color: var(--st-acc); font-weight: 700; }
.mst-a { color: var(--st-muted); line-height: 1.75; font-size: 14px; padding-left: 18px; margin-top: 2px; }
.mst-qa-empty { color: var(--st-dim); font-size: 13px; margin: 6px 0; }
.mst-nact { display: flex; gap: 6px; margin-top: 10px; align-items: center; }

/* chat */
.mst-rbody { flex: 1; overflow: auto; min-height: 0; padding: 4px 14px 12px; display: flex; flex-direction: column; gap: 12px; }
.mst-hint { border: 1.5px dashed var(--st-line); border-radius: 16px; padding: 18px 16px; color: var(--st-muted); line-height: 1.75; text-align: center; margin-top: 6px; }
.mst-hint-ic { width: 42px; height: 42px; border-radius: 50%; background: var(--st-accsoft); color: var(--st-acc); display: grid; place-items: center; margin: 0 auto 8px; }
.mst-hint-b { font-weight: 700; color: var(--st-text); }
.mst-qcard { border-left: 3px solid var(--st-warn); background: var(--st-hl); border-radius: 0 12px 12px 0; padding: 8px 12px; font-size: 13.5px; cursor: pointer; }
.mst-qcard-s { color: var(--st-dim); font-size: 11.5px; margin-bottom: 2px; }
.mst-um { align-self: flex-end; background: var(--st-accsoft); padding: 8px 13px; border-radius: 16px 16px 5px 16px; max-width: 90%; font-size: 14px; white-space: pre-wrap; }
.mst-am { line-height: 1.8; font-size: 14px; }
.mst-p { margin: 0 0 6px; }
.mst-li { margin: 0 0 4px; padding-left: 14px; position: relative; }
.mst-li::before { content: "•"; position: absolute; left: 2px; color: var(--st-acc); }
.mst-cite { display: inline-flex; align-items: center; height: 19px; padding: 0 7px; border-radius: 10px; background: var(--st-accsoft); color: var(--st-acc); font-size: 11px; font-weight: 600; margin: 0 2px; cursor: pointer; vertical-align: 1px; font-variant-numeric: tabular-nums; }
.mst-cite:hover { background: var(--st-acc); color: var(--text-on-accent, #fff); }
.mst-anote { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--st-warn); margin-top: 8px; cursor: pointer; }
.mst-think-t { flex: 1; min-width: 0; }
.mst-re { font-size: 11.5px; color: var(--st-dim); margin-bottom: 4px; padding-left: 8px; border-left: 2px solid var(--st-line); }
.mst-think { display: flex; align-items: center; gap: 10px; color: var(--st-muted); font-size: 13px; }
.mst-dots { display: flex; gap: 4px; }
.mst-dots span { width: 6px; height: 6px; border-radius: 50%; background: var(--st-acc); animation: mst-bl 1s infinite; }
.mst-dots span:nth-child(2) { animation-delay: .2s; }
.mst-dots span:nth-child(3) { animation-delay: .4s; }
@keyframes mst-bl { 0%, 100% { opacity: .25; } 50% { opacity: 1; } }
.mst-err { color: var(--st-bad); font-size: 13px; }
.mst-composer { padding: 0 12px 4px; }
.mst-ctx { display: flex; align-items: center; gap: 8px; background: var(--st-hl); border-left: 3px solid var(--st-warn); border-radius: 0 10px 10px 0; padding: 4px 6px 4px 10px; font-size: 12.5px; margin-bottom: 6px; }
.mst-ctx-t { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mst-cbox { background: var(--st-panel2); border-radius: 22px; padding: 6px 6px 6px 14px; display: flex; align-items: flex-end; gap: 6px; min-height: 46px; }
.mst .mst-ci { flex: 1; background: none !important; border: 0 !important; box-shadow: none !important; outline: none; resize: none; font: inherit; color: var(--st-text); min-width: 0; padding: 7px 0; max-height: 140px; }
.mst .mst-scope { font-size: 12px; color: var(--st-muted); white-space: nowrap; background: none; border: 0; box-shadow: none; padding: 3px 8px; border-radius: 10px; cursor: pointer; height: 30px; align-self: center; }
.mst .mst-scope:hover { background: var(--st-hover); }
.mst .mst-send { width: 34px; height: 34px; border-radius: 50%; background: var(--st-acc); color: var(--text-on-accent, #fff); display: grid; place-items: center; padding: 0; border: 0; cursor: pointer; flex: none; align-self: center; }
.mst-disc { text-align: center; font-size: 11px; color: var(--st-dim); padding: 0 0 8px; }

/* floating pieces */
.mst-seltool { position: fixed; z-index: 1000; background: var(--background-primary); border: 1px solid var(--st-line); border-radius: 20px; box-shadow: 0 8px 28px rgba(0,0,0,.35); display: flex; padding: 3px; gap: 2px; }
.mst-seltool button { height: 30px; padding: 0 11px; border-radius: 15px; display: flex; align-items: center; gap: 5px; font-size: 13px; white-space: nowrap; background: none; border: 0; box-shadow: none; color: var(--text-normal); cursor: pointer; }
.mst-seltool button:hover { background: var(--background-modifier-hover); }
.mst-seltool button.is-pri { background: var(--interactive-accent); color: var(--text-on-accent, #fff); }
.mst-hcard { position: fixed; z-index: 1000; width: 340px; background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 14px; box-shadow: 0 8px 28px rgba(0,0,0,.35); padding: 12px 14px; pointer-events: none; font-size: 13px; line-height: 1.6; color: var(--text-normal); }
.mst-hcard-s { font-size: 12px; color: var(--text-muted); margin-bottom: 6px; }
.mst-hcard-f { margin-top: 8px; font-size: 12px; color: var(--interactive-accent); }
.mst-pop { position: fixed; z-index: 1000; width: 380px; max-height: 70vh; overflow: auto; background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 16px; box-shadow: 0 8px 28px rgba(0,0,0,.35); padding: 12px 14px; color: var(--text-normal); }
.mst-pop-h { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-faint); margin-bottom: 8px; }
.mst-pop-acts { display: flex; gap: 6px; margin-top: 10px; flex-wrap: wrap; }
.mst-pop .mst-nq { cursor: default; }
.mst-pop .mst-pill, .mst-modal .mst-pill { height: 28px; padding: 0 11px; font-size: 12.5px; border-radius: 14px; border: 1px solid var(--background-modifier-border); background: none; box-shadow: none; color: var(--text-normal); cursor: pointer; display: inline-flex; align-items: center; gap: 5px; }
.mst-pop .mst-pill:hover, .mst-modal .mst-pill:hover { background: var(--background-modifier-hover); }

/* modal */
.mst-modal, .mst-pop, .mst-menu, .mst-hcard, .mst-seltool, .mst-toast { font-size: 14px; line-height: 1.5; }
.mst-bk { position: fixed; inset: 0; z-index: 900; background: rgba(0,0,0,.5); display: grid; place-items: center; }
.mst-modal { background: var(--background-primary); color: var(--text-normal); border-radius: 22px; box-shadow: 0 12px 40px rgba(0,0,0,.45); width: min(640px, 92vw); max-height: 88vh; display: flex; flex-direction: column; overflow: hidden; }
.mst-modal.is-sm { width: min(420px, 92vw); }
.mst-modal.is-wide { width: min(1040px, 95vw); height: min(780px, 90vh); }
.mst-modal.is-wide .mst-mb { flex: 1; display: flex; flex-direction: column; padding-bottom: 0; }
.mst-mh { display: flex; align-items: center; padding: 16px 10px 6px 24px; }
.mst-mh h2 { margin: 0; font-weight: 450; font-size: 20px; flex: 1; }
.mst-mb { padding: 4px 24px 6px; overflow: auto; min-height: 0; }
.mst-mf { display: flex; gap: 8px; justify-content: flex-end; align-items: center; padding: 12px 20px 16px; }
.mst-mf-l { margin-right: auto; color: var(--text-muted); font-size: 13px; display: flex; align-items: center; gap: 8px; }
.mst-lead { color: var(--text-muted); margin: 0 0 12px; line-height: 1.6; }
.mst-note { font-size: 12px; color: var(--text-faint); margin-top: 8px; }
.mst-drop { border: 1.5px dashed var(--background-modifier-border); border-radius: 18px; min-height: 130px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; color: var(--text-muted); text-align: center; padding: 16px; margin: 10px 0; cursor: pointer; }
.mst-drop.is-over { border-color: var(--interactive-accent); background: color-mix(in srgb, var(--interactive-accent) 12%, transparent); }
.mst-drop-ic { width: 46px; height: 46px; border-radius: 50%; background: color-mix(in srgb, var(--interactive-accent) 16%, transparent); color: var(--interactive-accent); display: grid; place-items: center; }
.mst-fmts { font-size: 12px; color: var(--text-faint); }
.mst-srcbtns { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.mst-modal input[type=text], .mst-modal textarea, .mst-modal select { width: 100%; box-sizing: border-box; background: var(--background-secondary); border: 1px solid transparent; border-radius: 12px; padding: 10px 12px; color: var(--text-normal); font: inherit; }
.mst-modal textarea { min-height: 150px; resize: vertical; }
.mst-modal select { width: auto; padding: 6px 10px; }
.mst-convrow { display: flex; align-items: center; gap: 12px; padding: 9px 0; border-bottom: 1px solid var(--background-modifier-border); }
.mst-convrow .mst-info { flex: 1; min-width: 0; }
.mst-convrow b { display: block; font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mst-st { font-size: 12px; color: var(--text-faint); }
.mst-st.is-ok { color: var(--color-green, #3fb27f); }
.mst-st.is-warn { color: #d99a00; }
.mst-st.is-bad { color: var(--color-red, #e5534b); }
.mst-menu { position: fixed; z-index: 1100; background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 12px; box-shadow: 0 8px 28px rgba(0,0,0,.35); padding: 5px 0; min-width: 190px; }
.mst-menu button { display: flex; width: 100%; gap: 10px; align-items: center; padding: 7px 14px; text-align: left; background: none; border: 0; box-shadow: none; color: var(--text-normal); cursor: pointer; font: inherit; border-radius: 0; height: auto; }
.mst-menu button:hover { background: var(--background-modifier-hover); }
.mst-menu hr { border: 0; border-top: 1px solid var(--background-modifier-border); margin: 4px 0; }
.mst-menu .is-bad { color: var(--color-red, #e5534b); }
.mst-toast { position: fixed; left: 24px; bottom: 24px; z-index: 1200; background: #303030; color: #f1f1f1; padding: 12px 18px; border-radius: 12px; box-shadow: 0 8px 28px rgba(0,0,0,.4); max-width: 520px; }

/* drag handles between the columns */
.mst-colh { position: absolute; top: 0; bottom: 10px; width: 12px; z-index: 6; cursor: col-resize; }
.mst-colh::after { content: ""; position: absolute; left: 5px; top: 30%; bottom: 30%; width: 2px; border-radius: 1px; background: var(--st-acc); opacity: 0; transition: opacity .12s; }
.mst-colh:hover::after, .mst-colh:active::after { opacity: .7; }
.mst-colh.is-left { left: calc(10px + var(--cs, 300px) - 6px); }
.mst-colh.is-right { right: calc(10px + var(--cr, 390px) - 6px); }
.mst-nb.no-lh .mst-colh.is-left, .mst-nb.no-rh .mst-colh.is-right { display: none; }

/* 대시보드 / 공부 tabs in the bar */
.mst-vtabs { display: inline-flex; gap: 2px; padding: 3px; margin-left: 10px; background: var(--st-hover); border-radius: 18px; }
.mst .mst-vtab { height: 28px; padding: 0 14px; border-radius: 14px; border: 0; background: none; box-shadow: none; display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--st-muted); cursor: pointer; }
.mst .mst-vtab .mst-ic, .mst .mst-vtab .mst-ic svg { width: 15px; height: 15px; }
.mst .mst-vtab.is-on { background: var(--st-panel); color: var(--st-text); font-weight: 550; box-shadow: 0 1px 4px rgba(0,0,0,.25); }

/* ===== 대시보드 ===== */
.mst-dash { flex: 1; min-height: 0; overflow: auto; padding: 4px 22px 40px; }
.mst-dpage { max-width: 1240px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.mst-dhero { position: relative; min-height: 270px; border-radius: 26px; overflow: hidden; padding: 30px 36px; display: flex; color: #f3f3f8; background-color: #151832; background-image: linear-gradient(95deg, rgba(10,11,28,.93) 0%, rgba(10,11,28,.78) 34%, rgba(10,11,28,.18) 72%, rgba(10,11,28,.05) 100%), var(--cover, none); background-size: cover; background-position: center right; box-shadow: 0 10px 34px rgba(0,0,0,.35); }
.mst-dhero.no-cover { background-image: radial-gradient(120% 140% at 85% 0%, rgba(124,108,240,.55), transparent 55%), linear-gradient(135deg, #1b1f45, #141629); }
.mst-dhero-l { display: flex; flex-direction: column; align-items: flex-start; max-width: 640px; z-index: 1; }
.mst-dhero-r { position: absolute; right: 16px; top: 14px; z-index: 2; }
.mst .mst-ib.is-glass, .mst .mst-pill.is-glass { background: rgba(255,255,255,.12); color: #f3f3f8; border: 1px solid rgba(255,255,255,.18); backdrop-filter: blur(8px); }
.mst .mst-ib.is-glass:hover, .mst .mst-pill.is-glass:hover { background: rgba(255,255,255,.22); color: #fff; }
.mst-cover-btn { opacity: 0; transition: opacity .15s; }
.mst-dhero:hover .mst-cover-btn { opacity: 1; }
.mst-eyebrow { font-size: 11.5px; letter-spacing: .22em; color: rgba(243,243,248,.62); font-weight: 600; }
.mst-dtitle { margin-top: 8px; font-size: 40px; line-height: 1.15; font-weight: 600; letter-spacing: -.025em; display: flex; align-items: center; gap: 12px; }
.mst-dtitle-e { font-size: 34px; }
.mst-dsub { margin-top: 8px; font-size: 14px; color: rgba(243,243,248,.72); }
.mst-dstats { margin-top: 20px; display: flex; flex-wrap: wrap; gap: 10px; }
.mst-dstat { min-width: 92px; padding: 10px 16px; border-radius: 16px; background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.14); backdrop-filter: blur(8px); }
.mst-dstat.is-acc { background: rgba(124,108,240,.38); border-color: rgba(176,166,255,.45); }
.mst-dstat-n { font-size: 22px; font-weight: 600; line-height: 1.15; }
.mst-dstat-l { font-size: 12px; color: rgba(243,243,248,.72); }
.mst-dact { margin-top: 22px; display: flex; gap: 8px; flex-wrap: wrap; }
.mst-dact .mst-pill { height: 38px; padding: 0 18px; border-radius: 19px; }

.mst-drow { display: grid; gap: 16px; align-items: start; }
.mst-drow.is-2 { grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); }
@media (max-width: 900px) { .mst-drow.is-2 { grid-template-columns: minmax(0, 1fr); } }
.mst-dcard { background: var(--st-panel); border-radius: 20px; padding: 16px 20px 18px; min-width: 0; }
.mst-dch { display: flex; align-items: center; gap: 10px; min-height: 30px; margin-bottom: 10px; flex-wrap: wrap; }
.mst-dct { font-size: 15px; font-weight: 600; }
.mst-dcs { font-size: 12.5px; color: var(--st-muted); }
.mst-dim { color: var(--st-muted); font-size: 13px; line-height: 1.65; padding: 6px 0; }

.mst-pbar { display: flex; gap: 3px; height: 14px; border-radius: 7px; overflow: hidden; margin-bottom: 16px; background: var(--st-hover); }
.mst-pseg { min-width: 6px; }
.mst-pseg.is-done { background: var(--st-ok); }
.mst-pseg.is-check { background: var(--st-warn); }
.mst-pseg.is-todo { background: color-mix(in srgb, var(--st-text) 14%, transparent); }
.mst-trk { display: grid; grid-template-columns: 12px minmax(90px, 160px) 1fr 44px; align-items: center; gap: 10px; padding: 7px 8px; margin: 0 -8px; border-radius: 10px; cursor: pointer; }
.mst-trk:hover { background: var(--st-hover); }
.mst-trk-dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; flex: none; }
.mst-trk-n { font-size: 13.5px; }
.mst-trk-bar { height: 7px; border-radius: 4px; background: var(--st-hover); overflow: hidden; }
.mst-trk-fill { height: 100%; border-radius: 4px; min-width: 0; }
.mst-trk-c { font-size: 12.5px; color: var(--st-muted); text-align: right; }

.mst-groups { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
.mst-group { padding: 11px 13px; border-radius: 14px; background: var(--st-hover); cursor: pointer; border: 1px solid transparent; }
.mst-group:hover { border-color: var(--st-acc); background: var(--st-accsoft); }
.mst-group-t { font-size: 13.5px; font-weight: 550; line-height: 1.35; }
.mst-group-n { font-size: 11.5px; color: var(--st-muted); margin-top: 3px; }

.mst-dwide { }
.mst-dtabs { display: inline-flex; gap: 2px; padding: 3px; background: var(--st-hover); border-radius: 16px; }
.mst .mst-dtab, .mst-modal .mst-dtab { height: 26px; padding: 0 12px; border-radius: 13px; border: 0; background: none; box-shadow: none; font-size: 12.5px; color: var(--st-muted); cursor: pointer; }
.mst .mst-dtab.is-on, .mst-modal .mst-dtab.is-on { background: var(--st-panel); color: var(--st-text); font-weight: 550; box-shadow: 0 1px 3px rgba(0,0,0,.25); }
.mst .mst-dsearch { height: 30px; width: 190px; border-radius: 15px; padding: 0 13px; font-size: 13px; background: var(--st-hover); border: 1px solid transparent; color: var(--st-text); }
.mst-sgh { display: flex; align-items: center; gap: 8px; margin: 14px 0 8px; font-size: 13px; font-weight: 600; }
.mst-sgh:first-child { margin-top: 2px; }
.mst-sgh-c { color: var(--st-muted); font-weight: 400; }
.mst-sgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(232px, 1fr)); gap: 10px; }
.mst-scard { position: relative; padding: 12px 14px 11px 17px; border-radius: 14px; background: var(--st-hover); cursor: pointer; display: flex; flex-direction: column; gap: 5px; min-height: 118px; border: 1px solid transparent; overflow: hidden; }
.mst-scard::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: var(--tc, var(--st-acc)); }
.mst-scard:hover { border-color: var(--tc, var(--st-acc)); transform: translateY(-1px); }
.mst-scard-top { display: flex; align-items: center; gap: 7px; }
.mst-sid { font-size: 11.5px; color: var(--st-muted); letter-spacing: .02em; }
.mst-st { margin-left: auto; font-size: 11px; padding: 1px 8px; border-radius: 9px; background: color-mix(in srgb, var(--st-text) 10%, transparent); color: var(--st-muted); }
.mst-st.is-done { background: color-mix(in srgb, var(--st-ok) 24%, transparent); color: var(--st-ok); }
.mst-st.is-check { background: color-mix(in srgb, var(--st-warn) 24%, transparent); color: var(--st-warn); }
.mst-scard-t { font-size: 13.5px; font-weight: 550; line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.mst-scard-s { font-size: 12px; color: var(--st-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mst-scard-f { margin-top: auto; padding-top: 4px; display: flex; gap: 10px; font-size: 11.5px; color: var(--st-muted); }
.mst-scard-hl { color: var(--st-warn); }

.mst-trow2 { padding: 9px 10px; margin: 0 -10px; border-radius: 12px; cursor: pointer; display: flex; flex-direction: column; gap: 2px; }
.mst-trow2:hover { background: var(--st-hover); }
.mst-trow2-t { font-size: 14px; font-weight: 550; }
.mst-trow2-s { font-size: 12.5px; color: var(--st-muted); }
.mst-trow2-d { font-size: 11.5px; color: var(--st-dim); }
.mst-rrow { padding: 9px 10px; margin: 0 -10px; border-radius: 12px; cursor: pointer; display: flex; flex-direction: column; gap: 3px; }
.mst-rrow:hover { background: var(--st-hover); }
.mst-rrow-q { font-size: 13.5px; font-weight: 550; }
.mst-rrow-t { font-size: 12.5px; color: var(--st-warn); }
.mst-rrow-a { font-size: 12.5px; color: var(--st-muted); }
.mst-rrow-m { font-size: 11.5px; color: var(--st-dim); }
.mst-lgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 8px; }
.mst-lrow { position: relative; padding: 10px 34px 10px 14px; border-radius: 12px; background: var(--st-hover); cursor: pointer; border: 1px solid transparent; }
.mst-lrow:hover { border-color: var(--st-acc); }
.mst-lrow-t { font-size: 13.5px; font-weight: 550; }
.mst-lrow-s { font-size: 12.5px; color: var(--st-muted); margin-top: 2px; }
.mst-lrow-x { position: absolute; right: 4px; top: 6px; opacity: 0; }
.mst-lrow:hover .mst-lrow-x { opacity: 1; }

/* 소스 모아 보기 */
.mst-bfilters { display: flex; flex-direction: column; gap: 8px; padding-bottom: 10px; }
.mst-bsearch { display: flex; gap: 8px; align-items: center; }
.mst-bsearch input { flex: 1; height: 38px; border-radius: 19px; padding: 0 16px; background: var(--st-hover); border: 1px solid transparent; color: var(--st-text); font: inherit; }
.mst-bsearch input:focus { border-color: var(--st-acc); outline: none; }
.mst-bchips { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.mst-bchips-l { font-size: 12px; color: var(--st-muted); margin-right: 2px; min-width: 32px; }
.mst-modal .mst-bchip { height: 26px; padding: 0 11px; border-radius: 13px; border: 1px solid var(--st-line); background: none; box-shadow: none; font-size: 12.5px; color: var(--st-text); cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.mst-modal .mst-bchip.is-on { background: var(--st-accsoft); border-color: var(--st-acc); color: var(--st-acc); }
.mst-bchip i { font-style: normal; color: var(--st-muted); font-size: 11.5px; }
.mst-blist { flex: 1; min-height: 0; overflow: auto; margin: 0 -24px; padding: 0 16px 10px; }
.mst-bgh { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 9px; padding: 9px 8px 6px; background: var(--background-primary); font-size: 12.5px; font-weight: 600; color: var(--st-muted); }
.mst-brow { display: grid; grid-template-columns: 22px 38px minmax(0, 1fr) auto auto auto; gap: 10px; align-items: center; padding: 7px 8px; border-radius: 10px; cursor: pointer; }
.mst-brow:hover { background: var(--st-hover); }
.mst-brow-t { min-width: 0; }
.mst-brow-n { font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mst-brow-s { font-size: 12px; color: var(--st-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mst-brow-m { font-size: 12px; color: var(--st-muted); }
.mst-bfoot-n { font-size: 13px; color: var(--st-muted); }

/* ===== 스튜디오 ===== */
.mst-vtabs.is-sm { margin-left: 0; padding: 2px; }
.mst-vtabs.is-sm .mst-vtab { height: 26px; padding: 0 11px; font-size: 12.5px; }
.mst-vtab-n { min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; background: var(--st-acc); color: #fff; font-size: 10.5px; display: inline-grid; place-items: center; }
.mst-studio { display: block; }
.mst-stools { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.mst-stile { padding: 12px 13px 12px; border-radius: 16px; background: var(--st-hover); display: flex; flex-direction: column; gap: 5px; border: 1px solid transparent; }
.mst-stile:hover { border-color: var(--st-line); }
.mst-stile.is-busy { border-color: var(--st-acc); }
.mst-stile-ic { width: 30px; height: 30px; border-radius: 10px; display: grid; place-items: center; background: var(--st-accsoft); color: var(--st-acc); }
.mst-stile-ic svg { width: 17px; height: 17px; }
.mst-stile-t { font-size: 14px; font-weight: 600; margin-top: 2px; }
.mst-stile-d { font-size: 12px; color: var(--st-muted); line-height: 1.5; flex: 1; }
.mst-stile .mst-pill { align-self: flex-start; margin-top: 4px; }
.mst-sdim { font-size: 12.5px; color: var(--st-muted); line-height: 1.6; padding: 10px 2px; }
.mst-shd { display: flex; gap: 8px; align-items: baseline; font-size: 13px; font-weight: 600; margin: 14px 2px 4px; }
.mst-shd-c { color: var(--st-muted); font-weight: 400; }
.mst-sitem { display: flex; align-items: center; gap: 10px; padding: 8px 8px; margin: 0 -8px; border-radius: 12px; cursor: pointer; }
.mst-sitem:hover { background: var(--st-hover); }
.mst-sitem-ic { width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; flex: none; background: var(--st-accsoft); color: var(--st-acc); }
.mst-sitem-ic.is-quiz { background: color-mix(in srgb, var(--st-warn) 22%, transparent); color: var(--st-warn); }
.mst-sitem-ic.is-brief { background: color-mix(in srgb, var(--st-ok) 22%, transparent); color: var(--st-ok); }
.mst-sitem-ic svg { width: 16px; height: 16px; }
.mst-sitem-m { flex: 1; min-width: 0; }
.mst-sitem-t { font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mst-sitem-s { font-size: 11.5px; color: var(--st-muted); }
.mst-sitem-x { opacity: 0; }
.mst-sitem:hover .mst-sitem-x { opacity: 1; }

/* 마인드맵 */
.mst-mmbar { display: flex; align-items: center; gap: 6px; padding-bottom: 10px; }
.mst-mmcanvas { flex: 1; min-height: 0; overflow: auto; border-radius: 14px; background: color-mix(in srgb, var(--st-text) 4%, transparent); position: relative; }
.mst-mmsizer { position: relative; }
.mst-mmstage { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.mst-mmsvg { position: absolute; left: 0; top: 0; overflow: visible; }
.mst-mmn { position: absolute; display: flex; align-items: center; gap: 4px; padding: 0 10px; border-radius: 15px; background: var(--st-panel); border: 1.5px solid var(--mc); font-size: 13px; box-sizing: border-box; white-space: nowrap; }
.mst-mmn-t { overflow: hidden; text-overflow: ellipsis; flex: 1; }
.mst-mmn.d0 { background: var(--st-acc); color: #fff; border-color: transparent; font-weight: 600; font-size: 14.5px; border-radius: 20px; }
.mst-mmn.d1 { background: color-mix(in srgb, var(--mc) 22%, var(--st-panel)); font-weight: 550; }
.mst-mmn.is-link { cursor: pointer; }
.mst-mmn.is-link .mst-mmn-t { text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--mc) 60%, transparent); text-underline-offset: 3px; }
.mst-mmn.is-link:hover { box-shadow: 0 0 0 2px var(--mc); }
.mst-mmn-k { width: 18px; height: 18px; border-radius: 9px; display: inline-grid; place-items: center; font-size: 13px; line-height: 1; background: var(--st-hover); color: var(--st-text); cursor: pointer; flex: none; margin-right: -6px; }

/* 플래시카드 · 퀴즈 */
.mst-fc { padding: 10px 0 6px; }
.mst-fc-face { min-height: 260px; border-radius: 22px; padding: 28px 30px; display: flex; flex-direction: column; justify-content: center; gap: 12px; background: color-mix(in srgb, var(--st-acc) 12%, var(--background-primary)); border: 1px solid color-mix(in srgb, var(--st-acc) 40%, transparent); cursor: pointer; }
.mst-fc-face.is-back { background: color-mix(in srgb, var(--st-ok) 11%, var(--background-primary)); border-color: color-mix(in srgb, var(--st-ok) 40%, transparent); }
.mst-fc-side { font-size: 12px; letter-spacing: .12em; color: var(--st-muted); }
.mst-fc-text { font-size: 19px; line-height: 1.6; font-weight: 500; }
.mst-fc-hint { font-size: 12px; color: var(--st-dim); margin-top: auto; }
.mst-qz { padding: 6px 0; }
.mst-qz-q { font-size: 17px; font-weight: 550; line-height: 1.55; margin-bottom: 14px; }
.mst-qz-o { display: flex; gap: 12px; align-items: baseline; padding: 11px 14px; margin-bottom: 8px; border-radius: 14px; border: 1.5px solid var(--st-line); cursor: pointer; line-height: 1.5; }
.mst-qz-o:hover { border-color: var(--st-acc); }
.mst-qz-n { width: 22px; height: 22px; border-radius: 50%; background: var(--st-hover); display: inline-grid; place-items: center; font-size: 12px; flex: none; }
.mst-qz-o.is-right { border-color: var(--st-ok); background: color-mix(in srgb, var(--st-ok) 14%, transparent); }
.mst-qz-o.is-wrong { border-color: var(--st-bad); background: color-mix(in srgb, var(--st-bad) 14%, transparent); }
.mst-qz-o.is-dim { opacity: .55; cursor: default; }
.mst-qz-why { margin-top: 12px; padding: 12px 14px; border-radius: 14px; background: var(--st-hover); font-size: 13.5px; line-height: 1.65; }
.mst-qz-done { font-size: 22px; font-weight: 600; padding: 30px 0 6px; text-align: center; }
.mst-modal .mst-chips { display: flex; flex-wrap: wrap; gap: 5px; margin: 10px 0 0; padding: 0; max-width: none; justify-content: flex-start; }
.mst-modal .mst-chip { height: 22px; padding: 0 9px; border-radius: 11px; border: 0; background: var(--st-accsoft); color: var(--st-acc); font-size: 11.5px; cursor: pointer; }

/* 휴대폰: 세 칸을 나란히 둘 수 없어 한 칸씩 화면 가득, 위의 탭(목차 · 본문 · 채팅)으로 오간다.
   아래 Obsidian 메뉴바(떠 있음)에 가리지 않게 화면을 그 높이만큼 올린다. */
/* margin, not calc(): the variable can be a bare 0, which would make calc() invalid and the panel grow to its content. */
.mst.is-phone { bottom: 8px; margin-bottom: var(--view-bottom-spacing, 0px); font-size: 15px; }
.mst.is-phone .mst-bar { height: 46px; gap: 4px; padding: 0 6px 0 4px; }
.mst.is-phone .mst-bar-emoji { font-size: 18px; }
.mst.is-phone .mst-bar-title { font-size: 15.5px; min-width: 0; flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-right: 0; }
.mst.is-phone .mst-bar > .mst-grow { display: none; }
.mst.is-phone .mst-vtabs { margin-left: 4px; flex: none; }
.mst.is-phone .mst-vtab { padding: 0 10px; }
.mst.is-phone .mst-bar .mst-pill { width: 34px; padding: 0; justify-content: center; border: 0; flex: none; }
.mst.is-phone .mst-bar .mst-pill > span:not(.mst-ic) { display: none; }
.mst-ptabs { flex: none; display: flex; gap: 4px; margin: 0 10px 8px; padding: 3px; background: var(--st-hover); border-radius: 14px; }
.mst .mst-ptab { flex: 1; height: 34px; border: 0; border-radius: 11px; background: none; box-shadow: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: 14px; color: var(--st-muted); cursor: pointer; }
.mst .mst-ptab .mst-ic, .mst .mst-ptab .mst-ic svg { width: 16px; height: 16px; }
.mst .mst-ptab.is-on { background: var(--st-panel); color: var(--st-text); font-weight: 600; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
.mst-nb.is-phone { display: flex; padding: 0 8px; gap: 0; }
.mst-nb.is-phone > .mst-panel { flex: 1; width: 100%; border-radius: 16px; }
.mst-nb.is-phone[data-pane="left"] > .mst-panel:not(.mst-left),
.mst-nb.is-phone[data-pane="center"] > .mst-panel:not(.mst-center),
.mst-nb.is-phone[data-pane="right"] > .mst-panel:not(.mst-right) { position: absolute; top: 0; bottom: 0; left: 8px; right: 8px; width: auto; visibility: hidden; pointer-events: none; }
.mst-nb.is-phone .mst-ph { padding-left: 14px; }
.mst-nb.is-phone :is(.mst-srow, .mst-frow, .mst-allrow) { min-height: 42px; }
.mst-nb.is-phone .mst-nm, .mst-nb.is-phone .mst-trow { font-size: 14.5px; }
.mst-nb.is-phone .mst-trow { min-height: 40px; }
.mst-nb.is-phone .mst-more { display: inline-grid !important; position: static; background: none !important; }
.mst-nb.is-phone .mst-mhead { padding: 0 8px 0 14px; }
.mst.is-phone .mst-home { padding: 18px 16px 40px; }
.mst.is-phone .mst-home-title { font-size: 26px; }
.mst.is-phone .mst-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.mst.is-phone .mst-dash { padding: 4px 12px 32px; }
body.is-phone .mst-toast { left: 12px; right: 12px; bottom: 20px; margin-bottom: var(--view-bottom-spacing, 0px); }
`;
