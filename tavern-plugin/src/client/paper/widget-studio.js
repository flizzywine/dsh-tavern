// 纸上剧场轻量小组件设计管理页：需求表单、提示词复制、卡片工作台跳转、纹理槽位上传/DSHT生图、版本回退与双模式沙盒预览。
import {
  DEFAULT_WIDGET_SPEC,
  MATERIAL_FAMILIES,
  WIDGET_EMBLEM_PRESETS,
  auditWidgetHtml,
  buildWidgetDesignPrompt,
  normalizeWidgetSpec
} from '../../../lib/paper-theater/widget-prompt.js'
import { compileReading, splitReading } from '../../../lib/paper-theater/contract.js'
import { mountWidgetSandbox } from './props/widget-sandbox.js'

function cloneSpec(spec) {
  return JSON.parse(JSON.stringify(normalizeWidgetSpec(spec)))
}

function textureBrief(slot) {
  return [slot.label || slot.key, slot.description].filter(Boolean).join('，')
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const s = String(reader.result || '')
      const comma = s.indexOf(',')
      resolve(comma >= 0 ? s.slice(comma + 1) : s)
    }
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

function copyText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text))
  }
  return fallbackCopy(text)
}

function fallbackCopy(text) {
  return new Promise((resolve, reject) => {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.left = '-9999px'
      document.body.append(ta)
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      if (ok) resolve()
      else reject(new Error('复制失败，请手动复制'))
    } catch (err) {
      reject(err)
    }
  })
}

export function createWidgetStudio({ React, rpc }) {
  const h = React.createElement

  function SandboxView({ spec, html, textures, testLine, mode, dark, reducedMotion, plain, narrow, demoMode, resetKey, onDebugState }) {
    const hostRef = React.useRef(null)
    const handleRef = React.useRef(null)
    const stateRef = React.useRef('')

    const block = React.useMemo(() => {
      const item = {
        id: spec.id || 'studio-preview',
        key: 'studio/' + (spec.id || 'studio-preview'),
        group: 'studio',
        template: 'widget',
        widgetId: spec.id || 'studio-preview',
        widgetVersion: 1,
        name: spec.name,
        trigger: spec.trigger,
        aliases: spec.aliases || [],
        note: spec.note || '',
        fieldNames: spec.fieldNames || [],
        minFields: spec.minFields || 1,
        sample: spec.sample || [],
        skinPresets: spec.skinPresets || [],
        skin: spec.defaultSkin || spec.skinPresets?.[0]?.key || '',
        emblem: spec.defaultEmblem || 'none',
        labels: spec.labels || {},
        textures: textures || {}
      }
      const fallbackLine = `【${[spec.trigger, ...spec.sample].join('｜')}】`
      const line = String(testLine || '').trim() || fallbackLine
      const compiled = compileReading({ enabled: true, selected: [item.key], off: [], groups: [{ id: 'studio', name: '预览', items: [item] }] }, true)
      const parsed = splitReading(line, compiled, false)
      const hit = parsed?.find(p => p.item)
      if (hit) return { ...hit, item }
      return {
        item,
        fields: [...(spec.sample || [])],
        props: { skin: item.skin, emblem: item.emblem },
        raw: line,
        show: true,
        fallback: (spec.sample || []).join('\n')
      }
    }, [spec, testLine, textures])

    React.useEffect(() => {
      stateRef.current = ''
      onDebugState?.({})
    }, [resetKey])

    const progress = React.useMemo(() => ({
      get: () => stateRef.current,
      set: v => { stateRef.current = v },
      updateIdentity: () => {},
      dispose: () => {}
    }), [resetKey])

    React.useLayoutEffect(() => {
      if (!hostRef.current) return
      const handle = mountWidgetSandbox(hostRef.current, {
        block,
        progress,
        slot: false,
        dark,
        readingMode: mode,
        reducedMotion,
        plain,
        inlineHtml: html || '',
        inlineTextures: textures || {},
        demoMode: Boolean(demoMode),
        onDebugState
      })
      handleRef.current = handle
      return () => {
        handleRef.current = null
        handle.dispose()
      }
    }, [resetKey, demoMode])

    React.useLayoutEffect(() => {
      handleRef.current?.update({
        block,
        progress,
        dark,
        readingMode: mode,
        reducedMotion,
        plain,
        inlineHtml: html || '',
        inlineTextures: textures || {},
        demoMode: Boolean(demoMode),
        onDebugState
      })
    }, [block, dark, mode, reducedMotion, plain, html, textures, demoMode])

    return h('div', {
      className: 'pt-studio-preview-surface' + (narrow ? ' is-narrow' : '')
    }, h('div', {
      ref: hostRef,
      className: 'pt-page',
      'data-mode': mode,
      'data-dark': dark ? 'true' : 'false'
    }))
  }

  function StudioView({ sessionId, initialWidgetId = '', onBack, onOpenWorkbench, onSaved }) {
    const [widgets, setWidgets] = React.useState([])
    const [imageReady, setImageReady] = React.useState(false)
    const [selectedId, setSelectedId] = React.useState(initialWidgetId || '')
    const [spec, setSpec] = React.useState(() => cloneSpec(DEFAULT_WIDGET_SPEC))
    const [html, setHtml] = React.useState('')
    const [versions, setVersions] = React.useState([])
    const [version, setVersion] = React.useState(1)
    const [restoreTarget, setRestoreTarget] = React.useState('')
    const [textures, setTextures] = React.useState({})
    const [texUploads, setTexUploads] = React.useState({})
    const [texPrompts, setTexPrompts] = React.useState({})
    const [texBusy, setTexBusy] = React.useState({})
    const textureRequests = React.useRef(new Map())
    const [busy, setBusy] = React.useState(false)
    const [status, setStatus] = React.useState('')
    const [error, setError] = React.useState('')
    const [copied, setCopied] = React.useState(false)
    const [promptOpen, setPromptOpen] = React.useState(false)
    const [rightTab, setRightTab] = React.useState('host')
    const [testLine, setTestLine] = React.useState('')
    const [previewMode, setPreviewMode] = React.useState('book')
    const [previewDark, setPreviewDark] = React.useState(false)
    const [previewNarrow, setPreviewNarrow] = React.useState(true)
    const [reducedMotion, setReducedMotion] = React.useState(false)
    const [plain, setPlain] = React.useState(false)
    const [resetKey, setResetKey] = React.useState(0)
    const [debugState, setDebugState] = React.useState({})
    const htmlImportRef = React.useRef(null)
    const mountedRef = React.useRef(true)

    React.useEffect(() => {
      mountedRef.current = true
      return () => { mountedRef.current = false }
    }, [])

    const promptText = React.useMemo(() => buildWidgetDesignPrompt(spec), [spec])
    const audit = React.useMemo(() => auditWidgetHtml(html, spec), [html, spec])

    function syncDefaultTestLine(nextSpec) {
      setTestLine(`【${[nextSpec.trigger, ...(nextSpec.sample || [])].join('｜')}】`)
    }

    async function loadList() {
      const res = await rpc('paperTheater', { op: 'widgetList' }, sessionId)
      if (!mountedRef.current) return []
      const list = Array.isArray(res?.widgets) ? res.widgets : []
      setWidgets(list)
      setImageReady(Boolean(res?.imageReady))
      return list
    }

    function resetTextureDrafts() {
      textureRequests.current.clear()
      setTexPrompts({})
      setTexBusy({})
    }

    async function loadWidget(id) {
      if (!id) {
        const fresh = cloneSpec(DEFAULT_WIDGET_SPEC)
        resetTextureDrafts()
        setSelectedId('')
        setSpec(fresh)
        setHtml('')
        setVersions([])
        setVersion(1)
        setRestoreTarget('')
        setTextures({})
        setTexUploads({})
        syncDefaultTestLine(fresh)
        return
      }
      setBusy(true)
      setError('')
      try {
        const res = await rpc('paperTheater', { op: 'widgetGet', id }, sessionId)
        if (!mountedRef.current) return
        const w = res.widget
        const nextSpec = cloneSpec(w)
        resetTextureDrafts()
        setSelectedId(w.id)
        setSpec(nextSpec)
        setHtml(w.html || '')
        setVersions(Array.isArray(w.versions) ? w.versions : [])
        setVersion(w.version || 1)
        setRestoreTarget('')
        setTextures(res.textures || {})
        setTexUploads({})
        syncDefaultTestLine(nextSpec)
        setStatus(`已载入「${w.name}」v${w.version || 1}`)
      } catch (err) {
        if (mountedRef.current) setError(err?.message || '读取小组件失败')
      } finally {
        if (mountedRef.current) setBusy(false)
      }
    }

    React.useEffect(() => {
      syncDefaultTestLine(spec)
      loadList().then(list => {
        if (!mountedRef.current) return
        const target = initialWidgetId && list.some(i => i.id === initialWidgetId)
          ? initialWidgetId
          : ''
        if (target) void loadWidget(target)
      }).catch(err => {
        if (mountedRef.current) setError(err?.message || '读取小组件列表失败')
      })
    }, [sessionId])

    function patchSpec(patch) {
      setSpec(prev => {
        const next = { ...prev, ...patch }
        return next
      })
    }

    function applyFamily(familyId) {
      const fam = MATERIAL_FAMILIES.find(f => f.id === familyId)
      if (!fam) return
      const presets = fam.presets.map(p => ({ ...p }))
      patchSpec({ skinPresets: presets, defaultSkin: presets[0].key })
    }

    async function handleCopyPrompt() {
      try {
        await copyText(promptText)
        setCopied(true)
        setStatus('已复制完整设计提示词，可粘贴到任意 Code 终端')
        setTimeout(() => { if (mountedRef.current) setCopied(false) }, 2000)
      } catch (err) {
        setError(err?.message || '复制失败')
      }
    }

    function handleGoWorkbench() {
      const header = selectedId
        ? `当前编辑的小组件 ID：\`${selectedId}\`（名称：${spec.name}，触发词：${spec.trigger}）。请先用 \`tavern_paper_widget\`（action: "get"）查看当前版本，再按下方需求完成或优化并保存回全局小组件库。\n\n`
        : `目标：新建纸上剧场物理互动小组件「${spec.name}」（触发词：${spec.trigger}）。完成后请用 \`tavern_paper_widget\`（action: "save"）保存进全局小组件库。\n\n`
      onOpenWorkbench?.({
        widgetId: selectedId || '',
        title: `小组件 · ${spec.name || '新建'}`,
        promptText: header + promptText
      })
    }

    async function handleSave() {
      setBusy(true)
      setError('')
      try {
        const slotsPayload = (spec.textureSlots || []).map(slot => {
          const uploadState = texUploads[slot.key]
          if (uploadState === 'CLEAR') return { ...slot, clearMedia: true, media: undefined }
          if (typeof uploadState === 'string' && uploadState) return { ...slot, upload: uploadState }
          return slot
        })
        const res = await rpc('paperTheater', {
          op: 'widgetSave',
          summary: html.trim() ? '小组件设计更新' : '保存规范草稿',
          widget: {
            ...spec,
            id: selectedId || spec.id || '',
            textureSlots: slotsPayload,
            html
          }
        }, sessionId)
        if (!mountedRef.current) return
        const w = res.widget
        setSelectedId(w.id)
        setSpec(cloneSpec(w))
        setVersions(Array.isArray(w.versions) ? w.versions : [])
        setVersion(w.version || 1)
        setTextures(res.textures || {})
        setTexUploads({})
        setStatus(`已保存「${w.name}」v${w.version || 1}${res.audit?.ok ? ' · 体检通过' : ' · 请检查体检提示'}`)
        await loadList()
        onSaved?.(w)
      } catch (err) {
        if (mountedRef.current) setError(err?.message || '保存失败')
      } finally {
        if (mountedRef.current) setBusy(false)
      }
    }

    async function handleRestore() {
      if (!selectedId || !restoreTarget) return
      setBusy(true)
      setError('')
      try {
        const res = await rpc('paperTheater', {
          op: 'widgetRestoreVersion',
          id: selectedId,
          targetVersion: Number(restoreTarget)
        }, sessionId)
        if (!mountedRef.current) return
        const w = res.widget
        setHtml(w.html || '')
        setVersions(Array.isArray(w.versions) ? w.versions : [])
        setVersion(w.version || 1)
        setRestoreTarget('')
        setStatus(`已回退并生成 v${w.version}`)
        await loadList()
        onSaved?.(w)
      } catch (err) {
        if (mountedRef.current) setError(err?.message || '回退失败')
      } finally {
        if (mountedRef.current) setBusy(false)
      }
    }

    async function handleDelete() {
      if (!selectedId || !window.confirm(`确定删除全局小组件「${spec.name}」？`)) return
      setBusy(true)
      setError('')
      try {
        await rpc('paperTheater', { op: 'widgetDelete', id: selectedId }, sessionId)
        if (!mountedRef.current) return
        await loadList()
        await loadWidget('')
        setStatus('已删除小组件')
        onSaved?.(null)
      } catch (err) {
        if (mountedRef.current) setError(err?.message || '删除失败')
      } finally {
        if (mountedRef.current) setBusy(false)
      }
    }

    // 同名槽位可以出现在多个组件中。切换、清除或覆盖后，丢弃之前的异步结果。
    function cancelTexture(slotKey) {
      textureRequests.current.delete(slotKey)
      setTexBusy(prev => ({ ...prev, [slotKey]: false }))
    }

    async function updateTexture(slotKey, load, generating) {
      const request = Symbol()
      textureRequests.current.set(slotKey, request)
      const current = () => mountedRef.current && textureRequests.current.get(slotKey) === request
      setTexBusy(prev => ({ ...prev, [slotKey]: generating }))
      setError('')
      try {
        const { base64, dataUrl } = await load()
        if (!current()) return
        setTexUploads(prev => ({ ...prev, [slotKey]: base64 }))
        setTextures(prev => ({ ...prev, [slotKey]: dataUrl }))
        setStatus(`已${generating ? '生成' : '载入'}槽位 ${slotKey} 纹理，点击「保存」写入小组件`)
      } catch (err) {
        if (current()) setError(err?.message || (generating ? '纹理生图失败' : '读取纹理图片失败'))
      } finally {
        if (current()) cancelTexture(slotKey)
      }
    }

    function handleUploadTexture(slotKey, file) {
      if (!file) return
      return updateTexture(slotKey, async () => {
        const base64 = await fileToBase64(file)
        return { base64, dataUrl: `data:${file.type || 'image/png'};base64,${base64}` }
      }, false)
    }

    function handleGenerateTexture(slot) {
      const draft = texPrompts[slot.key]
      return updateTexture(slot.key, () => rpc('paperTheater', {
        op: 'widgetGenerateTexture',
        prompt: draft?.text?.trim() || textureBrief(slot),
        width: 768,
        height: 768,
        background: draft?.transparent ? 'transparent' : 'opaque',
        slotKey: slot.key
      }, sessionId), true)
    }

    async function handleImportHtmlFile(ev) {
      const file = ev.target.files?.[0]
      ev.target.value = ''
      if (!file) return
      try {
        const text = await file.text()
        setHtml(text)
        setRightTab('host')
        setStatus(`已导入 ${file.name}（点击「保存」写入全局小组件库）`)
      } catch (err) {
        setError(err?.message || '读取 HTML 文件失败')
      }
    }

    const previewTextures = React.useMemo(() => {
      const out = { ...textures }
      for (const [k, v] of Object.entries(texUploads)) {
        if (v === 'CLEAR') delete out[k]
      }
      return out
    }, [textures, texUploads])

    return h('div', { className: 'pt-studio' },
      h('div', { className: 'pt-studio-bar' },
        h('button', { type: 'button', className: 'pt-mgr-btn pt-mgr-back', 'aria-label': '返回', onClick: onBack }, '‹'),
        h('select', {
          className: 'pt-mgr-select pt-studio-picker',
          'aria-label': '选择小组件',
          value: selectedId,
          onChange: e => void loadWidget(e.target.value)
        },
          h('option', { value: '' }, '＋ 新建小组件'),
          widgets.map(w => h('option', { key: w.id, value: w.id }, `${w.name}（${w.trigger} · v${w.version}）`))
        ),
        versions.length > 0 && h('div', { className: 'pt-studio-ver-group' },
          h('select', {
            className: 'pt-mgr-select pt-studio-ver',
            'aria-label': '历史版本',
            value: restoreTarget,
            onChange: e => setRestoreTarget(e.target.value)
          },
            h('option', { value: '' }, `当前 v${version}`),
            versions.slice().reverse().map(v => h('option', { key: v.version, value: String(v.version) }, `v${v.version} · ${v.summary || '快照'}`))
          ),
          restoreTarget && h('button', {
            type: 'button',
            className: 'pt-mgr-btn',
            disabled: busy,
            onClick: handleRestore
          }, '回退')
        ),
        h('button', { type: 'button', className: 'pt-mgr-btn pt-mgr-btn-pill', onClick: handleCopyPrompt }, copied ? '已复制提示词' : '复制提示词'),
        h('button', { type: 'button', className: 'pt-mgr-btn pt-mgr-btn-pill', onClick: handleGoWorkbench }, '去卡片工作台设计'),
        h('button', { type: 'button', className: 'pt-mgr-btn pt-studio-save-btn', disabled: busy, onClick: handleSave }, busy ? '处理中…' : '保存')
      ),
      (error || status) && h('div', { className: 'pt-studio-msg' },
        error && h('span', { role: 'alert', className: 'pt-mgr-alert' }, error),
        !error && status && h('span', { role: 'status', className: 'pt-mgr-ok' }, status)
      ),
      h('div', { className: 'pt-studio-grid' },
        // 左栏：需求规范与纹理槽位
        h('div', { className: 'pt-studio-left' },
          h('p', { className: 'pt-mgr-note' }, '在「卡片工作台」加载 /paper-widget Skill，或复制完整提示词到外部 Code 终端制作；完成后粘贴或导入 HTML 保存即可在正文沙盒中使用。'),
          h('div', { className: 'pt-mgr-sec' }, '基础信息'),
          h('div', { className: 'pt-studio-row2' },
            h('label', { className: 'pt-studio-field' }, h('span', null, '组件名称'),
              h('input', { type: 'text', className: 'pt-mgr-input', value: spec.name, onChange: e => patchSpec({ name: e.target.value }) })),
            h('label', { className: 'pt-studio-field' }, h('span', null, '触发词'),
              h('input', { type: 'text', className: 'pt-mgr-input', value: spec.trigger, onChange: e => patchSpec({ trigger: e.target.value }) }))
          ),
          h('label', { className: 'pt-studio-field' }, h('span', null, '物理形态'),
            h('input', { type: 'text', className: 'pt-mgr-input', value: spec.morph, onChange: e => patchSpec({ morph: e.target.value }) })),
          h('label', { className: 'pt-studio-field' }, h('span', null, '核心物理交互'),
            h('input', { type: 'text', className: 'pt-mgr-input', value: spec.interaction, onChange: e => patchSpec({ interaction: e.target.value }) })),
          h('label', { className: 'pt-studio-field' }, h('span', null, '给剧情模型的使用说明（单行）'),
            h('input', { type: 'text', className: 'pt-mgr-input', value: spec.note, onChange: e => patchSpec({ note: e.target.value }) })),
          h('div', { className: 'pt-mgr-sec' }, '位置字段与示例值'),
          (spec.fieldNames || []).map((fname, idx) => h('div', { key: idx, className: 'pt-studio-row2' },
            h('input', {
              type: 'text',
              className: 'pt-mgr-input',
              placeholder: '字段名',
              value: fname,
              onChange: e => {
                const next = [...spec.fieldNames]
                next[idx] = e.target.value
                patchSpec({ fieldNames: next })
              }
            }),
            h('input', {
              type: 'text',
              className: 'pt-mgr-input',
              placeholder: '示例值',
              value: spec.sample?.[idx] || '',
              onChange: e => {
                const next = [...(spec.sample || [])]
                next[idx] = e.target.value
                patchSpec({ sample: next })
              }
            })
          )),
          h('div', { className: 'pt-mgr-actions' },
            spec.fieldNames.length < 6 && h('button', {
              type: 'button', className: 'pt-mgr-btn',
              onClick: () => patchSpec({ fieldNames: [...spec.fieldNames, '字段' + (spec.fieldNames.length + 1)], sample: [...(spec.sample || []), '示例'] })
            }, '＋ 添加字段'),
            spec.fieldNames.length > 1 && h('button', {
              type: 'button', className: 'pt-mgr-btn',
              onClick: () => {
                const nextNames = spec.fieldNames.slice(0, -1)
                patchSpec({ fieldNames: nextNames, sample: (spec.sample || []).slice(0, nextNames.length), minFields: Math.min(spec.minFields, nextNames.length) })
              }
            }, '删除末项'),
            h('label', { className: 'pt-studio-inline' },
              h('span', null, '最少必填'),
              h('input', {
                type: 'number', min: 1, max: Math.max(1, spec.fieldNames.length),
                className: 'pt-mgr-input pt-studio-num',
                value: spec.minFields,
                onChange: e => patchSpec({ minFields: Math.max(1, Math.min(spec.fieldNames.length, Number(e.target.value) || 1)) })
              })
            )
          ),
          h('div', { className: 'pt-mgr-sec' }, '专属材质预设（一键套用材质族）'),
          h('div', { className: 'pt-mgr-strip' },
            MATERIAL_FAMILIES.map(f => h('button', {
              key: f.id, type: 'button', className: 'pt-mgr-btn pt-mgr-btn-pill',
              onClick: () => applyFamily(f.id)
            }, f.label))
          ),
          (spec.skinPresets || []).map((preset, idx) => h('div', { key: idx, className: 'pt-studio-row2' },
            h('input', {
              type: 'text', className: 'pt-mgr-input', placeholder: 'key',
              value: preset.key,
              onChange: e => {
                const next = spec.skinPresets.map((p, i) => i === idx ? { ...p, key: e.target.value } : p)
                patchSpec({ skinPresets: next })
              }
            }),
            h('input', {
              type: 'text', className: 'pt-mgr-input', placeholder: '中文名',
              value: preset.label,
              onChange: e => {
                const next = spec.skinPresets.map((p, i) => i === idx ? { ...p, label: e.target.value } : p)
                patchSpec({ skinPresets: next })
              }
            })
          )),
          h('div', { className: 'pt-studio-row2' },
            h('label', { className: 'pt-studio-field' }, h('span', null, '默认徽章'),
              h('select', {
                className: 'pt-mgr-select', value: spec.defaultEmblem || 'none',
                onChange: e => patchSpec({ defaultEmblem: e.target.value })
              }, Object.entries(WIDGET_EMBLEM_PRESETS).map(([k, label]) => h('option', { key: k, value: k }, label)))),
            h('label', { className: 'pt-studio-field' }, h('span', null, '默认示例题材'),
              h('input', { type: 'text', className: 'pt-mgr-input', value: spec.sampleTheme || '', onChange: e => patchSpec({ sampleTheme: e.target.value }) }))
          ),
          h('div', { className: 'pt-mgr-sec' }, '表面纹理槽位'),
          (spec.textureSlots || []).map((slot, idx) => h('div', { key: slot.key + '-' + idx, className: 'pt-studio-slot' },
            h('div', { className: 'pt-studio-slot-head' },
              h('strong', null, `${slot.label}（${slot.key}）`),
              previewTextures[slot.key] && h('img', { src: previewTextures[slot.key], alt: slot.label, className: 'pt-studio-slot-thumb' })
            ),
            h('div', { className: 'pt-mgr-actions' },
              h('label', { className: 'pt-mgr-btn pt-mgr-btn-pill pt-studio-file-btn' },
                '上传图片',
                h('input', {
                  type: 'file', accept: 'image/png,image/jpeg,image/webp', className: 'pt-mgr-file',
                  onChange: e => { const f = e.target.files?.[0]; e.target.value = ''; void handleUploadTexture(slot.key, f) }
                })
              ),
              previewTextures[slot.key] && h('button', {
                type: 'button', className: 'pt-mgr-btn',
                onClick: () => {
                  cancelTexture(slot.key)
                  setTexUploads(prev => ({ ...prev, [slot.key]: 'CLEAR' }))
                  setTextures(prev => { const n = { ...prev }; delete n[slot.key]; return n })
                }
              }, '清除')
            ),
            imageReady && h('div', { className: 'pt-studio-tex-gen' },
              h('input', {
                type: 'text', className: 'pt-mgr-input',
                'aria-label': slot.label + '素材描述',
                placeholder: textureBrief(slot),
                value: texPrompts[slot.key]?.text || '',
                onChange: e => {
                  const text = e.target.value
                  setTexPrompts(prev => ({ ...prev, [slot.key]: { ...prev[slot.key], text } }))
                }
              }),
              h('label', null, h('input', {
                type: 'checkbox', checked: Boolean(texPrompts[slot.key]?.transparent),
                onChange: e => {
                  const transparent = e.target.checked
                  setTexPrompts(prev => ({ ...prev, [slot.key]: { ...prev[slot.key], transparent } }))
                }
              }), '透明底'),
              h('button', {
                type: 'button', className: 'pt-mgr-btn pt-mgr-btn-pill',
                disabled: busy || texBusy[slot.key],
                onClick: () => void handleGenerateTexture(slot)
              }, texBusy[slot.key] ? '生成中…' : '生图')
            )
          )),
          h('div', { className: 'pt-mgr-actions', style: { marginTop: '12px' } },
            h('button', { type: 'button', className: 'pt-mgr-btn', onClick: () => setPromptOpen(v => !v) },
              '完整提示词预览 ' + (promptOpen ? '⌃' : '⌄')),
            selectedId && h('button', { type: 'button', className: 'pt-mgr-btn pt-mgr-btn-danger', onClick: handleDelete }, '删除小组件')
          ),
          promptOpen && h('pre', { className: 'pt-mgr-prompt' }, promptText)
        ),
        // 右栏：静态体检 + 三标签预览与源码接入
        h('div', { className: 'pt-studio-right' },
          h('div', { className: 'pt-studio-audit', 'data-ok': audit.ok ? 'true' : 'false' },
            h('strong', null, audit.ok ? `体检通过 · ${(audit.bytes / 1024).toFixed(1)} KiB` : `待处理 · ${(audit.bytes / 1024).toFixed(1)} KiB`),
            h('div', { className: 'pt-studio-audit-list' },
              audit.checks.filter(c => !c.ok).slice(0, 4).map(c => h('span', { key: c.id, className: 'pt-studio-audit-tag', 'data-level': c.level }, c.message))
            )
          ),
          h('div', { className: 'pt-mgr-strip pt-studio-tabs' },
            [['host', '宿主沙盒预览'], ['demo', '独立 Demo 预览'], ['source', 'HTML 源码 / 导入']].map(([key, label]) =>
              h('button', {
                key, type: 'button',
                className: 'pt-mgr-btn' + (rightTab === key ? ' pt-mgr-btn-pill' : ''),
                'aria-pressed': rightTab === key,
                onClick: () => setRightTab(key)
              }, label)
            ),
            h('input', { ref: htmlImportRef, type: 'file', accept: '.html,.htm,text/html', className: 'pt-mgr-file', onChange: handleImportHtmlFile }),
            h('button', { type: 'button', className: 'pt-mgr-btn', onClick: () => htmlImportRef.current?.click() }, '导入 .html')
          ),
          rightTab === 'host' && h('div', { className: 'pt-studio-panel' },
            h('input', {
              type: 'text', className: 'pt-mgr-input',
              placeholder: '输入模拟 LLM 标记，例如 【触发词｜字段1｜字段2｜风格=…】',
              value: testLine,
              onChange: e => setTestLine(e.target.value)
            }),
            h('div', { className: 'pt-mgr-strip' },
              [['book', '书卷'], ['quiet', '夜读'], ['stream', '连读']].map(([k, label]) =>
                h('button', { key: k, type: 'button', className: 'pt-mgr-btn' + (previewMode === k ? ' pt-mgr-btn-pill' : ''), onClick: () => setPreviewMode(k) }, label)),
              h('button', { type: 'button', className: 'pt-mgr-btn' + (previewDark ? ' pt-mgr-btn-pill' : ''), onClick: () => setPreviewDark(v => !v) }, previewDark ? '深色' : '浅色'),
              h('button', { type: 'button', className: 'pt-mgr-btn' + (previewNarrow ? ' pt-mgr-btn-pill' : ''), onClick: () => setPreviewNarrow(v => !v) }, previewNarrow ? '390px 窄屏' : '宽屏'),
              h('button', { type: 'button', className: 'pt-mgr-btn' + (reducedMotion ? ' pt-mgr-btn-pill' : ''), onClick: () => setReducedMotion(v => !v) }, '减少动效'),
              h('button', { type: 'button', className: 'pt-mgr-btn' + (plain ? ' pt-mgr-btn-pill' : ''), onClick: () => setPlain(v => !v) }, '纯文本'),
              h('button', { type: 'button', className: 'pt-mgr-btn', onClick: () => setResetKey(k => k + 1) }, '重置状态')
            ),
            html.trim()
              ? h(SandboxView, {
                  spec, html, textures: previewTextures, testLine,
                  mode: previewMode, dark: previewDark, reducedMotion, plain,
                  narrow: previewNarrow, demoMode: false, resetKey, onDebugState: setDebugState
                })
              : h('div', { className: 'pt-studio-empty' }, '还没有 HTML。请点顶栏「去卡片工作台设计」，或复制提示词到外部 Code 终端制作后，点「导入 .html」或切到「HTML 源码」粘贴进来。'),
            h('pre', { className: 'pt-studio-state' }, 'onStateChange：' + JSON.stringify(debugState || {}))
          ),
          rightTab === 'demo' && h('div', { className: 'pt-studio-panel' },
            html.trim()
              ? h(SandboxView, {
                  spec, html, textures: previewTextures, testLine,
                  mode: previewMode, dark: previewDark, reducedMotion, plain: false,
                  narrow: false, demoMode: true, resetKey
                })
              : h('div', { className: 'pt-studio-empty' }, '尚未导入或粘贴 HTML。')
          ),
          rightTab === 'source' && h('div', { className: 'pt-studio-panel' },
            h('textarea', {
              className: 'pt-mgr-textarea pt-studio-code',
              spellCheck: false,
              placeholder: '粘贴零外部依赖的单文件 Demo HTML（需暴露 window.mountComponent 并判断 !window.__PAPER_HOST_BRIDGE__）',
              value: html,
              onChange: e => setHtml(e.target.value)
            })
          )
        )
      )
    )
  }

  return { StudioView }
}
