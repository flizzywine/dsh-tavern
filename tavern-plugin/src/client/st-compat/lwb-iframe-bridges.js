// Clean-Room LittleWhiteBox iframe full bridge layer for DSH Tavern st-compat.
// Thin aggregator re-exporting host bridge, worldbook actions, and iframe client APIs.

export { XIAOBAIX_HOST_SOURCE } from "./lwb-shared.js";
export { LWB_WORLDBOOK_ACTIONS } from "./lwb-iframe-worldbook.js";
export { installLwbIframeHostBridge } from "./lwb-iframe-host.js";
export {
	installLwbIframeClientApi,
	buildLwbIframeInlineSnippet,
} from "./lwb-iframe-client.js";
