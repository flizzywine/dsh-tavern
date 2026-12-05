    function PromptSubjectFields({ value, onChange, definitions = {}, editable = true, inputs = [] }) {
      const people = (definitions.characters || []).filter(item => item.enabled !== false)
      const person = people.find(item => item.id === value.characterId)
      const outfits = [...(person?.outfits || []), ...(definitions.outfits || [])].filter(item => item.enabled !== false)
      const options = (list, id) => h(React.Fragment, null,
        h('option', { value: '' }, (globalThis.__dshTavernT?.("common.4afad877") ?? "自动")),
        id && !list.some(item => item.id === id) && !inputs.some(input => '{{' + input.key + '}}' === id)
          ? h('option', { value: id }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptForms.a5d4e549", { p0: id }) : ('已不可用 · ' + id))) : null,
        list.map(item => h('option', { key: item.id, value: item.id }, item.name || item.id)),
        inputs.filter(input => input.key).map(input => h('option', { key: 'input-' + input.key, value: '{{' + input.key + '}}' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptForms.bd9715f3", { p0: input.label || input.key }) : ('模板输入 · ' + (input.label || input.key))))))
      return h('div', { style: PROMPT_FIELDS },
        h('div', { className: 'dti-inline-block-title' },
          promptField((globalThis.__dshTavernT?.("imagePromptForms.f0b09386") ?? "指定角色"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptForms.f0b09386") ?? "指定角色"), style: S.input, disabled: !editable, value: value.characterId || '',
            onChange: event => onChange({ characterId: event.target.value, outfitId: '' }) }, options(people, value.characterId))),
          promptField((globalThis.__dshTavernT?.("imagePromptForms.24adce87") ?? "指定服装"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptForms.24adce87") ?? "指定服装"), style: S.input, disabled: !editable, value: value.outfitId || '',
            onChange: event => onChange({ outfitId: event.target.value }) }, options(outfits, value.outfitId))),
          promptField((globalThis.__dshTavernT?.("imagePromptForms.6ac27e59") ?? "人物朝向"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptForms.6ac27e59") ?? "人物朝向"), style: S.input, disabled: !editable, value: value.angle || 'front',
            onChange: event => onChange({ angle: event.target.value }) },
            h('option', { value: 'front' }, (globalThis.__dshTavernT?.("common.70c21950") ?? "正面")), h('option', { value: 'back' }, (globalThis.__dshTavernT?.("imagePromptForms.5488d024") ?? "背影"))))),
        promptField((globalThis.__dshTavernT?.("imagePromptForms.f2db2e7d") ?? "本次状态"), h('textarea', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptForms.f2db2e7d") ?? "本次状态"), style: promptArea(54), value: value.state || '', maxLength: 1000,
          readOnly: !editable, placeholder: (globalThis.__dshTavernT?.("imagePromptForms.aac0dca2") ?? "例如：袖口卷起，衣服被雨淋湿"), onChange: event => onChange({ state: event.target.value }) })))
    }

    function PromptInputEditor({ inputs = [], onChange, editable }) {
      const patch = (index, change) => onChange(inputs.map((input, at) => at === index ? { ...input, ...change } : input))
      return h('details', { className: 'dti-setting-section' },
        settingSummary((globalThis.__dshTavernT?.("imagePromptForms.3afc8440") ?? "模板输入"), (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.bdf9c08e", { p0: inputs.length }) : (inputs.length + ' 项'))),
        h('div', { className: 'dti-setting-body' }, h('div', { className: 'dti-entry-library' },
          h('p', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("imagePromptForms.f82bd604") ?? "在模块内容中使用 {{标识}}，试写时填入本次的地点、动作等内容。")),
          inputs.map((input, index) => h('div', { key: index, className: 'dti-entry-editor' },
            h('div', { className: 'dti-inline-block-title' },
              promptField((globalThis.__dshTavernT?.("imagePromptForms.54b1cd8f") ?? "输入名称"), h('input', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptForms.54b1cd8f") ?? "输入名称"), style: S.input, value: input.label, readOnly: !editable, maxLength: 60,
                onChange: event => patch(index, { label: event.target.value }) })),
              promptField((globalThis.__dshTavernT?.("imagePromptForms.f7e58a7e") ?? "输入标识"), h('input', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptForms.f7e58a7e") ?? "输入标识"), style: S.input, value: input.key, readOnly: !editable, maxLength: 40,
                placeholder: 'location', onChange: event => patch(index, { key: event.target.value }) }))),
            promptField((globalThis.__dshTavernT?.("imagePromptForms.0ccff7fa") ?? "默认内容"), h('textarea', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptForms.0ccff7fa") ?? "默认内容"), style: promptArea(54), value: input.default || '', readOnly: !editable, maxLength: 2000,
              onChange: event => patch(index, { default: event.target.value }) })),
            h('div', { style: S.row },
              h('label', { style: S.row }, h('input', { type: 'checkbox', checked: input.required === true, disabled: !editable,
                onChange: event => patch(index, { required: event.target.checked }) }), (globalThis.__dshTavernT?.("imagePromptForms.32945d3e") ?? "必填")),
              editable ? h('button', { type: 'button', style: buttonStyle, onClick: () => onChange(inputs.filter((_, at) => at !== index)) }, (globalThis.__dshTavernT?.("imagePromptForms.16143a0e") ?? "删除输入")) : null))),
          editable ? h('button', { type: 'button', style: buttonStyle, disabled: inputs.length >= 12, onClick: () => {
            let suffix = inputs.length + 1
            while (inputs.some(input => input.key === 'input' + suffix)) suffix++
            onChange([...inputs, { key: 'input' + suffix, label: (globalThis.__dshTavernT?.("imagePromptForms.c2c92979") ?? "新输入"), default: '', required: false }])
          } }, (globalThis.__dshTavernT?.("imagePromptForms.2dfbdfd8") ?? "添加模板输入")) : null)))
    }

    function PromptAssemblyTrace({ result }) {
      const trace = result?.assembly
      const entries = result?.entryTrace
      if (!trace && !entries) return null
      const reasons = { disabled: (globalThis.__dshTavernT?.("common.6c7dcbb7") ?? "已停用"), group: (globalThis.__dshTavernT?.("imagePromptForms.aa8fb33f") ?? "分组不符"), 'no-trigger': (globalThis.__dshTavernT?.("imagePromptForms.5f426028") ?? "未设置触发词"), excluded: (globalThis.__dshTavernT?.("imagePromptForms.39779bad") ?? "排除词命中"), 'all-miss': (globalThis.__dshTavernT?.("imagePromptForms.6e15206f") ?? "缺少必须同时出现的词"),
        'keyword-miss': (globalThis.__dshTavernT?.("imagePromptForms.32aadf71") ?? "关键词未命中"), limit: (globalThis.__dshTavernT?.("imagePromptForms.61cc09c2") ?? "超过条数限制"), budget: (globalThis.__dshTavernT?.("imagePromptForms.6f9d0ad2") ?? "超过文本预算"), always: (globalThis.__dshTavernT?.("common.4183baea") ?? "始终候选"), matched: (globalThis.__dshTavernT?.("imagePromptForms.56759185") ?? "关键词命中") }
      const skipped = (entries?.decisions || []).filter(item => !['always', 'matched'].includes(item.reason))
      return h('details', { className: 'dti-tryout-meta' },
        h('summary', null, (globalThis.__dshTavernT?.("imagePromptForms.ba0eb0d7") ?? "查看组装过程")),
        trace ? h('div', { className: 'dti-tryout-text' },
          h('div', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptForms.009666a2", { p0: trace.usage || 'story' }) : ('用途 · ' + (trace.usage || 'story')))),
          trace.scenario ? h('div', null, (globalThis.__dshTavernT?.("imagePromptForms.64d9cff2") ?? "场景模式 · ") + trace.scenario.name + '（' + ({ model: (globalThis.__dshTavernT?.("common.5d2ddbab") ?? "模型判断"), keywords: (globalThis.__dshTavernT?.("storyGraphPanel.cc1b21e8") ?? "关键词"), fixed: (globalThis.__dshTavernT?.("imagePromptForms.a6212728") ?? "固定选择"), inherited: (globalThis.__dshTavernT?.("imagePromptForms.55820502") ?? "沿用本轮判断") }[trace.scenario.reason] || trace.scenario.reason) + '）') : null,
          trace.contextChars ? h('div', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptForms.ca1f629b", { p0: trace.contextChars }) : ('本次模型输入约 ' + trace.contextChars + ' 字符'))) : null,
          trace.modules?.length ? h('div', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptForms.c51f7e9e", { p0: trace.modules.map(item => item.title).join(' → ') }) : ('模块顺序 · ' + trace.modules.map(item => item.title).join(' → ')))) : null,
          Object.entries(trace.inputs || {}).map(([key, value]) => h('div', { key }, key + ' · ' + (value || (globalThis.__dshTavernT?.("mvuVariables.82ca4a6b") ?? "空")))),
          trace.materials?.map((item, index) => h('div', { key: index },
            h('strong', null, [item.characterName, item.outfitName, item.angle === 'back' ? (globalThis.__dshTavernT?.("imagePromptForms.5488d024") ?? "背影") : (globalThis.__dshTavernT?.("common.70c21950") ?? "正面")].filter(Boolean).join(' · ')),
            h('pre', null, item.positive), item.referenceCount ? h('div', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.49d63519", { p0: item.referenceCount }) : ('参考图 ' + item.referenceCount + ' 张'))) : null))) : null,
        entries ? h('div', null,
          h('div', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptForms.f2dc7cb5", { p0: entries.matches.length, p1: entries.maxEntries, p2: entries.usedChars, p3: entries.maxChars }) : ('词条 ' + entries.matches.length + ' / ' + entries.maxEntries + ' 条，资料文本 ' + entries.usedChars + ' / ' + entries.maxChars + ' 字符'))),
          entries.reason === 'no-module' ? h('div', null, (globalThis.__dshTavernT?.("imagePromptForms.dc2e0638") ?? "当前用途没有启用词条模块")) : null,
          skipped.length ? h('details', null, h('summary', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptForms.6ba344bc", { p0: skipped.length }) : ('未采用的词条 · ' + skipped.length))),
            skipped.map(item => h('div', { key: item.id }, item.title + ' · ' + (reasons[item.reason] || item.reason)))) : null) : null)
    }
