// 语音后端 › 语音识别: the recognition services this machine offers (speech-recognition-host.js), drawn on the
// dsh-tavern-tts page with that page's own parts (ttsPanelSections), right under 语音合成. A service is an API by its
// address — a cloud one or a model on this machine (本地模型 page) alike; its models are the ones it reports itself.
// Users (the phone's 通话) pick from this list; nothing here knows who uses it. Saved rows save each field as it is left.
const RECOGNITION_LANGUAGES = [['zh', (globalThis.__dshTavernT?.("common.7be2d2d2") ?? "中文")], ['ja', (globalThis.__dshTavernT?.("common.cb145f80") ?? "日语")], ['en', (globalThis.__dshTavernT?.("common.e2c72f15") ?? "英语")]];
const RECOGNITION_ERRORS = {ASR_SETTINGS_CONFLICT: (globalThis.__dshTavernT?.("speechRecognitionUi.05f51828") ?? "识别设置已在别处修改，已重新读取"), ASR_SERVICE_ID_TAKEN: (globalThis.__dshTavernT?.("speechRecognitionUi.dbd8c20f") ?? "这个名称已被占用"), ASR_URL_INVALID: (globalThis.__dshTavernT?.("speechRecognitionUi.63bdd139") ?? "接口地址无效"), ASR_MODEL_INVALID: (globalThis.__dshTavernT?.("speechRecognitionUi.08c9a5d7") ?? "模型名无效"),
    ASR_LABEL_INVALID: (globalThis.__dshTavernT?.("speechRecognitionUi.5e22d7a4") ?? "请填写 1–30 字的名称"), ASR_KEY_INVALID: (globalThis.__dshTavernT?.("common.f3a6b8a2") ?? "API Key 无效"), ASR_CREDENTIALS_UNAVAILABLE: (globalThis.__dshTavernT?.("speechRecognitionUi.935e7269") ?? "凭据库不可写")};
const recognitionFail = error => RECOGNITION_ERRORS[error?.code] || error?.message || (globalThis.__dshTavernT?.("speechRecognitionUi.8fdc4112") ?? "请求失败");
const recognitionSlug = label => (String(label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'asr');
function RecognitionSection({Section, Field, Line, Confirm, Button, Menu, AddRow, StateWord, Status}) {
    const h = React.createElement;
    const [data, setData] = React.useState(null), [states, setStates] = React.useState({}), [error, setError] = React.useState(''), [message, setMessage] = React.useState('');
    const [open, setOpen] = React.useState(''), [draft, setDraft] = React.useState(null), [models, setModels] = React.useState({}), [confirm, setConfirm] = React.useState(''), [busy, setBusy] = React.useState(false);
    const readStates = () => rpc('listSpeechRecognitionServices', {}).then(({services}) => setStates(Object.fromEntries(services.map(row => [row.id, row.available]))), () => {});
    const read = () => rpc('getSpeechRecognitionConfig', {}).then(value => { setData(value); setError(''); void readStates(); }, e => setError(recognitionFail(e)));
    React.useEffect(() => { void read(); }, []);
    // A service's models as it reports them (GET {base}/info), read when its row opens.
    const describe = (service, key) => rpc('describeSpeechRecognitionService', {service, ...(key ? {key} : {})}).then(info => { setModels(all => ({...all, [service.id]: info})); return info; });
    const run = work => async () => { setBusy(true); setMessage(''); try { await work(); } catch (e) { setMessage(recognitionFail(e)); if (e?.code === 'ASR_SETTINGS_CONFLICT') void read(); } finally { setBusy(false); } };
    const save = (service, key) => run(async () => { setData(await rpc('saveSpeechRecognitionService', {service, ...(key !== undefined ? {key} : {}), expectedRevision: data.revision})); void readStates(); })();
    if (!data) return h(Section, {title: (globalThis.__dshTavernT?.("speechRecognitionUi.df3dd6ab") ?? "语音识别")}, h('p', {className: 'dtts-muted dtts-loading', role: error ? 'alert' : undefined}, error ? '⚠ ' + error : h('span', {className: 'dtts-spinner', 'aria-label': (globalThis.__dshTavernT?.("common.95b55abf") ?? "正在载入")})));
    const kinds = Object.fromEntries(data.kinds.map(row => [row.kind, row]));
    const stateOf = row => states[row.id] === undefined ? ['busy', (globalThis.__dshTavernT?.("common.481ee2d4") ?? "正在检查…")] : states[row.id] ? ['ready', (globalThis.__dshTavernT?.("speechRecognitionUi.e91365cf") ?? "可用")] : kinds[row.kind]?.keyRequired && !row.key?.configured ? ['warn', (globalThis.__dshTavernT?.("common.1eb7b66c") ?? "缺少 API Key")] : ['warn', (globalThis.__dshTavernT?.("common.80d8dea3") ?? "连不上")];
    const strip = ({key, ...row}) => row;
    // The fields of one service; `change(patch)` is a saved row's save or a draft's edit.
    function fields(row, change, keyed) {
        const info = models[row.id], listed = info?.available ? info.models.map(model => model.id) : [];
        const modelOptions = [...new Set([...listed, row.model].filter(Boolean))].map(id => ({value: id, label: id}));
        const finals = [{value: '', label: (globalThis.__dshTavernT?.("speechRecognitionUi.78ac1ae0") ?? "不用")}, ...data.services.filter(other => other.id !== row.id).map(other => ({value: other.id, label: other.label}))];
        return [
            h(Field, {key: 'label', label: (globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称")}, h(InlineField, {setting: true, label: (globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称"), hideLabel: true, value: row.label, maxLength: 30, onCommit: label => label.trim() && change({label: label.trim()})})),
            !kinds[row.kind].url && h(Field, {key: 'url', label: (globalThis.__dshTavernT?.("speechRecognitionUi.29f5babe") ?? "接口地址")}, h(InlineField, {setting: true, label: (globalThis.__dshTavernT?.("speechRecognitionUi.29f5babe") ?? "接口地址"), hideLabel: true, value: row.url || '', placeholder: 'http://127.0.0.1:9887/v1', trim: true, onCommit: url => change({url})})),
            h(Field, {key: 'key', label: 'API Key', help: (globalThis.__dshTavernT?.("speechRecognitionUi.d65fd849") ?? "API Key 交给 DSH 凭据存储，不写进设置；保存后不再显示。")}, h(InlineField, {setting: true, label: 'API Key', hideLabel: true, secret: true, value: keyed ?? '',
                placeholder: row.key?.configured ? (globalThis.__dshTavernT?.("speechRecognitionUi.8a239abd") ?? "•••••••••• 已保存") : kinds[row.kind].keyRequired ? '' : (globalThis.__dshTavernT?.("speechRecognitionUi.924b8c1d") ?? "选填"), onCommit: key => change({}, key || null)})),
            h(Field, {key: 'model', label: (globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型")}, modelOptions.length > 1 || listed.length ? h(InlineField, {setting: true, kind: 'menu', label: (globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型"), hideLabel: true, value: row.model, options: modelOptions, onCommit: model => change({model})})
                : h(InlineField, {setting: true, label: (globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型"), hideLabel: true, value: row.model || '', trim: true, onCommit: model => change({model})})),
            h(Field, {key: 'final', label: (globalThis.__dshTavernT?.("speechRecognitionUi.5a126566") ?? "定稿用"), help: (globalThis.__dshTavernT?.("speechRecognitionUi.b7059c50") ?? "你说完一句时，用这个服务再认一遍这一句（更准的模型）；说话时的实时字幕仍用本服务。")},
                h(InlineField, {setting: true, kind: 'menu', label: (globalThis.__dshTavernT?.("speechRecognitionUi.5a126566") ?? "定稿用"), hideLabel: true, value: row.final || '', options: finals, onCommit: final => change({final: final || undefined})})),
            h(Field, {key: 'language', label: (globalThis.__dshTavernT?.("speechRecognitionUi.8385b75b") ?? "识别语言")}, h(InlineField, {setting: true, kind: 'menu', label: (globalThis.__dshTavernT?.("speechRecognitionUi.8385b75b") ?? "识别语言"), hideLabel: true, value: row.language, options: RECOGNITION_LANGUAGES.map(([value, label]) => ({value, label})), onCommit: language => change({language})})),
        ];
    }
    const toggle = row => { setConfirm(''); if (open === row.id) { setOpen(''); return; } setOpen(row.id); setDraft(null); void describe(strip(row)).catch(() => {}); };
    // 名称 follows the chosen 协议类型 until the owner types one of their own; a typed address and key stay.
    const startAdd = kind => { setOpen(''); const base = kinds[kind]; setDraft(d => ({kind, label: d?.label && d.label !== d.autoLabel ? d.label : base.label, autoLabel: base.label, url: d?.url || '', model: base.model, language: d?.language || 'zh', key: d?.key || ''})); };
    const freeId = base => { let id = base, n = 2; while (data.services.some(row => row.id === id) || data.external.some(row => row.id === id)) id = base + '-' + n++; return id; };
    const draftRow = draft && {id: freeId(recognitionSlug(draft.label || draft.kind)), label: draft.label, kind: draft.kind, ...(kinds[draft.kind].url ? {} : {url: draft.url}), model: draft.model, language: draft.language, ...(draft.final ? {final: draft.final} : {})};
    const editDraft = (patch, key) => {
        const next = {...draft, ...patch, ...(key !== undefined ? {key: key || ''} : {})};
        setDraft(next);
        // A typed address (or key) asks the server for its models, so 模型 becomes its list.
        if ((patch.url || key !== undefined) && next.url) void describe({id: draftRow.id, label: next.label || 'x', kind: next.kind, url: next.url, model: next.model || 'x', language: next.language}, next.key || undefined)
            .then(info => { if (info.available && !next.model && info.models[0]) setDraft(d => d && {...d, model: info.models[0].id}); }, () => {});
    };
    const add = run(async () => {
        if (!draftRow.label.trim()) throw new Error((globalThis.__dshTavernT?.("common.1502ce6c") ?? "请填写名称"));
        setData(await rpc('saveSpeechRecognitionService', {service: draftRow, ...(draft.key ? {key: draft.key} : {}), expectedRevision: data.revision}));
        setDraft(null); setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("speechRecognitionUi.7b358287", { p0: draftRow.label }) : ('已添加「' + draftRow.label + '」'))); void readStates();
    });
    const remove = row => run(async () => { setData(await rpc('deleteSpeechRecognitionService', {id: row.id, expectedRevision: data.revision})); setConfirm(''); setOpen(''); setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("speechRecognitionUi.e6cdeb59", { p0: row.label }) : ('已删除「' + row.label + '」'))); });
    const count = data.services.length + data.external.length;
    return h(Section, {title: (globalThis.__dshTavernT?.("speechRecognitionUi.df3dd6ab") ?? "语音识别"), meta: count, help: (globalThis.__dshTavernT?.("speechRecognitionUi.d72873d7") ?? "把说话听成文字的服务，这台电脑设一次。手机通话用排在最前的那个。")},
        h('ul', {className: 'dtts-list'},
            data.services.map(row => h('li', {key: row.id, 'data-open': open === row.id || undefined},
                h(Line, {title: row.label, open: open === row.id, onOpen: () => toggle(row), warn: StateWord(stateOf(row))},
                    h(Menu, {label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("speechRecognitionUi.c293fa23", { p0: row.label }) : (row.label + ' 更多操作')), items: [{label: (globalThis.__dshTavernT?.("common.fd45f58a") ?? "删除…"), danger: true, disabled: busy, onSelect: () => setConfirm(row.id)}]})),
                confirm === row.id && h(Confirm, {text: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8e62576c", { p0: row.label }) : ('删除「' + row.label + '」？')), onYes: remove(row), onNo: () => setConfirm('')}),
                open === row.id && h('div', {className: 'dtts-form', role: 'group', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("speechRecognitionUi.21883020", { p0: row.label }) : ('编辑 ' + row.label))},
                    fields(row, (patch, key) => save({...strip(row), ...patch}, key))))),
            data.external.map(row => h('li', {key: row.id}, h(Line, {title: row.label, warn: StateWord(states[row.id] === false ? ['warn', (globalThis.__dshTavernT?.("common.80d8dea3") ?? "连不上")] : ['ready', (globalThis.__dshTavernT?.("speechRecognitionUi.e91365cf") ?? "可用")])})))),
        draft ? h('div', {className: 'dtts-adding'},
            // 协议类型 is the form's first row, the same dropdown as 语音合成's.
            h('div', {className: 'dtts-form', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("speechRecognitionUi.da7e9531") ?? "添加识别服务")},
                h(Field, {key: 'kind', label: (globalThis.__dshTavernT?.("speechRecognitionUi.993df7d0") ?? "协议类型")}, h(InlineField, {setting: true, kind: 'menu', label: (globalThis.__dshTavernT?.("speechRecognitionUi.993df7d0") ?? "协议类型"), hideLabel: true, value: draft.kind, options: data.kinds.map(row => ({value: row.kind, label: row.label})), onCommit: startAdd})),
                fields({...draftRow, key: {configured: false}}, editDraft, draft.key),
                h('div', {className: 'dtts-actions'}, h('span', {className: 'dtts-actions-start'}), h(Button, {onClick: () => setDraft(null)}, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")), h(Button, {primary: true, disabled: busy, onClick: add}, (globalThis.__dshTavernT?.("common.94191ce2") ?? "添加")))))
            : h(AddRow, {label: (globalThis.__dshTavernT?.("speechRecognitionUi.da7e9531") ?? "添加识别服务"), disabled: busy, onClick: () => startAdd('openai-compatible')}),
        h(Status, {label: (globalThis.__dshTavernT?.("speechRecognitionUi.4156cc14") ?? "识别服务状态")}, message));
}
