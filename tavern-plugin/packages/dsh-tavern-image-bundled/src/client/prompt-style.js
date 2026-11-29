    function PresetTextField({ value, multiline, placeholder, style, ariaLabel, onCommit }) {
      const ref = React.useRef(null)
      const timer = React.useRef(null)
      React.useEffect(() => {
        const el = ref.current
        // 只在外部值真的变了才改 DOM（切预设这类）；自己保存回来时两者相等，不碰光标。
        if (el && el.value !== (value ?? '')) el.value = value ?? ''
      }, [value])
      const change = event => {
        const next = event.target.value
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => { timer.current = null; onCommit(next) }, 400)
      }
      // 失焦立刻落地，不用等那 400ms，也别在切页时把刚敲的字带走。
      const flush = event => {
        if (!timer.current) return
        clearTimeout(timer.current)
        timer.current = null
        onCommit(event.target.value)
      }
      const props = { ref, defaultValue: value ?? '', onChange: change, onBlur: flush, placeholder, style, 'aria-label': ariaLabel }
      return multiline ? h('textarea', props) : h('input', Object.assign({ type: 'text' }, props))
    }

    const PRESET_SAMPLE_LIMIT = 8
    const PRESET_SAMPLE_TYPES = ['image/png', 'image/jpeg', 'image/webp']
    const presetSamples = samples => (Array.isArray(samples) ? samples : [])
      .filter(item => item && /^[a-f0-9]{64}$/i.test(String(item.id || '')))
      .slice(0, PRESET_SAMPLE_LIMIT)
    const presetSampleUrl = id => BASE + '/reference-image?id=' + encodeURIComponent(id)

    function previewPresetSamples(samples, label, index = 0, trigger) {
      if (!samples[index]) return
      if (typeof openImageOverlay !== 'function') {
        window.open(presetSampleUrl(samples[index].id), '_blank', 'noopener')
        return
      }
      const source = trigger?.querySelector('img:not([hidden])')
      openImageOverlay({ open: true, index, note: label + ' · 画风示例图', source,
        key: samples[index].id, launchBox: source?.getBoundingClientRect(),
        images: samples.map(item => ({ key: item.id, url: presetSampleUrl(item.id), alt: item.name || '画风示例图' })) })
    }

    /** 画风示例图：字节存在本机 reference-images/，画风预设里只记 descriptor（id / mediaType / name / byteLength）。 */
    function PresetSampleEditor({ samples, label, onChange }) {
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState('')
      const filesInput = React.useRef(null)
      const epoch = React.useRef(0)
      React.useEffect(() => () => { epoch.current += 1 }, [])
      const list = presetSamples(samples)
      const readAsDataUrl = file => new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('无法读取 ' + file.name))
        reader.readAsDataURL(file)
      })
      async function upload(event) {
        const files = Array.from(event.target.files || [])
        event.target.value = ''
        if (!files.length) return
        const request = ++epoch.current
        const added = []
        let skipped = 0
        setBusy(true)
        setNote('')
        try {
          for (const file of files) {
            const mediaType = file.type || ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' })[String(file.name).split('.').pop().toLowerCase()]
            if (list.length + added.length >= PRESET_SAMPLE_LIMIT || !PRESET_SAMPLE_TYPES.includes(mediaType) || !file.size || file.size > 32 * 1024 * 1024) { skipped += 1; continue }
            const data = await readAsDataUrl(file)
            if (request !== epoch.current) return
            const result = await jsonFetch(BASE + '/reference-image', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ data, mediaType, name: file.name }),
            })
            if (request !== epoch.current) return
            const image = result?.referenceImage
            if (!result?.ok || !/^[a-f0-9]{64}$/i.test(String(image?.id || ''))) throw new Error(result?.error || ('服务器没有返回有效的图片：' + file.name))
            if (!list.some(item => item.id === image.id) && !added.some(item => item.id === image.id)) {
              added.push({ id: image.id, mediaType: image.mediaType, name: image.name, byteLength: image.byteLength })
            }
          }
          if (added.length && !await onChange(current => [...current, ...added.filter(item => !current.some(old => old.id === item.id))].slice(0, PRESET_SAMPLE_LIMIT))) {
            throw new Error('画风示例图未保存')
          }
          if (request !== epoch.current) return
          setNote([
            added.length ? '已加入 ' + added.length + ' 张示例图' : '',
            skipped ? '跳过 ' + skipped + ' 张（只收 PNG / JPEG / WebP，单张 32 MiB 以内，每套最多 ' + PRESET_SAMPLE_LIMIT + ' 张）' : '',
          ].filter(Boolean).join('；') || '没有可用的图片')
        } catch (error) {
          if (request === epoch.current) setNote('上传失败：' + (error?.message || error))
        } finally { if (request === epoch.current) setBusy(false) }
      }
      const remove = async id => {
        const request = ++epoch.current
        setBusy(true)
        const saved = await onChange(current => current.filter(item => item.id !== id))
        if (request !== epoch.current) return
        setBusy(false)
        setNote(saved ? '已移除这张示例图；图片文件仍留在本机' : '移除示例图失败')
      }
      return h('div', { className: 'dti-style-sample-editor', 'aria-label': (label || '画风') + '示例图' },
        list.length ? h('div', { className: 'dti-style-sample-strip' },
          list.map((item, at) => h('div', { key: item.id },
            h('button', {
              type: 'button', className: 'dti-style-sample-image', onClick: event => previewPresetSamples(list, label, at, event.currentTarget),
              title: '点开看大图（← → 翻页，滚轮缩放）', 'aria-label': '查看示例图 ' + (item.name || (at + 1)),
            },
              h('img', {
                src: presetSampleUrl(item.id), alt: item.name || '画风示例图', loading: 'lazy', decoding: 'async',
              })),
            galleryButton('移除示例图 ' + (item.name || (at + 1)), { danger: true, disabled: busy,
              onClick: () => remove(item.id) }, GALLERY_ICONS.delete)))) : null,
        h('button', { type: 'button', className: 'dti-secondary', disabled: busy || list.length >= PRESET_SAMPLE_LIMIT,
          onClick: () => filesInput.current.click() }, busy ? '上传中…' : '上传示例图（可多选）'),
        h('input', { ref: filesInput, hidden: true, type: 'file', accept: PRESET_SAMPLE_TYPES.join(','), multiple: true,
          'aria-label': (label || '画风') + '上传示例图', onChange: upload, disabled: busy }),
        h('div', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', marginTop: '5px' } },
          '示例图只在本机保存，用来辨认这套画风；图片文件不随配置导出或迁移，每套最多 ' + PRESET_SAMPLE_LIMIT + ' 张。'),
        note ? h('div', { role: 'status', style: { fontSize: '12px', marginTop: '4px', overflowWrap: 'anywhere' } }, note) : null,
      )
    }

    function PresetSampleDetails({ samples, label, onChange, reveal }) {
      const [open, setOpen] = React.useState(Boolean(reveal))
      const details = React.useRef(null)
      React.useEffect(() => {
        if (reveal) details.current.open = true
      }, [reveal])
      const count = presetSamples(samples).length
      return h('details', {
        ref: details, className: 'dti-style-disclosure', open: open || undefined,
        onToggle: event => setOpen(event.currentTarget.open === true),
      },
        h('summary', null, '这套的画风示例图' + (count ? '（' + count + ' 张）' : '（未上传）'), settingChevron()),
        open ? h('div', { className: 'dti-style-disclosure-body' },
          h(PresetSampleEditor, { samples, label, onChange })) : null,
      )
    }

    function ImageStyleLibrary({ config, save }) {
      const [opened, setOpened] = React.useState(false)
      return h('details', { className: 'dti-content-card dti-setting-section dti-library-card',
        onToggle: event => { if (event.currentTarget.open) setOpened(true) } },
        settingSummary('画风库', config.stylePresets?.length ? config.stylePresets.length + ' 套' : ''),
        opened ? h(ImageStylePanel, { config, save }) : null)
    }

    function ImageStylePanel({ config, save }) {
        const [editing, setEditing] = React.useState(null)
        const [sorting, setSorting] = React.useState(false)
        const [importNote, setImportNote] = React.useState('')
        const [importing, setImporting] = React.useState(false)
        const latest = React.useRef(config)
        const editor = React.useRef(null)
        const importInput = React.useRef(null)
        latest.current = config
        const presets = Array.isArray(config.stylePresets) ? config.stylePresets : []
        const active = String(config.activePreset ?? '')
        const activeName = (presets.find(p => String(p.id) === active) || {}).name
        const presetKey = (item, index) => String(item.id || index)
        const editingIndex = presets.findIndex((item, index) => presetKey(item, index) === editing?.id)
        const editPreset = (id, samples = false) => setEditing({ id, samples })
        React.useLayoutEffect(() => {
          if (!editing || !editor.current) return
          const target = editor.current.querySelector(editing.samples ? '.dti-style-samples summary' : 'h3')
          target?.focus({ preventScroll: true })
          target?.scrollIntoView({ block: 'nearest' })
        }, [editing])

        const savePresets = update => save(({ stylePresets = [] }) => {
          const next = update(stylePresets)
          return next && { stylePresets: next }
        })
        const patchPreset = (id, change) => savePresets(current => {
          const index = current.findIndex((item, i) => presetKey(item, i) === id)
          if (index < 0) return null
          const next = current.slice()
          next[index] = { ...current[index], ...change(current[index]) }
          return next
        })
        const patch = (i, patchObj) => patchPreset(presetKey(presets[i], i), () => patchObj)
        const add = async () => {
          const created = {
            id: 'p' + Date.now(), name: '画风 ' + (presets.length + 1),
            artist: '', negative: '', position: 'prefix', enabled: true,
          }
          if (await savePresets(current => current.length < 60 ? [...current, created] : null)) editPreset(created.id)
        }
        async function importStyles(event) {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file || importing) return
          setImporting(true)
          setImportNote('')
          try {
            const payload = JSON.parse((await file.text()).replace(/^\uFEFF/, ''))
            const data = payload?.data?.config ?? payload
            const incoming = Array.isArray(data) ? data : [
              ...(Array.isArray(data?.stylePresets) ? data.stylePresets : []),
              ...(Array.isArray(data?.artistSets) ? data.artistSets : []),
              ...(data?.styleArtists || data?.styleNegative ? [{ id: 'imported-default-style', name: '备份中的默认画风',
                artist: data.styleArtists, negative: data.styleNegative }] : []),
            ]
            const current = latest.current.stylePresets || []
            const ids = new Set(current.map(style => String(style.id)))
            const added = []
            for (const [index, style] of incoming.entries()) {
              if (current.length + added.length >= 60) break
              if (!style || typeof style !== 'object' || !['artist', 'text', 'negative', 'params'].some(key => Object.hasOwn(style, key))) continue
              const id = String(style.id ?? 'imported-style-' + (index + 1)).trim().slice(0, 60) || 'imported-style-' + (index + 1)
              if (ids.has(id)) continue
              ids.add(id)
              added.push({ id, name: String(style.name || '画风 ' + (index + 1)), artist: String(style.artist ?? style.text ?? ''),
                negative: String(style.negative ?? ''), position: style.position, enabled: style.enabled !== false, params: style.params })
            }
            if (!added.length) { setImportNote('没有可新增的画风。相同 ID 会保留库里的版本，画风库最多 60 套。'); return }
            const saved = await savePresets(current => [
              ...current,
              ...added.filter(style => !current.some(item => String(item.id) === style.id)),
            ].slice(0, 60))
            setImportNote(saved ? '已导入 ' + added.length + ' 套画风' : '画风保存失败')
          } catch {
            setImportNote('无法读取画风。请选择旧配置或生图备份 JSON。')
          } finally {
            setImporting(false)
          }
        }
        const remove = (i) => {
          if (!confirm('删除这套画风？')) return
          const id = presetKey(presets[i], i)
          save(({ stylePresets = [], activePreset }) => ({
            stylePresets: stylePresets.filter((item, index) => presetKey(item, index) !== id),
            ...(id === String(activePreset) ? { activePreset: '' } : {}),
          }))
        }
        const reorder = (from, to) => {
          const source = presetKey(presets[from], from)
          const target = presetKey(presets[to], to)
          return savePresets(current => {
            const start = current.findIndex((item, i) => presetKey(item, i) === source)
            const end = current.findIndex((item, i) => presetKey(item, i) === target)
            return start < 0 || end < 0 || start === end ? null : moveListItem(current, start, end)
          }).then(Boolean)
        }
        const ta = (hgt) => Object.assign({}, S.input, {
          width: '100%', minHeight: hgt, fontFamily: 'ui-monospace, Consolas, monospace',
          lineHeight: '1.6', resize: 'vertical', boxSizing: 'border-box', fontSize: '12px',
        })
        const optStyle = {}
        // 每套画风预设自己的生成参数（空 = 跟渠道设置）
        const PRESET_SAMPLERS = [['k_euler_ancestral', 'Euler Ancestral'], ['k_euler', 'Euler'], ['k_dpmpp_2m', 'DPM++ 2M'], ['k_dpmpp_2s_ancestral', 'DPM++ 2S Anc'], ['k_dpmpp_sde', 'DPM++ SDE'], ['k_dpmpp_2m_sde', 'DPM++ 2M SDE'], ['ddim_v3', 'DDIM'], ['k_lms', 'LMS'], ['k_heun', 'Heun'], ['k_dpm_2', 'DPM2'], ['k_dpm_2_ancestral', 'DPM2 Anc']]
        const PRESET_NOISE = [['karras', 'Karras'], ['native', 'Native'], ['exponential', 'Exponential'], ['polyexponential', 'Polyexponential']]
        const PRESET_UC = [['0', '0 · 强（Heavy）'], ['1', '1 · 弱（Light）'], ['2', '2 · Furry'], ['3', '3 · Human（默认）'], ['4', '4 · 不指定']]
        const paramValue = (p, key) => (p.params && p.params[key] !== undefined && p.params[key] !== null ? String(p.params[key]) : '')
        const setParam = (i, key, value) => patchPreset(presetKey(presets[i], i), item => {
          const next = { ...item.params }
          if (value === undefined) delete next[key]
          else next[key] = value
          return { params: next }
        })
        const PARAM_ROW = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%, 150px),1fr))', gap: '10px 12px' }
        const paramGroupTitle = (text, first) => h('div', {
          style: { fontSize: '11px', letterSpacing: '.02em', color: 'var(--dsw-alias-label-tertiary)', margin: first ? '0 0 6px' : '12px 0 6px', paddingTop: first ? '0' : '10px', borderTop: first ? 'none' : '1px solid color-mix(in srgb, var(--dsw-alias-label-tertiary) 14%, transparent)' },
        }, text)
        const paramField = (caption, control) => h('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px', minWidth: '0' } },
          h('div', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)' } }, caption), control)
        const paramSelect = (i, p, key, caption, items) => paramField(caption,
          h('select', { value: paramValue(p, key), title: caption + '：留空表示沿用渠道设置', style: Object.assign({}, S.input, { width: '100%', boxSizing: 'border-box' }), onChange: e => setParam(i, key, e.target.value === '' ? undefined : e.target.value) },
            h('option', { value: '', style: optStyle }, '跟随渠道'),
            items.map(([value, text]) => h('option', { key: value, value, style: optStyle }, text))))
        const paramNumber = (i, p, key, caption, step) => paramField(caption,
          h('input', { type: 'number', step: step || '1', value: paramValue(p, key), placeholder: '跟随渠道', title: caption + '：留空表示沿用渠道设置', style: Object.assign({}, S.input, { width: '100%', boxSizing: 'border-box' }), onChange: e => setParam(i, key, e.target.value.trim() === '' ? undefined : Number(e.target.value)) }))
        const paramBool = (i, p, key, caption) => paramField(caption,
          h('select', { value: paramValue(p, key), title: caption + '：跟随渠道表示沿用渠道设置', style: Object.assign({}, S.input, { width: '100%', boxSizing: 'border-box' }), onChange: e => setParam(i, key, e.target.value === '' ? undefined : e.target.value === 'true') },
            h('option', { value: '', style: optStyle }, '跟随渠道'),
            h('option', { value: 'true', style: optStyle }, '开'),
            h('option', { value: 'false', style: optStyle }, '关')))

        function tile(p, i) {
          const presetId = presetKey(p, i)
          const name = p.name || '画风 ' + (i + 1)
          const samples = presetSamples(p.samples)
          const cover = samples[0]
          const chosen = String(p.id) === active
          const expanded = editingIndex === i
          return h('article', { key: presetId, 'data-preset-card': presetId, 'data-active': chosen || undefined, className: 'dti-style-tile' },
            h('button', {
              type: 'button', className: 'dti-gallery-preview dti-style-cover',
              'aria-label': cover ? '查看 ' + name + ' 示例图' : '为 ' + name + ' 添加示例图',
              onClick: event => cover ? previewPresetSamples(samples, name, 0, event.currentTarget) : editPreset(presetId, true),
            },
              h('span', { className: 'dti-style-placeholder', 'aria-hidden': true }, GALLERY_ICONS.imageEdit),
              cover ? h('img', { key: cover.id, src: presetSampleUrl(cover.id), alt: cover.name || name,
                loading: 'lazy', decoding: 'async', onError: event => { event.currentTarget.hidden = true } }) : null,
              samples.length > 1 ? h('span', { className: 'dti-style-image-count', 'aria-hidden': true }, samples.length + ' 张') : null),
            h('div', { className: 'dti-style-caption' },
              h('button', { type: 'button', className: 'dti-style-title', 'aria-label': '编辑 ' + name,
                'aria-expanded': expanded, onClick: () => editPreset(presetId) }, name),
              chosen ? h('span', { className: 'dti-pill' }, '使用中') : null),
            h('footer', { className: 'dti-style-quick' },
              galleryButton('添加示例图 · ' + name, { onClick: () => editPreset(presetId, true) }, GALLERY_ICONS.imageEdit),
              galleryButton('使用 ' + name, { 'aria-pressed': chosen, disabled: chosen, onClick: () => save({ activePreset: String(p.id) }) }, GALLERY_ICONS.select)))
        }

        function renderEditor(p, i) {
          const presetId = presetKey(p, i)
          const name = p.name || '画风 ' + (i + 1)
          return h('section', { key: presetId, ref: editor, className: 'dti-style-editor', 'data-preset-editor': presetId, 'aria-label': '编辑画风' },
            h('header', { className: 'dti-style-editor-header' },
              h('h3', { tabIndex: -1 }, name),
              h('div', { className: 'dti-style-actions' },
                h('button', { type: 'button', className: 'dti-secondary', disabled: String(p.id) === active,
                  onClick: () => save({ activePreset: String(p.id) }) }, String(p.id) === active ? '使用中' : '使用这套'),
                galleryButton('删除 ' + name, { danger: true, onClick: () => remove(i) }, GALLERY_ICONS.delete),
                galleryButton('收起 ' + name, { onClick: event => {
                  const panel = event.currentTarget.closest('.dti-style-library')
                  setEditing(null)
                  const title = [...panel.querySelectorAll('[data-preset-card]')].find(card => card.dataset.presetCard === presetId)?.querySelector('.dti-style-title')
                  const fallback = panel.querySelector('[data-style-manage]') || panel.querySelector('.dti-primary')
                  const target = title || fallback
                  target?.focus()
                } }, GALLERY_ICONS.exit))),
            h('div', { className: 'dti-style-metadata' },
              h('label', null, '画风名称', h(PresetTextField, {
                value: p.name || '', placeholder: '这套叫什么（古风写实 / 二次元厚涂…）',
                style: { ...S.input, width: '100%', minWidth: 0 }, ariaLabel: '这套画风的名字',
                onCommit: value => patch(i, { name: value }),
              })),
              h('label', null, '提示词位置', h('select', {
                value: p.position === 'suffix' ? 'suffix' : 'prefix', style: S.input,
                onChange: e => patch(i, { position: e.target.value }), title: '这套词放在提示词的最前还是最后',
              }, h('option', { value: 'prefix' }, '最前'), h('option', { value: 'suffix' }, '最后')))),
            h('div', { className: 'dti-style-fields' },
              h('label', null, '正面：画师串 / 风格词', h(PresetTextField, {
                multiline: true, value: p.artist || '', placeholder: '(@artist_a:1.1), (@artist_b:1.0), masterpiece, best quality',
                style: ta('80px'), ariaLabel: '这套画风的正面词', onCommit: value => patch(i, { artist: value }),
              })),
              h('label', null, '这套的负面固定词（会并进负面）', h(PresetTextField, {
                multiline: true, value: p.negative || '', placeholder: 'worst quality, low quality, bad hands',
                style: ta('80px'), ariaLabel: '这套画风的负面词', onCommit: value => patch(i, { negative: value }),
              }))),
            h('div', { className: 'dti-style-samples' },
              h(PresetSampleDetails, {
                samples: p.samples, label: name, reveal: editing.samples && editing,
                onChange: update => patchPreset(presetId, item => ({ samples: update(item.samples || []) })),
              })),
            h('details', { className: 'dti-style-disclosure' },
              h('summary', null, '这套自己的生成参数', settingChevron()),
              h('div', { className: 'dti-style-disclosure-body' },
                paramGroupTitle('采样', true),
                h('div', { style: PARAM_ROW },
                  paramSelect(i, p, 'sampler', '采样器', PRESET_SAMPLERS),
                  paramSelect(i, p, 'noiseSchedule', '噪点表', PRESET_NOISE)),
                paramGroupTitle('步数与 CFG'),
                h('div', { style: PARAM_ROW },
                  paramNumber(i, p, 'steps', '步数', '1'),
                  paramNumber(i, p, 'cfg', 'CFG', '0.1'),
                  paramNumber(i, p, 'cfgRescale', 'CFG Rescale', '0.01')),
                paramGroupTitle('NovelAI 高级'),
                h('div', { style: PARAM_ROW },
                  paramNumber(i, p, 'uncondScale', 'Uncond Scale', '0.1'),
                  paramNumber(i, p, 'skipCfgAboveSigma', 'Skip CFG Sigma', '0.1')),
                paramGroupTitle('官方预设（NovelAI）'),
                h('div', { style: PARAM_ROW },
                  paramSelect(i, p, 'ucPreset', '负面预设（ucPreset）', PRESET_UC),
                  paramBool(i, p, 'qualityToggle', '质量词（qualityToggle）'),
                  paramBool(i, p, 'varietyBoost', '多样性（variety_boost）'))),
            ),
          )
        }

        return h('div', { className: 'dti-style-library' },
          h('div', { className: 'dti-style-toolbar' },
            h('span', { className: 'dti-pill', 'data-muted': !activeName || undefined }, activeName ? '当前：' + activeName : '使用默认画风'),
            h('div', { className: 'dti-style-actions' },
              h('button', { type: 'button', className: 'dti-primary', onClick: add, disabled: presets.length >= 60 }, '新增一套'),
              presets.length > 1 ? h('button', { type: 'button', className: 'dti-secondary', 'data-style-manage': '',
                'aria-pressed': sorting, onClick: () => setSorting(value => !value) }, '管理顺序') : null,
              h('button', { type: 'button', className: 'dti-secondary', disabled: importing,
                onClick: () => importInput.current.click() }, '导入旧画风'),
              h('input', { ref: importInput, hidden: true, type: 'file', accept: '.json,application/json',
                'aria-label': '导入旧画风', disabled: importing, onChange: importStyles }))),
          importNote ? h('div', { role: 'status', style: STRUCTURE_MUTED }, importNote) : null,
          editingIndex >= 0 ? renderEditor(presets[editingIndex], editingIndex) : null,
          sorting && presets.length > 1 ? h(SortableRows, {
            items: presets, itemKey: presetKey, itemLabel: (p, i) => p.name || String(i + 1),
            onMove: reorder, label: '画风预设顺序', className: 'dti-style-sort',
            renderRow(p, i, handle) {
              const name = p.name || '画风 ' + (i + 1)
              return h('div', { 'data-preset-sort': presetKey(p, i) }, handle,
                h('button', { type: 'button', className: 'dti-style-title', 'aria-label': '编辑 ' + name,
                  onClick: () => editPreset(presetKey(p, i)) }, name),
                String(p.id) === active ? h('span', { className: 'dti-pill' }, '使用中') : null)
            },
          }) : presets.length ? h(ProgressiveMasonry, { items: presets,
            render: entries => h(MasonryGrid, { pressure: true, className: 'dti-style-grid' }, entries.map(tile)) })
            : h('p', { className: 'dti-style-empty' }, '还没有画风预设。点「新增一套」开始。'),
          h('details', { className: 'dti-style-disclosure' },
            h('summary', null, '默认画风', settingChevron()),
            h('div', { className: 'dti-style-disclosure-body' },
              h('div', { className: 'dti-style-fields' },
                h('label', null, '默认画师串', h(PresetTextField, {
                  value: config.styleArtists || '', multiline: true, ariaLabel: '默认画师串',
                  style: ta('72px'), onCommit: value => save({ styleArtists: value }),
                })),
                h('label', null, '默认负面', h(PresetTextField, {
                  value: config.styleNegative || '', multiline: true, ariaLabel: '默认负面',
                  style: ta('72px'), onCommit: value => save({ styleNegative: value }),
                }))),
              h('button', { type: 'button', className: 'dti-secondary', onClick: () => save({ activePreset: '' }),
                disabled: !active }, '使用默认画风'))),
        )
    }

    function InlineStyleEditor({ config, save, styleId }) {
      const style = (config.stylePresets || []).find(item => item.id === styleId)
      const patch = change => save(({ stylePresets = [] }) => ({ stylePresets: stylePresets.map(item => item.id === styleId ? { ...item, ...change } : item) }))
      return h('div', { style: PROMPT_FIELDS, 'aria-label': '引用画风编辑' },
        style ? h(React.Fragment, null,
          h('strong', null, style.name),
          promptField('画风正面词', h(PresetTextField, { multiline: true, value: style.artist || '', style: promptArea(72), ariaLabel: '引用画风正面词', onCommit: artist => patch({ artist }) })),
          promptField('画风排除词', h(PresetTextField, { multiline: true, value: style.negative || '', style: promptArea(54), ariaLabel: '引用画风排除词', onCommit: negative => patch({ negative }) })),
          h('span', { style: STRUCTURE_MUTED }, '修改会保存到资料库，并用于其他引用这套画风的模板。'))
          : h('p', { style: STRUCTURE_MUTED }, '先在画风来源中选择资料库里的画风。'))
    }
