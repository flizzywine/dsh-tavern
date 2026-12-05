function createStageMixer({React, Icon, Slider, audio:forkStageAudio, sounds:forkUiSfx, entries:stageEntries, report:useStageEntryState, icons:ICON_PATHS, fields}) {
let disposed = false;
const lowIcon = "M4 9.5v5h3.5l4.5 3.5v-12L7.5 9.5H4zM15.5 9a4.2 4.2 0 0 1 0 6";
const ownsIcon = ICON_PATHS && !ICON_PATHS['speaker-low'];
if (ownsIcon) ICON_PATHS['speaker-low'] = lowIcon;
function useStageAudioState() { return React.useSyncExternalStore(forkStageAudio.subscribe, forkStageAudio.getSnapshot); }
// the stage's audio layers. CONFIG › 声音 lists every layer
// (GalMixerRows); the top bar's 「声音」 entry opens it. State: forkStageAudio (stage-audio.js). Styled only through the
// stage UI tokens (--gal-ui-*).

// ui (界面音效, ui-sfx.js) is listed but stays out of galMixLevel: the icon speaks for the story's sound.
const GAL_MIX_LAYERS = [["master", (globalThis.__dshTavernT?.("stageMixer.d6061cd7") ?? "总音量")], ["voice", (globalThis.__dshTavernT?.("common.0f10bb37") ?? "配音")], ["music", (globalThis.__dshTavernT?.("common.d77bcb52") ?? "背景音乐")], ["sfx", (globalThis.__dshTavernT?.("common.505e64c2") ?? "音效")], ["ambience", (globalThis.__dshTavernT?.("common.78d3511a") ?? "环境音")], ["ui", (globalThis.__dshTavernT?.("stageMixer.6034f06d") ?? "界面音效")]];
// The whole mix at a glance: "muted" when nothing can be heard (master muted / zero, or every layer muted /
// zero), "partial" when some layer is silenced, else "normal". Pure; tests/fork-gal-config.test.mjs.
function galMixLevel(state) {
    const heard = layer => !(state && state.muted && state.muted[layer]) && Number(state && state[layer]) > 0;
    if (!heard("master")) return "muted";
    const on = ["voice", "music", "sfx", "ambience"].filter(heard).length;
    return on === 0 ? "muted" : on < 4 ? "partial" : "normal";
}
// What the switch does (stage-audio-math.js AUDIO_DUCK; off holds every bus at its slider level).
const GAL_DUCK_HELP = (globalThis.__dshTavernT?.("stageMixer.906e276e") ?? "角色说话或打电话时，自动压低背景音乐、环境音和音效，让台词听得清；音效响起时也会稍稍压低背景音乐和环境音。关闭后各层只按滑块音量播放。");
function galMixIcon(level) { return level === "muted" ? "speaker-off" : level === "partial" ? "speaker-low" : "speaker"; }

// One row per layer: mute toggle, label, slider and value; a mute keeps the slider's value, unmuting restores it
// (forkStageAudio keeps volume and mute apart; moving the slider unmutes). No now-playing names here (
// the skin's sound panel shows no track or ambience titles; those live in the HUD only).
// props: { state (forkStageAudio.get()), tests: { voice(), sfx() }, duck ({ on, onChange }: the 自动混音 row, one more row of the same grid) }.
function GalMixerRows(props) {
    const h = React.createElement;
    const state = props.state, tests = props.tests || {};
    return h("div", { className: "fork-gal-mix is-large", role: "group", "aria-label": (globalThis.__dshTavernT?.("stageMixer.28f736da") ?? "各层音量") },
        GAL_MIX_LAYERS.map(function ([layer, label]) {
            const muted = Boolean(state.muted && state.muted[layer]);
            const value = Number(state[layer]) || 0, percent = Math.round(value * 100);
            const test = layer !== "master" && layer !== "music" && layer !== "ambience" ? layer === "ui" ? () => forkUiSfx.play("confirm") : tests[layer] || null : null;
            return h("div", { key: layer, className: "fork-gal-mix-row" + (layer === "master" ? " is-master" : "") + (muted ? " is-muted" : ""), "data-layer": layer },
                h("button", { type: "button", className: "fork-gal-mix-mute", "aria-pressed": muted, "aria-label": muted ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageMixer.c6910434", { p0: label }) : ("取消" + label + "静音")) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageMixer.4fcac5ae", { p0: label }) : (label + "静音")), title: muted ? (globalThis.__dshTavernT?.("stageMixer.59bc75ca") ?? "取消静音") : (globalThis.__dshTavernT?.("stageMixer.afdbd1dd") ?? "静音"),
                    onClick: () => { if (!disposed) forkStageAudio.toggleMute(layer); } }, h(Icon, { name: muted ? "speaker-off" : "speaker", size: 20 })),
                h("span", { className: "fork-gal-mix-label" }, h("b", null, label)),
                // the shared Slider (inline-field.js) in the stage skin.
                h(Slider, { skin: "fork-gal-slider", className: "fork-gal-mix-slider", min: 0, max: 1, step: 0.01, value,
                    label: layer === "master" ? label : (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageMixer.7958d0be", { p0: label }) : (label + "音量")), valueText: muted ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageMixer.4a824299", { p0: percent }) : ("静音（" + percent + "）")) : String(percent),
                    onChange: next => { if (!disposed) forkStageAudio.setVolume(layer, next); } }),
                h("output", { className: "fork-gal-mix-value", "aria-hidden": true }, percent),
                (layer === "master" || layer === "music" || layer === "ambience" ? h("span", { className: "fork-gal-mix-test is-none", "aria-hidden": true })
                    : h("button", { type: "button", className: "fork-gal-mix-test", disabled: !test, title: test ? (layer === "voice" ? (globalThis.__dshTavernT?.("stageMixer.beebc681") ?? "试听本句配音") : layer === "ui" ? (globalThis.__dshTavernT?.("stageMixer.4ada10c1") ?? "试听界面音效") : (globalThis.__dshTavernT?.("stageMixer.5a659dcc") ?? "试听音效")) : layer === "voice" ? (globalThis.__dshTavernT?.("stageMixer.22387b96") ?? "这一页没有配音") : (globalThis.__dshTavernT?.("stageMixer.d178bacb") ?? "没有可试听的音效"),
                        "aria-label": layer === "voice" ? (globalThis.__dshTavernT?.("stageMixer.25020d3e") ?? "试听配音") : layer === "ui" ? (globalThis.__dshTavernT?.("stageMixer.4ada10c1") ?? "试听界面音效") : (globalThis.__dshTavernT?.("stageMixer.5a659dcc") ?? "试听音效"), onClick: () => { if (!disposed && test) test(); } }, h(Icon, { name: "play", size: 18 }))));
        }).concat(props.duck ? [h("div", { key: "duck", className: "fork-gal-mix-row is-duck", "data-layer": "duck" },
            // the same speaker in the mute column as every layer row, a mark only (the switch is the control).
            h("span", { className: "fork-gal-mix-mute is-mark", "aria-hidden": true }, h(Icon, { name: "speaker", size: 20 })),
            h("span", { className: "fork-gal-mix-label" }, h("b", null, (globalThis.__dshTavernT?.("stageMixer.3c7414bd") ?? "自动混音")), h(fields.HelpTip, { label: (globalThis.__dshTavernT?.("stageMixer.b62917f2") ?? "自动混音说明") }, GAL_DUCK_HELP)),
            // Upstream stage core 37: off = no ducking (stage-audio.js); sliders and 总音量 are unchanged.
            h("div", { className: "fork-gal-mix-switch" }, h(fields.Switch, { label: (globalThis.__dshTavernT?.("stageMixer.3c7414bd") ?? "自动混音"), checked: props.duck.on, onChange: props.duck.onChange })))] : []));
}

// the top bar's 「声音」 entry opens CONFIG › 声音 - the one set of sliders; its glyph
// still says muted / partial / normal at a glance.
function GalSoundEntry({ openConfig }) {
    const h = React.createElement;
    const level = galMixLevel(useStageAudioState());
    const said = level === "muted" ? (globalThis.__dshTavernT?.("stageMixer.a074ec8d") ?? "已静音") : level === "partial" ? (globalThis.__dshTavernT?.("stageMixer.06b9c891") ?? "部分静音") : "";
    useStageEntryState("sound", { available: true, icon: galMixIcon(level), detail: said });
    return h("button", { type: "button", className: "fork-gal-mixer-toggle", "data-level": level, "aria-haspopup": "dialog",
        "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageMixer.d00625b7", { p0: said ? "（" + said + "）" : "" }) : ("声音" + (said ? "（" + said + "）" : ""))), title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageMixer.d00625b7", { p0: said ? " · " + said : "" }) : ("声音" + (said ? " · " + said : ""))),
        onClick: event => { event.stopPropagation(); if (!disposed) openConfig("sound", event.currentTarget); } }, h(Icon, { name: galMixIcon(level), size: 16 }));
}
const unregister = stageEntries?.register({ id: "sound", priority: 70, group: "scene", icon: "speaker", label: (globalThis.__dshTavernT?.("common.ab9ff81d") ?? "声音"),
    render: ctx => React.createElement(GalSoundEntry, { openConfig: ctx.openConfig }) });
function GalConfigSound(props) {
    const h = React.createElement;
    const state = useStageAudioState();
    return fields.group((globalThis.__dshTavernT?.("assetPackEntryUi.1aa999a5") ?? "音量"),
        h(React.Fragment, null, h("span", null, (globalThis.__dshTavernT?.("stageMixer.f9c13364") ?? "每层各自静音，静音时滑块保留原值。")), h("span", null, (globalThis.__dshTavernT?.("stageMixer.f58dff86") ?? "▶ 试听：配音播放当前这一句，音效播放一个短提示音。"))),
        h(GalMixerRows, { state, tests: props.tests, duck: { on: state.duck !== false, onChange: on => {if(!disposed)forkStageAudio.setDucking(on);} } }));
}

return {Sound:GalConfigSound, Rows:GalMixerRows, level:galMixLevel, icon:galMixIcon, dispose() {
    if (disposed) return;
    disposed = true;
    try { unregister?.(); } finally { if (ownsIcon && ICON_PATHS['speaker-low'] === lowIcon) delete ICON_PATHS['speaker-low']; }
}};
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {createStageMixer};
