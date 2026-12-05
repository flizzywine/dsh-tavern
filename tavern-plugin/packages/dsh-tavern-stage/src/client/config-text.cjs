function createStageConfigText({React:react, fields, reading:sharedReading, limits:STAGE_READING_LIMITS, defaults:STAGE_READING_DEFAULTS, scale:STAGE_TEXT_SCALE, scaleOf:stageTextScaleOf, themes:STAGE_THEMES, fonts:tavernFonts, FontPicker, Typewriter:GalTypewriter, clock:forkForeground, autoDelay:galAutoDelay}) {
let disposed=false;
const cleanups=new Set();
const stageReading={...sharedReading,set:patch=>{if(!disposed)sharedReading.set(patch);}};
const {group:galConfigGroup,row:galConfigRow,slider:galConfigSlider,Switch:GalConfigSwitch}=fields;
const React={...react,createElement(type,props,...children){
    const guarded=props&&Object.fromEntries(Object.entries(props).map(([name,value])=>[name,/^on[A-Z]/.test(name)&&typeof value==='function'?(...args)=>{if(!disposed)return value(...args);}:value]));
    return react.createElement(type,guarded,...children);
}};
function useEffect(setup,deps){react.useEffect(()=>{
    if(disposed)return;
    const cleanup=setup();if(typeof cleanup!=='function')return;
    let active=true;const release=()=>{if(!active)return;active=false;cleanups.delete(release);cleanup();};cleanups.add(release);return release;
},deps);}
const GAL_CONFIG_SAMPLE = (globalThis.__dshTavernT?.("stageConfigText.20e2a070") ?? "夕阳把走廊染成了橘色。她停下脚步，回头看了你一眼。");
const GAL_CONFIG_FILM_SAMPLE = (globalThis.__dshTavernT?.("stageConfigText.1e971990") ?? "今天……可以一起回去吗？");
function stageTextScaleSet(skin, percent) { if(!disposed)stageReading.set({ textScale: { ...stageReading.get().textScale, [skin]: percent } }); }
function GalConfigTextScale(props) {
    const h = React.createElement, skin = props.skin, [min, max, step] = STAGE_TEXT_SCALE;
    const percent = stageTextScaleOf(props.reading, skin.id), label = skin.label || (STAGE_THEMES.find(([value]) => value === skin.id) || [skin.id, skin.id])[1];
    return galConfigRow((globalThis.__dshTavernT?.("imageImageDisplay.4be9ea01") ?? "文字大小"), galConfigSlider([(globalThis.__dshTavernT?.("stageConfigText.922517cc") ?? "小"), (globalThis.__dshTavernT?.("stageConfigText.0889c349") ?? "大")], { min, max, step, value: percent, reset: 100, label: (globalThis.__dshTavernT?.("imageImageDisplay.4be9ea01") ?? "文字大小"),
            valueText: percent + "%", output: percent + "%", onChange: value => stageTextScaleSet(skin.id, value) },
            percent === 100 ? null : { label: (globalThis.__dshTavernT?.("stageConfigText.13480d5d") ?? "恢复为 100%"), onClick: () => stageTextScaleSet(skin.id, 100) }),
        h(React.Fragment, null, h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageConfigText.489a5d96", { p0: label }) : ("只调整当前皮肤「" + label + "」的文本框文字和选项，每个皮肤各自记住；100% 是皮肤原本的字号。"))),
            h("span", null, (globalThis.__dshTavernT?.("stageConfigText.c3dad4fa") ?? "字越小，一页放得下越多。"))));
}

function GalConfigText(props) {
    const h = React.createElement;
    const stage = props.data && props.data.config && props.data.config.stage || {};
    const reading = React.useSyncExternalStore(stageReading.subscribe,stageReading.get);
    const theme = stage.theme || "classic";
    const [speedMin, speedMax, speedStep] = STAGE_READING_LIMITS.textSpeed, [waitMin, waitMax, waitStep] = STAGE_READING_LIMITS.autoWait;
    // Speed reads left = slow, right = fast (instant at the far right); stored as milliseconds per character.
    const speedValue = speedMax - reading.textSpeed;
    const fonts = typeof tavernFonts !== "undefined" && typeof FontPicker === "function";
    const preview = h(GalConfigPreview, { reading, film: fonts });
    return h(React.Fragment, null,
        galConfigGroup((globalThis.__dshTavernT?.("common.aac0ef6c") ?? "阅读"), null,
            galConfigRow((globalThis.__dshTavernT?.("stageConfigText.0511f605") ?? "文字速度"), galConfigSlider([(globalThis.__dshTavernT?.("stageConfigText.9aadfb45") ?? "慢"), (globalThis.__dshTavernT?.("stageConfigText.e6e99d0e") ?? "快")], { min: 0, max: speedMax - speedMin, step: speedStep, value: speedValue, label: (globalThis.__dshTavernT?.("stageConfigText.0511f605") ?? "文字速度"),
                    valueText: reading.textSpeed === 0 ? (globalThis.__dshTavernT?.("stageConfigText.cfabf4d1") ?? "瞬间显示") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageConfigText.226ec13d", { p0: reading.textSpeed }) : (reading.textSpeed + " 毫秒每字")), output: reading.textSpeed === 0 ? (globalThis.__dshTavernT?.("stageConfigText.fdf285b7") ?? "瞬间") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageConfigText.74ecdb30", { p0: reading.textSpeed }) : (reading.textSpeed + " ms/字")), onChange: value => stageReading.set({ textSpeed: speedMax - value }) }),
                (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageConfigText.1ef65448", { p0: STAGE_READING_DEFAULTS.textSpeed }) : ("打字机效果每个字的间隔；拉到最右边整句直接出现。默认 " + STAGE_READING_DEFAULTS.textSpeed + " 毫秒。"))),
            galConfigRow((globalThis.__dshTavernT?.("stageConfigText.3c063b6f") ?? "自动阅读速度"), galConfigSlider([(globalThis.__dshTavernT?.("stageConfigText.9aadfb45") ?? "慢"), (globalThis.__dshTavernT?.("stageConfigText.e6e99d0e") ?? "快")], { min: 0.5, max: 3, step: 0.1, value: reading.autoSpeed, label: (globalThis.__dshTavernT?.("stageConfigText.3c063b6f") ?? "自动阅读速度"),
                    valueText: (globalThis.__dshTavernT ? globalThis.__dshTavernT("audiobookPanel.5b3a0b22", { p0: reading.autoSpeed.toFixed(1) }) : (reading.autoSpeed.toFixed(1) + " 倍")), output: reading.autoSpeed.toFixed(1) + "×", onChange: value => stageReading.set({ autoSpeed: value }) }),
                (globalThis.__dshTavernT?.("stageConfigText.8b89a3e9") ?? "按倍率缩放无配音页的阅读时间（含最短停留）和配音结束后的等待；不会截断正在播放的配音。默认 1.3 倍，比原来的节奏稍快。立即生效。")),
            galConfigRow((globalThis.__dshTavernT?.("stageConfigText.633cee40") ?? "自动模式等待"), galConfigSlider([(globalThis.__dshTavernT?.("stageConfigText.5f413d72") ?? "短"), (globalThis.__dshTavernT?.("stageConfigText.d98a0a68") ?? "长")], { min: waitMin, max: waitMax, step: waitStep, value: reading.autoWait, label: (globalThis.__dshTavernT?.("stageConfigText.633cee40") ?? "自动模式等待"),
                    valueText: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.186d77ca", { p0: (reading.autoWait / 1000).toFixed(1) }) : ((reading.autoWait / 1000).toFixed(1) + " 秒")), output: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.186d77ca", { p0: (reading.autoWait / 1000).toFixed(1) }) : ((reading.autoWait / 1000).toFixed(1) + " 秒")), onChange: value => stageReading.set({ autoWait: value }) }),
                h(React.Fragment, null, h("span", null, (globalThis.__dshTavernT?.("stageConfigText.2126e257") ?? "配音结束后的基础停顿，再除以自动阅读速度；不会截断配音。")), h("span", null, (globalThis.__dshTavernT?.("stageConfigText.34dc5b07") ?? "无配音页按字数阅读，再加入相对 0.7 秒的等待增减，最后按速度缩放。等待控制停顿，速度控制整体阅读节奏。")))),
            galConfigRow((globalThis.__dshTavernT?.("stageConfigText.d803ebe8") ?? "跳过标题页"), h(GalConfigSwitch, { label: (globalThis.__dshTavernT?.("stageConfigText.d803ebe8") ?? "跳过标题页"), checked: reading.skipTitlePage === true, onChange: on => stageReading.set({ skipTitlePage: on }) }), (globalThis.__dshTavernT?.("stageConfigText.2df60f6a") ?? "进入舞台时不显示卡的标题页，直接继续；新聊天的开场页照常出现。")),
            fonts ? null : preview),
        fonts ? galConfigGroup((globalThis.__dshTavernT?.("stageConfigText.b50d4d83") ?? "字体"), null,
            // no context, so 「跟随皮肤」 follows the active stage's skin declaration
            // (fonts.js) and updates when the skin switches. 千禧晴空 (aero) declares no stage font: system 微软雅黑.
            galConfigRow((globalThis.__dshTavernT?.("stageConfigText.f0a3da84") ?? "舞台字体"), h(FontPicker, { role: "stage", label: (globalThis.__dshTavernT?.("stageConfigText.f0a3da84") ?? "舞台字体"), follow: (globalThis.__dshTavernT?.("stageConfigText.5f55987d") ?? "跟随皮肤"), builtin: theme === "aero" ? (globalThis.__dshTavernT?.("stageConfigText.c3f3515f") ?? "微软雅黑") : undefined, theme, variant: "stage" }),
                h(React.Fragment, null, h("span", null, (globalThis.__dshTavernT?.("stageConfigText.1c1ae067") ?? "文本框、姓名牌、候选项和这个设置画面用的字体，选中立刻生效。")),
                    h("span", null, (globalThis.__dshTavernT?.("stageConfigText.b8c47aa9") ?? "跟随皮肤：用当前舞台皮肤指定的字体；皮肤没有指定就用内置字体（千禧晴空是系统的微软雅黑）。")))),
            props.textSkin ? h(GalConfigTextScale, { skin: props.textSkin, reading }) : null,
            galConfigRow((globalThis.__dshTavernT?.("stageConfigText.5965384f") ?? "字幕字体"), h(FontPicker, { role: "film", label: (globalThis.__dshTavernT?.("stageConfigText.5965384f") ?? "字幕字体"), follow: (globalThis.__dshTavernT?.("stageConfigText.5f55987d") ?? "跟随皮肤"), theme, variant: "stage" }),
                h(React.Fragment, null, h("span", null, (globalThis.__dshTavernT?.("stageConfigText.cca8f482") ?? "电影模式下字幕用的字体。")), h("span", null, (globalThis.__dshTavernT?.("stageConfigText.f295d698") ?? "跟随皮肤：用皮肤指定的字幕字体，没有就用皮肤的舞台字体。")))),
            preview) : null);
}
function GalConfigPreview(props) {
    const h = React.createElement;
    const reading = props.reading;
    const [round, setRound] = React.useState(0);
    const [done, setDone] = React.useState(false);
    useEffect(function () { setDone(false); setRound(n => n + 1); }, [reading.textSpeed, reading.autoWait, reading.autoSpeed]);
    useEffect(function () {
        if (disposed || !done) return undefined;
        let active=true;
        const timer = forkForeground.setTimeout(() => { if(!active||disposed)return;setDone(false); setRound(n => n + 1); }, Math.min(6000, galAutoDelay(reading, false, GAL_CONFIG_SAMPLE)));
        return () => {active=false;forkForeground.clearTimeout(timer);};
    }, [done]);
    return h("div", { className: "fork-gal-config-preview", "aria-hidden": true },
        h("span", { className: "fork-gal-config-preview-name" }, (globalThis.__dshTavernT?.("skills.de61aa8e") ?? "预览")),
        h("div", { className: "fork-gal-config-preview-text" }, h(GalTypewriter, { key: round, text: GAL_CONFIG_SAMPLE, speed: reading.textSpeed, onDone: () => setDone(true) }), done ? h("i", { className: "fork-gal-config-preview-next" }) : null),
        // Film subtitles use their own font (--gal-film-font); a still line on a letterbox strip.
        props.film ? h("div", { className: "fork-gal-config-preview-film" }, h("span", { className: "fork-gal-config-preview-name" }, (globalThis.__dshTavernT?.("stageConfigText.aaa5f2e9") ?? "字幕")), h("p", null, GAL_CONFIG_FILM_SAMPLE)) : null);
}

return {Text:GalConfigText,Preview:GalConfigPreview,setScale:stageTextScaleSet,dispose(){
    if(disposed)return;disposed=true;
    const errors=[];for(const cleanup of [...cleanups]){try{cleanup();}catch(error){errors.push(error);}}
    if(errors.length)throw new AggregateError(errors,'Stage text settings cleanup failed');
}};
}
if(typeof module!=='undefined'&&typeof window==='undefined')module.exports={createStageConfigText};
