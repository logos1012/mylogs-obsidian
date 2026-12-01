/**
 * 판매 스튜디오 styles (from the 2026-12-02 시안). Added by the view on open and removed on close, so
 * this screen never touches the shared `styles.css`.
 */
export const SHOP_CSS = `
.mls.mls-layer { position: absolute; top: var(--header-height, 40px); left: 0; right: 0; bottom: 0; padding: 0; z-index: 10; }
.mls { position: relative; padding: 20px 24px 60px; --mls-accent: var(--interactive-accent); }
.mls-empty { padding: 22px; text-align: center; color: var(--text-muted); border: 1px dashed var(--background-modifier-border); border-radius: 12px; margin-top: 12px; }
.mls-muted { color: var(--text-muted); font-size: 12px; font-weight: 500; }
.mls-grow { flex: 1; }
.mls-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.mls-head h1 { margin: 0; font-size: 21px; letter-spacing: -.01em; }
.mls-proj { background: none !important; box-shadow: none !important; border: none; color: var(--text-muted); font-size: 13px; padding: 2px 4px; height: auto; }
.mls-seg { display: inline-flex; background: var(--background-modifier-hover); border-radius: 9px; padding: 3px; gap: 2px; }
.mls-seg button { border: 0; background: none !important; box-shadow: none !important; padding: 5px 12px; border-radius: 7px; color: var(--text-muted); font-weight: 550; height: auto; }
.mls-seg button.is-on { background: var(--background-primary) !important; color: var(--text-normal); box-shadow: 0 1px 2px rgba(0,0,0,.08) !important; }
.mls-btn { height: auto; padding: 6px 12px; border-radius: 8px; font-weight: 550; }
.mls-btn.is-sm { padding: 3px 9px; font-size: 12px; }
.mls-btn.is-bad { color: var(--color-red); }
.mls-btn.is-good { background: var(--color-green) !important; color: #fff !important; }

.mls-sum { display: grid; grid-template-columns: repeat(4, 1fr) 1.6fr; gap: 10px; margin-bottom: 14px; }
.mls-tile { background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 12px; padding: 11px 14px; }
.mls-n { font-size: 21px; font-weight: 700; letter-spacing: -.02em; }
.mls-n.is-neg { color: var(--color-red); }
.mls-l { color: var(--text-muted); font-size: 12px; }
.mls-tile.is-warn .mls-n { color: var(--color-orange); }
.mls-goal-row { display: flex; justify-content: space-between; }
.mls-bar { height: 8px; background: var(--background-modifier-hover); border-radius: 4px; overflow: hidden; margin-top: 7px; }
.mls-bar i { display: block; height: 100%; background: var(--mls-accent); border-radius: 4px; }

.mls-pipe { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin-bottom: 16px; }
.mls-chip { display: inline-flex; align-items: center; gap: 6px; height: auto; border: 1px solid var(--background-modifier-border) !important; background: var(--background-primary) !important; box-shadow: none !important; border-radius: 999px; padding: 4px 11px 4px 9px; font-size: 12.5px; color: var(--text-muted); }
.mls-chip b { color: var(--text-normal); }
.mls-chip.is-on { border-color: var(--mls-accent) !important; background: color-mix(in srgb, var(--mls-accent) 12%, var(--background-primary)) !important; }
.mls-chip.is-off { opacity: .55; }
.mls-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex: none; }
.mls-arrow { color: var(--text-faint); font-size: 12px; }
.mls-sep { width: 1px; height: 20px; background: var(--background-modifier-border); margin: 0 6px; }

.mls-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 12px; }
.mls-stage { margin-bottom: 22px; }
.mls-stage-h { display: flex; align-items: center; gap: 8px; margin: 0 0 9px; font-size: 13px; font-weight: 700; color: var(--text-muted); }
.mls-c { color: var(--text-faint); font-weight: 600; }

.mls-card { position: relative; display: flex; flex-direction: column; gap: 8px; padding: 14px 14px 12px; border: 1px solid var(--background-modifier-border); border-radius: 12px; background: var(--background-primary); cursor: pointer; transition: border-color .15s, box-shadow .15s, transform .15s; }
.mls-card:hover { border-color: color-mix(in srgb, var(--mls-accent) 45%, var(--background-modifier-border)); box-shadow: 0 4px 14px rgba(0,0,0,.06); transform: translateY(-1px); }
.mls-card:focus-visible { outline: 2px solid var(--mls-accent); }
.mls-card.is-stopped { opacity: .6; }
.mls-card h3 { margin: 0; font-size: 15.5px; font-weight: 650; }
.mls-cover { margin: -14px -14px 2px; aspect-ratio: 16 / 7.5; border-radius: 11px 11px 0 0; overflow: hidden; position: relative; background: var(--background-secondary); }
.mls-cover img, .mls-hero img { display: block; width: 100%; height: 100%; object-fit: cover; }
.mls-cover.is-blank, .mls-hero.is-blank, .mls-ab-mini.is-blank { display: flex; align-items: center; justify-content: center; }
.mls-cover-name { color: #fff; font-weight: 750; font-size: 17px; text-align: center; padding: 0 16px; text-shadow: 0 1px 6px rgba(0,0,0,.18); letter-spacing: -.01em; }
.mls-tag { position: absolute; left: 10px; top: 10px; font-size: 11px; font-weight: 700; padding: 2px 9px; border-radius: 999px; background: rgba(255,255,255,.9); }
.mls-media { position: absolute; right: 10px; bottom: 9px; display: flex; gap: 5px; }
.mls-media span { font-size: 10.5px; padding: 1px 7px; border-radius: 6px; background: rgba(0,0,0,.45); color: #fff; }
.mls-track { display: flex; gap: 3px; }
.mls-track i { flex: 1; height: 4px; border-radius: 2px; background: var(--background-modifier-hover); }
.mls-track i.is-on { background: var(--mls-accent); }
.mls-track i.is-cur { background: var(--mls-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--mls-accent) 25%, transparent); }
.mls-crs { display: flex; gap: 5px; flex-wrap: wrap; }
.mls-cr { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; padding: 1px 8px 1px 3px; border-radius: 999px; border: 1px solid var(--background-modifier-border); color: var(--text-muted); }
.mls-k, .mls-key { display: inline-flex; width: 17px; height: 17px; border-radius: 50%; align-items: center; justify-content: center; font-size: 10.5px; font-weight: 800; color: #fff; background: var(--text-faint); flex: none; }
.mls-cr.c-run, .mls-key.k-run { border-color: color-mix(in srgb, var(--color-blue) 40%, transparent); }
.mls-cr.c-run { background: color-mix(in srgb, var(--color-blue) 10%, var(--background-primary)); }
.c-run .mls-k, .mls-key.k-run { background: var(--color-blue); }
.mls-cr.c-win { background: color-mix(in srgb, var(--color-green) 12%, var(--background-primary)); border-color: color-mix(in srgb, var(--color-green) 45%, transparent); }
.c-win .mls-k, .mls-key.k-win { background: var(--color-green); }
.c-make .mls-k, .mls-key.k-make { background: var(--color-orange); }
.mls-cr.c-lose, .mls-cr.c-stop { opacity: .55; }
.mls-cr.c-lose { text-decoration: line-through; }
.mls-next { font-size: 12.5px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.mls-hint { font-size: 12px; color: var(--mls-accent); font-weight: 600; }
.mls-warn { font-size: 11.5px; font-weight: 600; color: var(--color-orange); background: color-mix(in srgb, var(--color-orange) 12%, var(--background-primary)); border-radius: 6px; padding: 3px 8px; }
.mls-metrics { display: flex; gap: 12px; font-size: 12.5px; color: var(--text-muted); border-top: 1px solid var(--background-modifier-border); padding-top: 8px; }
.mls-metrics b { color: var(--text-normal); font-weight: 650; }
.mls-metrics b.is-pos { color: var(--color-green); }
.mls-metrics b.is-neg { color: var(--color-red); }
.mls-add { border: 1.5px dashed var(--background-modifier-border) !important; border-radius: 12px; background: transparent !important; box-shadow: none !important; color: var(--text-muted); min-height: 120px; height: auto; font-weight: 600; }
.mls-add:hover { border-color: var(--mls-accent) !important; color: var(--mls-accent); }

.mls-kanban { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(200px, 1fr); gap: 10px; overflow-x: auto; padding-bottom: 8px; }
.mls-col { background: var(--background-secondary); border-radius: 12px; padding: 10px; display: flex; flex-direction: column; gap: 9px; min-height: 300px; }
.mls-col.is-drop { outline: 2px dashed var(--mls-accent); }
.mls-col .mls-card { padding: 11px 11px 10px; gap: 6px; }
.mls-col .mls-cover { margin: -11px -11px 2px; aspect-ratio: 16 / 8; }
.mls-col .mls-card h3 { font-size: 13.5px; }
.mls-col .mls-metrics { gap: 8px; font-size: 11.5px; }

.mls-ab-list { display: flex; flex-direction: column; gap: 12px; }
.mls-ab { background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 12px; padding: 12px 14px; display: grid; grid-template-columns: 220px 1fr; gap: 14px; align-items: center; cursor: pointer; }
.mls-ab:hover { border-color: color-mix(in srgb, var(--mls-accent) 45%, var(--background-modifier-border)); }
.mls-ab-who { display: flex; gap: 10px; align-items: center; }
.mls-ab-who h3 { margin: 0; font-size: 14.5px; }
.mls-ab-mini { width: 52px; height: 52px; border-radius: 10px; overflow: hidden; flex: none; }
.mls-ab-mini img { width: 100%; height: 100%; object-fit: cover; }
.mls-ab-mini .mls-cover-name { font-size: 20px; padding: 0; }
.mls-ab-row { display: grid; grid-template-columns: 26px 1.4fr repeat(4, 1fr) 70px; gap: 10px; align-items: center; font-size: 12.5px; padding: 5px 0; border-bottom: 1px dashed var(--background-modifier-border); }
.mls-ab-row:last-child { border-bottom: 0; }
.mls-ab-row.is-h { color: var(--text-faint); font-size: 11px; font-weight: 600; }
.mls-ab-row b.is-best { color: var(--color-green); }
.mls-st { font-size: 11px; font-weight: 700; padding: 1px 8px; border-radius: 999px; background: var(--background-modifier-hover); color: var(--text-muted); justify-self: start; white-space: nowrap; }
.mls-st.is-btn { height: auto; border: none; box-shadow: none !important; cursor: pointer; }
.mls-st.s-run { background: color-mix(in srgb, var(--color-blue) 14%, transparent) !important; color: var(--color-blue); }
.mls-st.s-win { background: color-mix(in srgb, var(--color-green) 15%, transparent) !important; color: var(--color-green); }
.mls-st.s-make { background: color-mix(in srgb, var(--color-orange) 14%, transparent) !important; color: var(--color-orange); }

.workspace-leaf-content[data-type="mylogs-shop-studio"] { position: relative; }
.mls-scrim { position: absolute; inset: 0; background: rgba(20,18,15,.28); z-index: 10; }
.mls-drawer { position: absolute; top: 0; right: 0; bottom: 0; width: min(820px, 94%); background: var(--background-secondary); box-shadow: -10px 0 30px rgba(0,0,0,.14); overflow-y: auto; z-index: 11; }
.mls-hero { height: 170px; position: relative; background: var(--background-modifier-hover); }
.mls-x { position: absolute; right: 14px; top: 14px; width: 32px; height: 32px; border-radius: 50% !important; font-size: 18px; padding: 0 !important; }
.mls-cover-up { position: absolute; right: 14px; bottom: 12px; font-size: 12px; height: auto; padding: 3px 10px; opacity: .9; }
.mls-dbody { padding: 18px 24px 40px; display: flex; flex-direction: column; gap: 14px; }
.mls-dtitle { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.mls-dtitle h2 { margin: 0; font-size: 22px; }
.mls-pill { font-size: 12px; font-weight: 700; padding: 2px 10px; border-radius: 999px; color: #fff; }
.mls-warnbox { font-size: 12.5px; color: var(--color-orange); background: color-mix(in srgb, var(--color-orange) 10%, var(--background-primary)); border-radius: 8px; padding: 7px 11px; }
.mls-suggest { display: flex; align-items: center; gap: 10px; justify-content: space-between; font-size: 13px; background: color-mix(in srgb, var(--mls-accent) 10%, var(--background-primary)); border-radius: 10px; padding: 8px 12px; }
.mls-sec { background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 12px; padding: 13px 16px; }
.mls-sec h4 { margin: 0 0 10px; font-size: 13px; color: var(--text-muted); display: flex; align-items: center; gap: 8px; }
.mls-flow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.mls-step { display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 11.5px; color: var(--text-muted); min-width: 56px; }
.mls-o { width: 22px; height: 22px; border-radius: 50%; border: 2px solid var(--background-modifier-border); background: var(--background-primary); display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 800; color: #fff; }
.mls-step.is-done .mls-o { background: var(--mls-accent); border-color: var(--mls-accent); }
.mls-step.is-cur .mls-o { border-color: var(--mls-accent); box-shadow: 0 0 0 4px color-mix(in srgb, var(--mls-accent) 20%, transparent); }
.mls-step.is-cur { color: var(--text-normal); font-weight: 700; }
.mls-branch { display: flex; flex-direction: column; gap: 6px; padding-left: 12px; border-left: 2px solid var(--background-modifier-border); flex: 1; min-width: 220px; }
.mls-lane { display: flex; align-items: center; gap: 8px; font-size: 12.5px; }
.mls-ln { flex: 1; height: 2px; background: var(--background-modifier-border); min-width: 30px; }
.mls-lane.l-run .mls-ln { background: var(--color-blue); }
.mls-lane.l-win .mls-ln { background: var(--color-green); }
.mls-lane.l-lose .mls-ln, .mls-lane.l-stop .mls-ln { background: repeating-linear-gradient(90deg, var(--background-modifier-border) 0 5px, transparent 5px 9px); }
.mls-money { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
.mls-m { background: var(--background-secondary); border-radius: 9px; padding: 8px 10px; }
.mls-m-in { width: 100%; font-size: 15px; font-weight: 700; border: none !important; background: transparent !important; padding: 2px 0 !important; box-shadow: none !important; }
.mls-v { font-size: 15px; font-weight: 700; padding-top: 2px; }
.mls-m.is-hi { background: color-mix(in srgb, var(--color-green) 12%, var(--background-primary)); }
.mls-m.is-hi .mls-v { color: var(--color-green); }
.mls-m.is-lo { background: color-mix(in srgb, var(--color-red) 10%, var(--background-primary)); }
.mls-m.is-lo .mls-v { color: var(--color-red); }
.mls-calc { font-size: 12px; color: var(--text-muted); margin-top: 8px; }
.mls-vs { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px; }
.mls-vcard { border: 1px solid var(--background-modifier-border); border-radius: 11px; overflow: hidden; }
.mls-vcard.v-win { border-color: var(--color-green); box-shadow: 0 0 0 1px var(--color-green) inset; }
.mls-vcard.v-lose, .mls-vcard.v-stop { opacity: .75; }
.mls-vthumb { aspect-ratio: 9 / 7; position: relative; display: flex; align-items: center; justify-content: center; background: linear-gradient(160deg, var(--background-modifier-hover), var(--background-secondary)); }
.mls-vthumb video { width: 100%; height: 100%; object-fit: cover; background: #000; }
.mls-vlbl { position: absolute; left: 9px; top: 9px; z-index: 1; font-weight: 800; font-size: 12px; background: rgba(255,255,255,.9); color: #333; padding: 1px 8px; border-radius: 999px; }
.mls-vbody { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 8px; }
.mls-angle { font-weight: 650; }
.mls-kv { display: grid; grid-template-columns: 1fr auto; gap: 3px 10px; font-size: 12.5px; }
.mls-kv > span { color: var(--text-muted); }
.mls-hbar { grid-column: 1 / -1; height: 6px; background: var(--background-modifier-hover); border-radius: 3px; overflow: hidden; margin: 0 0 3px; }
.mls-hbar i { display: block; height: 100%; }
.mls-vacts { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.mls-link-sm { font-size: 12px; }
.mls-links { display: flex; flex-direction: column; gap: 6px; }
.mls-linkrow { display: grid; grid-template-columns: 130px 1fr auto; gap: 10px; align-items: center; }
.mls-linkrow input { width: 100%; }
.mls-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.mls-table th, .mls-table td { text-align: right; padding: 5px 8px; border-bottom: 1px solid var(--background-modifier-border); white-space: nowrap; }
.mls-table th { color: var(--text-muted); font-weight: 600; font-size: 11.5px; }
.mls-table th:nth-child(-n+2), .mls-table td:nth-child(-n+2), .mls-table .mls-src, .mls-table th:last-child { text-align: left; }
.mls-src { color: var(--text-faint); font-size: 11px; }
.mls-plan ul, .mls-memo { margin: 4px 0 8px; padding-left: 18px; font-size: 13px; }
.mls-memo-in { width: 100%; }
@media (max-width: 900px) { .mls-sum { grid-template-columns: repeat(2, 1fr); } .mls-money { grid-template-columns: repeat(2, 1fr); } .mls-ab { grid-template-columns: 1fr; } .mls-drawer { width: 100%; } }
`;
