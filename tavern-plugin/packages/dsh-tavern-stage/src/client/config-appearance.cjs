function createStageConfigAppearance({React:react, window, document, getComputedStyle, fields, rpc, cards:bubbleStore, reading:sharedReading, quality:sharedQuality, themes:STAGE_THEMES, prefetch:stageSkinPrefetch, frameRate:galFrameRate, handheld:galDeviceHandheld, sounds:forkUiSfx, FloatingPanel, Icon, Spinner, ResetButton}) {
let disposed=false;
const cleanups=new Set();
const stageReading={...sharedReading,set:value=>{if(!disposed)sharedReading.set(value);}};
const stageQuality={...sharedQuality,set:value=>{if(!disposed)sharedQuality.set(value);}};
const {group:galConfigGroup,row:galConfigRow,segmented:galConfigSegmented,Switch:GalConfigSwitch}=fields;
const React={...react,createElement(type,props,...children){
    const guarded=props&&Object.fromEntries(Object.entries(props).map(([name,value])=>[name,/^on[A-Z]/.test(name)&&typeof value==='function'?(...args)=>{if(!disposed)return value(...args);}:value]));
    return react.createElement(type,guarded,...children);
},useEffect(setup,deps){react.useEffect(()=>{
    if(disposed)return;
    const cleanup=setup();if(typeof cleanup!=='function')return;
    let active=true;const release=()=>{if(!active)return;active=false;cleanups.delete(release);cleanup();};cleanups.add(release);return release;
},deps);}};
function useStageReading(){return React.useSyncExternalStore(stageReading.subscribe,stageReading.get);}
function useStageQuality(){return React.useSyncExternalStore(stageQuality.subscribe,stageQuality.get);}
function useStageQualitySetting(){return React.useSyncExternalStore(stageQuality.subscribe,stageQuality.setting);}
const GAL_QUALITY_NAMES = { high: (globalThis.__dshTavernT?.("imageSettings.b096b3f5") ?? "高"), medium: (globalThis.__dshTavernT?.("imageSettings.0869071c") ?? "中"), saver: (globalThis.__dshTavernT?.("stageConfigAppearance.238c8762") ?? "省电") };
function check(){if(disposed)throw Object.assign(new Error((globalThis.__dshTavernT?.("stageConfigAppearance.a512db70") ?? "舞台已停用")),{code:'STAGE_DISABLED'});}
const galConfigSaves = new Map();
function galConfigSaveSkin(sessionId, choice) {
    if(disposed)return Promise.reject(Object.assign(new Error((globalThis.__dshTavernT?.("stageConfigAppearance.a512db70") ?? "舞台已停用")),{code:"STAGE_DISABLED"}));
    const previous = galConfigSaves.get(sessionId) || Promise.resolve();
    const run = previous.catch(() => {}).then(async function () {
        check();
        const data = bubbleStore.get(sessionId);
        if (!data || !data.cardPath) throw new Error((globalThis.__dshTavernT?.("stageConfigAppearance.77ba97a6") ?? "没有可保存的人物卡设置"));
        const current = await rpc('getCardAssetBindings', { path: data.cardPath }, sessionId);
        check();
        if(bubbleStore.get(sessionId)?.cardPath!==data.cardPath)throw new Error((globalThis.__dshTavernT?.("stageConfigAppearance.b20c6cfb") ?? "人物卡已切换"));
        // the card's one skin value 「使用皮肤」 (stage.defaultSkin); null clears it (the global default applies). The retired
        // per-player skinChoice an older card may still hold is dropped here.
        const { defaultSkin: _was, skinChoice: _retired, ...stage } = current.extension.stage || {};
        await rpc('saveCardAssetBindings', { path: data.cardPath, expectedRevision: current.revision, patch: { stage: choice === null ? stage : { ...stage, defaultSkin: choice } } }, sessionId);
        check();
        const result = await rpc('getDialogueBubbles', {}, sessionId);
        check();
        if(bubbleStore.get(sessionId)?.cardPath===data.cardPath)bubbleStore.set(sessionId, result);
        return result;
    });
    galConfigSaves.set(sessionId, run);
    const clear=()=>{if(galConfigSaves.get(sessionId)===run)galConfigSaves.delete(sessionId);};
    run.then(clear,clear);
    return run;
}

function galSkinKey(value) { return typeof value === "string" ? value : value ? JSON.stringify([value.packId, value.kind, value.assetId]) : ""; }
// What a choice's thumbnail paints: a built-in renders its own theme scope; a pack skin uses the palette the host
// sent with the choice (choice.preview) or, when it is the card's current skin, that skin document; else unknown.
function galSkinPreview(choice, stage) {
    const value = choice && choice.value;
    if (typeof value === "string") return { theme: value };
    const current = stage && stage.skin && stage.skin.ref && stage.skin.document && galSkinKey(stage.skin.ref) === galSkinKey(value) ? stage.skin.document : null;
    const paint = choice && choice.preview || current && { ...current.textbox && current.textbox.paint, ...current.ui };
    if (!paint || !paint.bg) return { unknown: true };
    const radius = current && (current.ui && current.ui.radius != null ? current.ui.radius : current.textbox && current.textbox.shape && current.textbox.shape.radius);
    return { style: { "--gal-ui-surface-2": paint.bg, "--gal-ui-ink": paint.fg || paint.bg, "--gal-ui-accent": paint.accent || paint.fg, "--gal-ui-line": paint.border || paint.fgMuted || paint.fg,
        // A pack skin has no gem of its own: the neutral caret, not the current theme's shape.
        "--gal-ui-gem": "polygon(0 0, 100% 0, 50% 100%)", "--gal-ui-gem-width": "9px", "--gal-ui-gem-height": "7px",
        "--gal-ui-gem-fill": paint.accent || paint.fg, ...(radius != null ? { "--gal-ui-radius": radius + "px" } : {}) } };
}
function GalConfigSkinThumb(props) {
    const h = React.createElement;
    const look = galSkinPreview(props.choice, props.stage);
    const label = String(props.choice && props.choice.label || "");
    if (look.unknown) return h("span", { className: "fork-gal-config-theme-art is-unknown", "aria-hidden": true }, h("b", null, Array.from(label)[0] || "?"));
    return h("span", { className: "fork-gal-config-theme-art" + (look.theme ? " fork-gal-theme-scope" : ""), "data-theme": look.theme, style: look.style, "aria-hidden": true },
        h("i", { className: "art-name" }), h("i", { className: "art-line" }), h("i", { className: "art-line is-short" }), h("i", { className: "art-gem" }));
}
// props: { label, choices [{ value, label, preview?, resource? }], value, stage, theme, reducedMotion, busy, onChange(value),
// onWarm(choice) }. busy: the chosen skin is still being saved or read - the trigger already shows it, a spinner in place of
// the chevron, no words (R25). onWarm: the player points at an option (hover, focus, press) - its bundle can be read ahead.
function GalConfigSkinSelect(props) {
    const h = React.createElement;
    const [open, setOpen] = React.useState(false);
    const wrap = React.useRef(null), trigger = React.useRef(null), pop = React.useRef(null);
    const key = galSkinKey(props.value);
    const choices = props.choices || [];
    const current = choices.find(choice => galSkinKey(choice.value) === key) || null;
    const name = current ? current.label : (globalThis.__dshTavernT?.("common.53e2db70") ?? "未选择");
    function close(refocus) {
        setOpen(false);
        if (refocus && trigger.current && typeof trigger.current.focus === "function") trigger.current.focus({ preventScroll: true });
    }
    function choose(choice) {
        forkUiSfx.play("toggle");
        close(true);
        if (galSkinKey(choice.value) !== key) props.onChange(choice.value);
    }
    // Open: focus the chosen option; Esc (capture, before the CONFIG screen) and a press outside close it.
    React.useEffect(function () {
        if (!open || typeof window === "undefined" || typeof document === "undefined") return undefined;
        let active=true;
        const root = pop.current;
        const chosen = root && root.querySelector ? root.querySelector('[role="option"][aria-selected="true"]') || root.querySelector('[role="option"]') : null;
        if (chosen && typeof chosen.focus === "function") chosen.focus({ preventScroll: false });
        function outside(event) {
            if(!active||disposed)return;
            const target = event.target;
            if (wrap.current && wrap.current.contains(target) || pop.current && pop.current.contains(target)) return;
            setOpen(false);
        }
        function escape(event) {
            if(!active||disposed)return;
            if (event.key !== "Escape") return;
            event.preventDefault(); event.stopImmediatePropagation(); event.stopPropagation();
            close(true);
        }
        document.addEventListener("pointerdown", outside, true);
        window.addEventListener("keydown", escape, true);
        return () => { active=false; document.removeEventListener("pointerdown", outside, true); window.removeEventListener("keydown", escape, true); };
    }, [open]);
    function onListKey(event) {
        event.stopPropagation();
        if (event.key === "Tab") { event.preventDefault(); close(true); return; }
        const items = pop.current && pop.current.querySelectorAll ? Array.from(pop.current.querySelectorAll('[role="option"]')) : [];
        if (!items.length) return;
        const at = items.indexOf(typeof document !== "undefined" ? document.activeElement : null);
        const next = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? (at < 0 ? items.length - 1 : at - 1) : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : null;
        if (next === null) return;
        event.preventDefault();
        items[(next + items.length) % items.length].focus();
    }
    // Presses on the list's padding keep focus on an option (Esc then still reaches the select).
    function keepFocus(event) { if (!(event.target && event.target.closest && event.target.closest('[role="option"]'))) event.preventDefault(); }
    // The list is portaled outside the stage: it re-derives the stage tokens (theme scope), the surface's list art and the
    // current skin's font declaration (fields.popoverScope).
    const scope = open ? fields.popoverScope(trigger.current, getComputedStyle) : null;
    const list = h("div", { className: "fork-gal-skin-list", role: "listbox", "aria-label": props.label, onKeyDown: onListKey },
        choices.map(choice => {
            const selected = galSkinKey(choice.value) === key;
            const warm = selected || !props.onWarm ? undefined : () => props.onWarm(choice);
            return h("button", { key: galSkinKey(choice.value), type: "button", role: "option", "aria-selected": selected, className: "fork-gal-skin-option" + (selected ? " is-on" : ""),
                "data-value": typeof choice.value === "string" ? choice.value : choice.value.assetId, onPointerEnter: warm, onFocus: warm, onPointerDown: warm, onClick: () => choose(choice) },
                h(GalConfigSkinThumb, { choice, stage: props.stage }),
                h("b", { className: "fork-gal-skin-option-name" }, choice.label),
                h("span", { className: "fork-gal-skin-option-check", "aria-hidden": true }, selected ? h(Icon, { name: "check", size: 16 }) : null));
        }));
    const popover = open ? h(FloatingPanel, { anchor: trigger, popRef: pop, className: "fork-gal-skin-pop fork-gal-theme-scope", style: scope.style, "data-theme": props.theme || "", ...scope.attrs, "data-reduced-motion": props.reducedMotion || undefined,
        gap: 8, minWidth: trigger.current ? trigger.current.offsetWidth : 0, onMouseDown: keepFocus }, list) : null;
    return h("div", { ref: wrap, className: "fork-gal-skin-pick" + (open ? " is-open" : "") },
        h("button", { ref: trigger, type: "button", className: "fork-gal-skin-trigger", "aria-haspopup": "listbox", "aria-expanded": open, "aria-label": props.label + "：" + name,
            "aria-busy": props.busy ? true : undefined,
            onClick: () => setOpen(value => !value),
            onKeyDown: event => { if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) { event.preventDefault(); setOpen(true); } } },
            current ? h(GalConfigSkinThumb, { choice: current, stage: props.stage }) : null,
            h("span", { className: "fork-gal-skin-trigger-name" }, name),
            props.busy ? h(Spinner, { className: "fork-gal-skin-busy", delay: 0 }) : h(Icon, { name: "chevron", size: 16 })),
        popover);
}

// A sample line typed at the chosen speed, then held for the auto wait (as a silent page would be), then again.
// 画面 (PROPOSAL §五): 外观 - 本卡皮肤 (the card's 「使用皮肤」, ↺ clears it back to the global default) and 顶栏按钮 (the
// player's choice over the skin's hud.reveal, ↺ back to the skin's); 效果 - quality, frame cap, motion, flashes.
function GalConfigScreenTab(props) {
    const h = React.createElement;
    const quality = useStageQuality(), qualitySetting = useStageQualitySetting();
    const reading = useStageReading();
    const stage = props.data && props.data.config && props.data.config.stage || {};
    const choices = stage.skinChoices || STAGE_THEMES.map(([value, label]) => ({ value, label }));
    const [skinError, setSkinError] = React.useState("");
    // The choice being saved (the trigger shows it at once, busy); after the save the stage reports its bundle read (skinPending).
    const [savingSkin, setSavingSkin] = React.useState(null), saveTicket = React.useRef(0);
    const lifetime=React.useRef(0);
    React.useEffect(()=>{lifetime.current++;return()=>{lifetime.current++;};},[props.sessionId]);
    const saveSkin = choice => {
        if(disposed)return;
        const epoch=lifetime.current;
        const live=()=>!disposed&&lifetime.current===epoch&&saveTicket.current===ticket;
        const ticket = ++saveTicket.current;
        setSkinError(""); setSavingSkin({ value: choice });
        galConfigSaveSkin(props.sessionId, choice).catch(error => {if(live())setSkinError(String(error && error.message || error));})
            .then(() => { if (live()) setSavingSkin(null); });
    };
    const warmSkin = choice => { if (choice.resource && typeof stageSkinPrefetch === "function") stageSkinPrefetch(props.sessionId, choice.resource); };
    const nameOf = value => (choices.find(choice => galSkinKey(choice.value) === galSkinKey(value)) || {}).label || "";
    const hudNames = { auto: (globalThis.__dshTavernT?.("stageConfigAppearance.90482e5d") ?? "自动隐藏"), always: (globalThis.__dshTavernT?.("stageConfigAppearance.89472c9e") ?? "一直显示") };
    const skinRow = h("div", { className: "fork-gal-config-value-reset is-select", "data-fk-control": "select" },
        h(GalConfigSkinSelect, { label: (globalThis.__dshTavernT?.("stageConfigAppearance.bd478021") ?? "本卡皮肤"), choices, value: savingSkin ? savingSkin.value === null ? stage.skinFallback : savingSkin.value : stage.defaultSkin || stage.theme || "classic", stage, theme: stage.theme || "classic",
            reducedMotion: reading.reducedMotion === true, busy: Boolean(savingSkin) || props.skinPending === true, onChange: saveSkin, onWarm: warmSkin }),
        stage.cardSkin ? h(ResetButton, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageConfigAppearance.fe9fffa8", { p0: nameOf(stage.skinFallback) ? "「" + nameOf(stage.skinFallback) + "」" : "" }) : ("恢复为默认皮肤" + (nameOf(stage.skinFallback) ? "「" + nameOf(stage.skinFallback) + "」" : ""))), onClick: () => saveSkin(null) }) : null);
    const hudRow = h("div", { className: "fork-gal-config-value-reset is-select", "data-fk-control": "segmented" },
        galConfigSegmented({ label: (globalThis.__dshTavernT?.("stageConfigAppearance.6372bd77") ?? "顶栏按钮"), value: reading.hudReveal || props.skinHud, options: [["auto", hudNames.auto], ["always", hudNames.always]], onChange: value => stageReading.set({ hudReveal: value }) }),
        reading.hudReveal ? h(ResetButton, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageConfigAppearance.51019d4b", { p0: hudNames[props.skinHud] }) : ("恢复为皮肤默认（" + hudNames[props.skinHud] + "）")), onClick: () => stageReading.set({ hudReveal: null }) }) : null);
    return h(React.Fragment, null,
        galConfigGroup(skinError ? [(globalThis.__dshTavernT?.("widgetSettingsUi.09b58aa3") ?? "外观"), h("span", { key: "error", className: "fork-gal-config-caption-alert", role: "alert" }, "⚠ " + skinError)] : (globalThis.__dshTavernT?.("widgetSettingsUi.09b58aa3") ?? "外观"), null,
            galConfigRow((globalThis.__dshTavernT?.("stageConfigAppearance.bd478021") ?? "本卡皮肤"), skinRow, h(React.Fragment, null, h("span", null, (globalThis.__dshTavernT?.("stageConfigAppearance.3cacc658") ?? "只换这张卡的皮肤，导出卡时一起带走。")),
                h("span", null, (globalThis.__dshTavernT?.("stageConfigAppearance.b78d5994") ?? "↺ 改用 舞台设置 › 舞台模式 › 皮肤 的默认皮肤。皮肤不可用时先退回默认皮肤，再退回「经典」。导演临时换的皮肤（如场景光效）结束后也回到这里。")))),
            galConfigRow((globalThis.__dshTavernT?.("stageConfigAppearance.6372bd77") ?? "顶栏按钮"), hudRow, h(React.Fragment, null, h("span", null, (globalThis.__dshTavernT?.("stageConfigAppearance.27c6fc89") ?? "背景、BGM、声音、手机、电影模式这一排按钮。")),
                h("span", null, (globalThis.__dshTavernT?.("stageConfigAppearance.a8c95678") ?? "自动隐藏：鼠标移到画面上方、打开菜单或用 Tab 时出现，地点或曲子变化时标签也会出现几秒。默认跟随皮肤。"))))),
        galConfigGroup((globalThis.__dshTavernT?.("stageConfigAppearance.151ddd4f") ?? "效果"), null,
            galConfigRow((globalThis.__dshTavernT?.("imageSettings.878081d9") ?? "画质"), galConfigSegmented({ label: (globalThis.__dshTavernT?.("imageSettings.878081d9") ?? "画质"), value: qualitySetting, options: [["auto", (globalThis.__dshTavernT?.("common.4afad877") ?? "自动")], ["high", (globalThis.__dshTavernT?.("imageSettings.b096b3f5") ?? "高")], ["medium", (globalThis.__dshTavernT?.("imageSettings.0869071c") ?? "中")], ["saver", (globalThis.__dshTavernT?.("stageConfigAppearance.238c8762") ?? "省电")]], onChange: value => stageQuality.set(value) }),
                h(React.Fragment, null, h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageConfigAppearance.e5d20a02", { p0: GAL_QUALITY_NAMES[quality] }) : ("自动：电脑用「高」，手机和平板用「中」，电量低或性能弱时用「省电」。这台设备现在是「" + GAL_QUALITY_NAMES[quality] + "」。"))),
                    h("span", null, (globalThis.__dshTavernT?.("stageConfigAppearance.860688e7") ?? "高：画面静止时每秒 30 帧。中：人物和背景的分辨率降低，逐字出现的文字不再淡入，画面静止时每秒 15 帧。省电：分辨率再降，去掉颗粒、泛光、景深等重滤镜，粒子减少，静止时每秒 10 帧。只记在这台设备上。")))),
            galConfigRow((globalThis.__dshTavernT?.("stageConfigAppearance.dc812f39") ?? "帧率上限"), galConfigSegmented({ label: (globalThis.__dshTavernT?.("stageConfigAppearance.dc812f39") ?? "帧率上限"), value: String(galFrameRate(quality, true, Infinity, reading.frameCap, galDeviceHandheld())), options: [["30", "30"], ["60", "60"], ["120", "120"], ["0", (globalThis.__dshTavernT?.("stageConfigAppearance.2befd410") ?? "跟随屏幕")]], onChange: value => stageReading.set({ frameCap: Number(value) }) }),
                (globalThis.__dshTavernT?.("stageConfigAppearance.f30b0e9f") ?? "上限越高越流畅，但会增加 GPU 负载和耗电。跟随屏幕不额外限帧；静止场景自动降帧。画质为「省电」时仍限制为 30 帧。")),
            galConfigRow((globalThis.__dshTavernT?.("stageConfigAppearance.465bf061") ?? "减少动态"), h(GalConfigSwitch, { label: (globalThis.__dshTavernT?.("stageConfigAppearance.465bf061") ?? "减少动态"), checked: reading.reducedMotion === true, onChange: on => stageReading.set({ reducedMotion: on }) }), (globalThis.__dshTavernT?.("stageConfigAppearance.597dc847") ?? "演出装饰保持静态并关闭震动；系统的减少动态设置同样生效。")),
            galConfigRow((globalThis.__dshTavernT?.("stageConfigAppearance.b1f62ccf") ?? "光敏保护"), h(GalConfigSwitch, { label: (globalThis.__dshTavernT?.("stageConfigAppearance.b1f62ccf") ?? "光敏保护"), checked: reading.photosensitive === true, onChange: on => stageReading.set({ photosensitive: on }) }), (globalThis.__dshTavernT?.("stageConfigAppearance.15ea5cec") ?? "默认开启：闪光保留颜色但减弱强度，红闪改为暗红。整个舞台每秒最多三次闪光。"))));
}

return {Appearance:GalConfigScreenTab,Select:GalConfigSkinSelect,saveSkin:galConfigSaveSkin,preview:galSkinPreview,key:galSkinKey,dispose(){
    if(disposed)return;disposed=true;galConfigSaves.clear();
    const errors=[];for(const cleanup of [...cleanups]){try{cleanup();}catch(error){errors.push(error);}}
    if(errors.length)throw new AggregateError(errors,'Stage appearance cleanup failed');
}};
}
if(typeof module!=='undefined'&&typeof window==='undefined')module.exports={createStageConfigAppearance};
