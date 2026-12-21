// Centralized DSH host DOM selector & CSS-module compatibility adapter
// (see docs/specs/ui-architecture.md §3.4).
// Business components must not hardcode obfuscated host CSS-module class names directly;
// keep all host-version coupling isolated inside src/client/host/.

// DSH 0.2.1+ DesktopUpdateIndicator / DesktopUpdateBadge. Tavern owns its
// update workflow; never offer the host's independent upgrade inside Tavern's shell.
const DSH_HOST_UPDATE_INDICATOR_CSS = 'body.dsh-tavern-shell-active .VUhOWa_indicator, body.dsh-tavern-shell-active .VUhOWa_badge { display: none !important; }';

// Stylesheet tail anchors: engine stylesheets always insert before skin & mobile override sheets.
const DSH_HOST_TAIL_STYLESHEET_SELECTOR = 'style[data-plugin-css="dsh-dream-skin/interface-skin"], style[data-plugin-css="dsh-web-mobile/mobile.css"]';
