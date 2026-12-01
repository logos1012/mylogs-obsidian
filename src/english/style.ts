/**
 * 영어 스튜디오 styles. Kept with the view (added on open, removed on close) instead of `styles.css`,
 * so this screen can be built next to other screens' work without touching the shared stylesheet.
 */
export const ENGLISH_CSS = `
.mle { padding: 18px 22px 40px; max-width: 760px; margin: 0 auto; outline: none; }
.mle-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
.mle-head h2 { margin: 0; font-size: 1.35em; }
.mle-chip { font-size: .85em; padding: 3px 10px; border-radius: 999px; background: var(--background-modifier-hover); color: var(--text-muted); }
.mle-chip.is-ok { background: rgba(var(--color-green-rgb), .15); color: var(--color-green); }
.mle-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--background-modifier-border); margin-bottom: 16px; overflow-x: auto; }
.mle-tab { display: inline-flex; align-items: center; gap: 6px; background: none !important; box-shadow: none !important; border: none; border-bottom: 2px solid transparent; border-radius: 0; padding: 8px 12px; color: var(--text-muted); cursor: pointer; white-space: nowrap; }
.mle-tab.is-on { color: var(--text-normal); border-bottom-color: var(--interactive-accent); font-weight: 600; }
.mle-ic { display: inline-flex; }
.mle-ic svg { width: 16px; height: 16px; }
.mle-body { display: flex; flex-direction: column; gap: 14px; }
.mle-empty, .mle-done { padding: 18px; text-align: center; color: var(--text-muted); border: 1px dashed var(--background-modifier-border); border-radius: 10px; }
.mle-done { color: var(--color-green); border-style: solid; border-color: rgba(var(--color-green-rgb), .35); }
.mle-warn { padding: 8px 12px; border-radius: 8px; background: rgba(var(--color-orange-rgb), .12); color: var(--color-orange); font-size: .9em; }
.mle-muted { color: var(--text-muted); font-size: .88em; }
.mle-label { color: var(--text-faint); font-size: .8em; margin-top: 6px; }
.mle-progress { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; color: var(--text-muted); font-size: .88em; }
.mle-card { border: 1px solid var(--background-modifier-border); border-radius: 14px; padding: 22px 24px; background: var(--background-secondary); display: flex; flex-direction: column; gap: 12px; }
.mle-card.is-new { border-color: var(--interactive-accent); }
.mle-kicker { font-size: .8em; color: var(--text-faint); letter-spacing: .02em; }
.mle-badges { display: flex; gap: 6px; flex-wrap: wrap; }
.mle-deck, .mle-step { font-size: .75em; padding: 2px 8px; border-radius: 999px; background: var(--background-modifier-hover); color: var(--text-muted); white-space: nowrap; }
.mle-deck.d-0 { background: rgba(var(--color-purple-rgb), .14); color: var(--color-purple); }
.mle-deck.d-1 { background: rgba(var(--color-blue-rgb), .14); color: var(--color-blue); }
.mle-deck.d-2 { background: rgba(var(--color-cyan-rgb), .14); color: var(--color-cyan); }
.mle-step.is-grad { background: rgba(var(--color-green-rgb), .15); color: var(--color-green); }
.mle-front { font-size: 1.35em; font-weight: 600; line-height: 1.45; }
.mle-back { font-size: 1.3em; line-height: 1.45; color: var(--text-normal); }
.mle-hint { color: var(--text-faint); font-size: .9em; }
.mle-notes { margin: 0; padding-left: 1.2em; color: var(--text-muted); font-size: .92em; }
.mle-notes li { margin: 2px 0; }
.mle-answer { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.mle-center { justify-content: center; text-align: center; align-items: center; }
.mle-big { padding: 10px 22px !important; font-size: 1em; height: auto; }
.mle-yes, .mle-no { padding: 10px 22px !important; height: auto; min-width: 120px; }
.mle-no { color: var(--color-red) !important; }
.mle-ladder { width: 100%; }
.mle-section { display: flex; flex-direction: column; gap: 8px; }
.mle-section h3 { margin: 4px 0; font-size: 1em; }
.mle-input { width: 100%; resize: vertical; font-size: 1em; padding: 10px 12px; border-radius: 8px; }
.mle-back-edit { font-size: 1.15em; }
.mle-search { width: 100%; padding: 8px 12px; border-radius: 8px; font-size: 1em; }
.mle-filter { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.mle-pill { border-radius: 999px !important; padding: 4px 12px !important; height: auto; font-size: .88em; }
.mle-pill.is-on { background: var(--interactive-accent) !important; color: var(--text-on-accent) !important; }
.mle-check { font-size: .88em; color: var(--text-muted); margin-left: 6px; cursor: pointer; }
.mle-list { display: flex; flex-direction: column; }
.mle-sec-h { margin: 14px 0 4px; font-size: .82em; font-weight: 600; color: var(--text-faint); }
.mle-row { display: flex; gap: 12px; justify-content: space-between; align-items: flex-start; padding: 9px 4px; border-bottom: 1px solid var(--background-modifier-border); }
.mle-row-t { min-width: 0; flex: 1; cursor: pointer; border-radius: 6px; }
.mle-row-t:hover .mle-row-front { color: var(--interactive-accent); }
.mle-row-t:focus-visible { outline: 2px solid var(--interactive-accent); outline-offset: 2px; }
.mle-quote { border-left: 3px solid var(--background-modifier-border); padding: 4px 0 4px 10px; color: var(--text-muted); font-size: .9em; display: flex; flex-direction: column; gap: 3px; }
.mle-row-front { font-weight: 500; }
.mle-row-back { color: var(--text-muted); font-size: .9em; }
.mle-row-s { display: flex; gap: 6px; align-items: center; flex-shrink: 0; flex-wrap: wrap; justify-content: flex-end; }
.mle-mini { font-size: .78em !important; padding: 3px 8px !important; height: auto; }
.mle-options { display: flex; flex-direction: column; gap: 8px; }
.mle-option { text-align: left; justify-content: flex-start; white-space: normal; height: auto !important; padding: 12px 14px !important; font-size: 1.02em; line-height: 1.4; border: 2px solid transparent !important; }
.mle-option.is-right { border-color: var(--color-green) !important; background: rgba(var(--color-green-rgb), .14) !important; color: var(--text-normal) !important; opacity: 1 !important; font-weight: 600; }
.mle-option.is-wrong { border-color: var(--color-red) !important; background: rgba(var(--color-red-rgb), .12) !important; opacity: 1 !important; text-decoration: line-through; }
.mle-option.is-dim { opacity: .45 !important; }
.mle-sentence { font-size: 1.2em; line-height: 1.5; padding: 10px 12px; border-radius: 8px; background: var(--background-primary); }
.mle-verdict { font-size: 1.25em; font-weight: 700; }
.mle-verdict.is-right { color: var(--color-green); }
.mle-verdict.is-wrong { color: var(--color-red); }
.mle-pair { display: flex; gap: 10px; flex-wrap: wrap; }
.mle-given, .mle-right { padding: 8px 12px; border-radius: 8px; font-size: 1.05em; }
.mle-given { background: rgba(var(--color-red-rgb), .12); color: var(--color-red); text-decoration: line-through; }
.mle-right { background: rgba(var(--color-green-rgb), .14); color: var(--color-green); font-weight: 600; }
.mle-correct { border-left: 4px solid var(--color-green); padding: 10px 14px; border-radius: 6px; background: rgba(var(--color-green-rgb), .07); display: flex; flex-direction: column; gap: 6px; }
.mle-phrase { color: var(--color-green); font-weight: 700; }
.mle-score { font-size: 2.6em; font-weight: 700; margin: 12px 0; }
.mle-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
.mle-stat { border: 1px solid var(--background-modifier-border); border-radius: 10px; padding: 12px; text-align: center; }
.mle-stat-n { font-size: 1.6em; font-weight: 700; }
.mle-stat-l { color: var(--text-muted); font-size: .85em; }
.mle-bar-row { display: grid; grid-template-columns: 110px 1fr 40px; gap: 10px; align-items: center; font-size: .88em; }
.mle-bar { height: 10px; border-radius: 5px; background: var(--background-modifier-hover); overflow: hidden; }
.mle-bar-fill { height: 100%; background: var(--interactive-accent); }
.mle-bar-n { text-align: right; color: var(--text-muted); }
.mle-modal { width: min(620px, 94vw); }
.mle-modal .modal-content { padding: 0; }
.mle-pop { background: var(--background-primary); border: none; padding: 26px 28px 18px; }
.mle-pop-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.mle-pop-sec { color: var(--text-faint); font-size: .8em; }
.mle-divider { height: 1px; background: var(--background-modifier-border); margin: 2px 0; }
.mle-pop-meta { font-size: .78em; color: var(--text-faint); }
.mle-pop-foot { display: flex; align-items: center; gap: 10px; padding: 12px 20px 4px; border-top: 1px solid var(--background-modifier-border); }
.mle-grow { flex: 1; }
.mle-nav { display: inline-flex; align-items: center; justify-content: center; padding: 4px 8px !important; }
.mle-nav svg { width: 18px; height: 18px; }
.is-mobile .mle { padding: 12px 12px 40px; }
.is-mobile .mle-stats { grid-template-columns: repeat(2, 1fr); }
`;
