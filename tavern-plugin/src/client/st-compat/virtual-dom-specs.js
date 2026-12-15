// Declarative SillyTavern public/index.html skeleton specs for DSH Tavern.
// Split into 4 categories so host DOM compatibility stays decoupled from DSH React UI.

export const ST_VIRTUAL_DOM_CATEGORIES = Object.freeze({
	INERT: "inert",
	STATE_PROXY: "state-proxy",
	LAYOUT_ANCHOR: "layout-anchor",
	UI_SLOT: "ui-slot",
});

export const ST_LAYOUT_ANCHOR_IDS = Object.freeze([
	"sheld",
	"form_sheld",
	"send_form",
	"top-settings-holder",
	"top-bar",
]);

export const ST_LAYOUT_TARGET_SELECTORS = Object.freeze({
	chat: Object.freeze([
		"[data-conversation-scroll]",
		'[data-slot="conversation.view"]',
		'[data-slot="main.conversation"]',
	]),
	composer: Object.freeze([
		'[data-slot="conversation.composer"] [data-composer-card]',
		"[data-composer-card]",
		'[data-slot="conversation.composer"]',
	]),
	topbar: Object.freeze([
		'[data-slot="conversation.session.header"]',
		'[data-slot="conversation.header"] > header',
		'[data-slot="conversation.header"]',
		"[data-phase] > header",
	]),
});

const INERT_SPECS = [
	// Character editor mirror
	{
		id: "rm_ch_create_block",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
	},
	{
		id: "form_create",
		tag: "form",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
		parentId: "rm_ch_create_block",
		className: "form_create",
		attributes: { actiontype: "", autocomplete: "off" },
	},
	{
		id: "character_json_data",
		tag: "textarea",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
		parentId: "form_create",
		attributes: { name: "json_data" },
		stateKey: "characterJsonData",
	},
	{
		id: "avatar_url_pole",
		tag: "input",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
		parentId: "form_create",
		attributes: { type: "hidden", name: "avatar_url", value: "" },
		stateKey: "avatarUrl",
	},
	{
		id: "name_input",
		tag: "input",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
		parentId: "form_create",
		attributes: { type: "text", name: "ch_name", value: "" },
		stateKey: "name",
	},
	{
		id: "description_textarea",
		tag: "textarea",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
		parentId: "form_create",
		attributes: { name: "description" },
		stateKey: "description",
	},
	{
		id: "personality_textarea",
		tag: "textarea",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
		parentId: "form_create",
		attributes: { name: "personality" },
		stateKey: "personality",
	},
	{
		id: "scenario_textarea",
		tag: "textarea",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
		parentId: "form_create",
		attributes: { name: "scenario" },
		stateKey: "scenario",
	},
	{
		id: "firstmessage_textarea",
		tag: "textarea",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
		parentId: "form_create",
		attributes: { name: "first_mes" },
		stateKey: "firstMes",
	},
	{
		id: "mes_example_textarea",
		tag: "textarea",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
		parentId: "form_create",
		attributes: { name: "mes_example" },
		stateKey: "mesExample",
	},
	{
		id: "character_note_textarea",
		tag: "textarea",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
		parentId: "form_create",
		attributes: { name: "character_note" },
		stateKey: "characterNote",
	},
	{
		id: "character_popup",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "character-editor",
	},

	// World info / user / configuration mirror
	{
		id: "WorldInfo",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "world-info",
	},
	{
		id: "world_editor_select",
		tag: "select",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "world-info",
		parentId: "WorldInfo",
		attributes: { name: "world_editor_select" },
	},
	{
		id: "world_info_sort_order",
		tag: "select",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "world-info",
		parentId: "WorldInfo",
		options: [{ value: "13", label: "自定义排序" }],
	},
	{
		id: "user_avatar_image",
		tag: "img",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "user-config",
		attributes: { alt: "" },
		stateKey: "userAvatar",
	},
	{
		id: "user-settings-block",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "user-config",
	},
	{
		id: "ai-response-configuration",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "user-config",
	},
	{
		id: "extensions_settings",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "extensions",
	},
	{
		id: "extensions_settings2",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "extensions",
	},
	{
		id: "right-nav-panel",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "navigation",
	},
	{
		id: "left-nav-panel",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "navigation",
	},
	{
		id: "rm_api_block",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "settings",
	},
	{
		id: "rm_extensions_block",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.INERT,
		group: "extensions",
	},
];

const STATE_PROXY_SPECS = [
	{
		id: "mes_stop",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.STATE_PROXY,
		group: "generation-control",
		className: "fa-solid fa-circle-stop interactable",
		attributes: { role: "button", tabindex: "-1" },
		initialVisible: false,
	},
	{
		id: "send_but",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.STATE_PROXY,
		group: "generation-control",
		className: "fa-solid fa-paper-plane interactable",
		attributes: { role: "button", tabindex: "-1" },
		initialVisible: true,
	},
	{
		id: "option_start_new_chat",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.STATE_PROXY,
		group: "session-control",
		className: "list-group-item interactable",
		attributes: { role: "button", tabindex: "-1" },
	},
	{
		id: "chat",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.STATE_PROXY,
		group: "chat-root",
		adoptSelector: "[data-conversation-scroll]",
	},
];

const LAYOUT_ANCHOR_SPECS = [
	{
		id: "sheld",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.LAYOUT_ANCHOR,
		group: "layout",
		anchorTarget: "chat",
	},
	{
		id: "form_sheld",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.LAYOUT_ANCHOR,
		group: "layout",
		anchorTarget: "composer",
	},
	{
		id: "send_form",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.LAYOUT_ANCHOR,
		group: "layout",
		anchorTarget: "composer",
	},
	{
		id: "top-settings-holder",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.LAYOUT_ANCHOR,
		group: "layout",
		anchorTarget: "topbar",
	},
	{
		id: "top-bar",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.LAYOUT_ANCHOR,
		group: "layout",
		anchorTarget: "topbar",
	},
];

const UI_SLOT_SPECS = [
	{
		id: "extensionsMenuButton",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.UI_SLOT,
		group: "extensions-menu",
		className: "fa-solid fa-wand-magic-sparkles interactable",
		attributes: { role: "button", tabindex: "-1" },
	},
	{
		id: "extensionsMenu",
		tag: "div",
		category: ST_VIRTUAL_DOM_CATEGORIES.UI_SLOT,
		group: "extensions-menu",
		className: "list-group",
	},
];

export const ST_VIRTUAL_DOM_SPECS = Object.freeze(
	[...INERT_SPECS, ...STATE_PROXY_SPECS, ...LAYOUT_ANCHOR_SPECS, ...UI_SLOT_SPECS].map(spec => Object.freeze({
		...spec,
		attributes: spec.attributes ? Object.freeze({ ...spec.attributes }) : undefined,
		options: spec.options ? Object.freeze(spec.options.map(option => Object.freeze({ ...option }))) : undefined,
	}))
);

export const ST_VIRTUAL_DOM_SPEC_BY_ID = Object.freeze(
	Object.fromEntries(ST_VIRTUAL_DOM_SPECS.map(spec => [spec.id, spec]))
);
