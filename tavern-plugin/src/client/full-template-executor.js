// UI only: commands and template evaluation stay in the service.
function createServerTemplatePanel({ window: hostWindow, rpc: invoke, isActive = () => true, globalSettings = false }) {
  let sessionId = '', panel = null, cleanup = null;
  const fields = [
    ['enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.435838f9") ?? "启用提示词模板"), true],
    ['generate_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.657efb2b") ?? "生成时执行模板"), true],
    ['generate_loader_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.2c54caae") ?? "生成时加载 GENERATE 世界书条目"), true],
    ['inject_loader_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.2f91f4e2") ?? "启用 @INJECT 注入"), false],
    ['render_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.535d2468") ?? "显示时执行模板"), true],
    ['render_loader_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.1037ff5f") ?? "显示时加载 RENDER 世界书条目"), true],
    ['preload_worldinfo_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.27563c73") ?? "预加载世界书"), true],
    ['preload_only', (globalThis.__dshTavernT?.("fullTemplateExecutor.16005b18") ?? "仅预加载 PRELOAD 条目"), true],
    ['code_blocks_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.dc360b97") ?? "处理消息中的代码块"), false],
    ['raw_message_evaluation_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.20ee7fc4") ?? "将模板结果写入原始消息"), true],
    ['filter_message_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.c161d1f6") ?? "生成时过滤消息中的模板代码"), true],
    ['depth_limit', (globalThis.__dshTavernT?.("fullTemplateExecutor.224defc9") ?? "消息处理深度（-1 表示不限）"), -1],
    ['autosave_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.272817cb") ?? "自动保存变量更新"), false],
    ['with_context_disabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.cb4994e6") ?? "禁用 with 上下文"), false],
    ['invert_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.439626b1") ?? "旧设定兼容模式"), true],
    ['sandbox', (globalThis.__dshTavernT?.("fullTemplateExecutor.83f550b2") ?? "模板兼容沙箱"), false],
    ['compile_workers', (globalThis.__dshTavernT?.("fullTemplateExecutor.05d98479") ?? "异步编译"), false],
    ['cache_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.f73bd744") ?? "编译缓存"), 0, [[0, (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭")], [1, (globalThis.__dshTavernT?.("common.256783b7") ?? "开启")], [2, (globalThis.__dshTavernT?.("fullTemplateExecutor.7a493dfc") ?? "仅世界书")]]],
    ['cache_size', (globalThis.__dshTavernT?.("fullTemplateExecutor.9921d018") ?? "缓存数量（0 表示不限）"), 64],
    ['cache_hasher', (globalThis.__dshTavernT?.("fullTemplateExecutor.186ce4a4") ?? "缓存哈希函数"), 'h32ToString', [['h32ToString','h32ToString'], ['h64ToString','h64ToString']]],
    ['debug_enabled', (globalThis.__dshTavernT?.("fullTemplateExecutor.4e3305a5") ?? "调试日志"), false]
  ];
  function close() { const done = cleanup; cleanup = null; panel?.close(); panel?.remove(); panel = null; done?.(); }
  async function open(event) {
    if ((!globalSettings && (!sessionId || !isActive() || (event?.detail?.sessionId && event.detail.sessionId !== sessionId))) || event?.detail?.handled) return;
    if (event?.detail) event.detail.handled = true;
    close();
    const document = hostWindow.document, owner = sessionId, previous = document.activeElement;
    const dialog = document.createElement('dialog'); panel = dialog;
    const alive = () => panel === dialog && (globalSettings || (sessionId === owner && isActive()));
    cleanup = () => { event?.detail?.onClose?.(); if (previous?.isConnected) previous.focus(); };
    if (event?.detail) event.detail.close = () => { if (panel === dialog) close(); };
    function el(tag, text, className) { const node = document.createElement(tag); if (text) node.textContent = text; if (className) node.className = className; return node; }
    function button(text, action) { const node = el('button', text, 'dsh-tavern-btn'); node.type = 'button'; node.onclick = action; return node; }
    function section(title, help) { const node = el('section', '', 'dsh-template-section'); node.append(el('h3', title), el('p', help, 'dsh-template-help')); body.append(node); return node; }
    function status(parent) { const node = el('p', '', 'dsh-template-feedback'); node.setAttribute('role', 'status'); parent.append(node); return node; }
    function report(node, error) { if (alive()) node.textContent = String(error.message || error); }
    dialog.className = 'dsh-ejs-editor dsh-template-panel'; dialog.setAttribute('aria-label', globalSettings ? (globalThis.__dshTavernT?.("common.a2a18151") ?? "提示词模板设置") : (globalThis.__dshTavernT?.("common.3f153324") ?? "本局模板命令"));
    const header = el('div', '', 'dsh-ejs-editor-head'), heading = el('div');
    heading.append(el('h2', globalSettings ? (globalThis.__dshTavernT?.("common.a2a18151") ?? "提示词模板设置") : (globalThis.__dshTavernT?.("common.3f153324") ?? "本局模板命令")), el('p', globalSettings ? (globalThis.__dshTavernT?.("fullTemplateExecutor.27d54de3") ?? "模板运行、兼容性与性能设置，对所有游戏生效。") : (globalThis.__dshTavernT?.("fullTemplateExecutor.fbf92493") ?? "命令只在打开面板时的游戏中执行。")));
    header.append(heading, button((globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), close));
    const body = el('div', '', 'dsh-template-panel-body'); dialog.append(header, body); document.body.append(dialog);
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); }); dialog.showModal();
    if (!globalSettings) {
    const commandSection = section((globalThis.__dshTavernT?.("fullTemplateExecutor.e99ba823") ?? "模板命令"), (globalThis.__dshTavernT?.("fullTemplateExecutor.15e23173") ?? "在当前游戏中执行，例如 /ejs <%= 1 + 1 %>。命令可修改变量或游戏数据。"));
    const command = el('textarea'); command.setAttribute('aria-label', (globalThis.__dshTavernT?.("fullTemplateExecutor.e99ba823") ?? "模板命令")); command.placeholder = '/ejs <%= 1 + 1 %>';
    const commandStatus = status(commandSection);
    const run = button((globalThis.__dshTavernT?.("fullTemplateExecutor.981491b0") ?? "执行模板命令"), async () => {
      if (!alive() || run.disabled || !command.value.trim()) return;
      run.disabled = true; commandStatus.textContent = (globalThis.__dshTavernT?.("fullTemplateExecutor.ff13850f") ?? "正在执行…");
      try { const result = await invoke('executeFullTemplateCommand', { text: command.value }, owner); if (alive()) commandStatus.textContent = String(result.pipe ?? (globalThis.__dshTavernT?.("fullTemplateExecutor.ab1f366c") ?? "已执行")); }
      catch (error) { report(commandStatus, error); }
      finally { if (alive()) run.disabled = false; }
    });
    commandSection.insertBefore(command, commandStatus); commandSection.insertBefore(run, commandStatus);
      return;
    }
    const settingsSection = section((globalThis.__dshTavernT?.("fullTemplateExecutor.b5a0e79a") ?? "模板运行设置"), (globalThis.__dshTavernT?.("fullTemplateExecutor.f33d5175") ?? "关闭模板可能影响依赖 EJS 的人物卡或状态栏。修改后点击保存设置。"));
    const settingsStatus = status(settingsSection); settingsStatus.textContent = (globalThis.__dshTavernT?.("fullTemplateExecutor.6303ccb4") ?? "正在读取设置…");
    try {
          const state = await invoke('getGlobalPromptTemplateSettings', {}); if (!alive()) return;
          let settings = state.settings;
          const form = el('form', '', 'dsh-template-settings-form'), inputs = [];
          const basic = el('div', '', 'dsh-template-settings-grid'), advanced = el('details'); advanced.append(el('summary', (globalThis.__dshTavernT?.("fullTemplateExecutor.1f6d3d5b") ?? "高级兼容与性能选项")));
          const advancedGrid = el('div', '', 'dsh-template-settings-grid'); advanced.append(advancedGrid); form.append(basic, advanced);
          fields.forEach(([key, label, fallback, choices], index) => {
            const value = settings?.[key] ?? fallback, row = el('label', '', 'dsh-template-setting');
            const input = el(choices ? 'select' : 'input'); input.setAttribute('aria-label', label);
            if (choices) {
              const values = choices.some(([v]) => String(v) === String(value)) ? choices : [...choices, [value, String(value)]];
              values.forEach(([v, text]) => { const option = el('option', text); option.value = String(v); input.append(option); }); input.value = String(value);
            } else {
              input.type = typeof fallback === 'boolean' ? 'checkbox' : 'number';
              if (input.type === 'checkbox') input.checked = Boolean(value);
              else { input.value = String(value); input.step = '1'; input.min = key === 'depth_limit' ? '-1' : '0'; }
            }
            row.append(el('span', label), input); (index < 8 ? basic : advancedGrid).append(row); inputs.push({ key, input, fallback });
          });
          const save = button((globalThis.__dshTavernT?.("fullTemplateExecutor.bb79ec7c") ?? "保存设置")); save.type = 'submit'; form.append(save);
          form.onsubmit = async e => {
            e.preventDefault(); if (!alive() || save.disabled) return;
            save.disabled = true; settingsStatus.textContent = (globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…");
            try {
              const next = { ...settings };
              for (const { key, input, fallback } of inputs) next[key] = typeof fallback === 'boolean' ? input.checked : typeof fallback === 'number' ? Number(input.value) : input.value;
              const result = await invoke('saveGlobalPromptTemplateSettings', { settings: next, expectedSettings: settings });
              if (!alive()) return; if (!result.updated) throw new Error((globalThis.__dshTavernT?.("fullTemplateExecutor.c2d8a041") ?? "设置未保存，请重新打开面板后重试"));
              settings = result.settings; settingsStatus.textContent = (globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存");
            } catch (error) { report(settingsStatus, error); }
            finally { if (alive()) save.disabled = false; }
          };
          settingsSection.insertBefore(form, settingsStatus); settingsStatus.textContent = '';
    } catch (error) { report(settingsStatus, error); }
  }
  if (!globalSettings) hostWindow.addEventListener('dsh-template-settings', open);
  return { open, close, sync(id, view) { const next = view?.chatId && isPlayMode(view.mode || 'story') ? id : ''; if (next !== sessionId) close(); sessionId = next; },
    dispose() { sessionId = ''; close(); hostWindow.removeEventListener('dsh-template-settings', open); } };
}

async function initializeFullOpeningTemplate(response) {
  if (!response.preparationId) return response;
  const prepared = await rpc('initializeOpeningTemplate', { id: response.preparationId, compact: response.previewTransport === 'deferred-v1' }, 'opening:' + response.preparationId);
  for (const opening of response.openings || []) if (opening.openingPreview) {
    opening.openingPreview.runtime = prepared.runtime;
    if (response.previewTransport === 'deferred-v1') opening.openingPreview.worldbook = prepared.runtime?.context?.worldbook ?? prepared.worldbook ?? null;
  }
  return response;
}
