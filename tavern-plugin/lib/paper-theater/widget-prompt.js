// 纸上剧场小组件设计模块的提示词拼装、HTML 提取与静态体检（前后端共用纯 ESM）。

export const MATERIAL_FAMILIES = Object.freeze([
  {
    id: 'paper',
    label: '纸品 / 文档系',
    presets: [
      { key: 'vintage-cream', label: '旧棉纸' },
      { key: 'kraft-archive', label: '牛皮档案' },
      { key: 'antique-vellum', label: '羊皮古卷' },
      { key: 'modern-card', label: '现代白卡' },
      { key: 'midnight-foil', label: '暗夜烫金' }
    ]
  },
  {
    id: 'leather',
    label: '皮革 / 织物系',
    presets: [
      { key: 'veg-leather', label: '做旧植鞣皮' },
      { key: 'dark-patent', label: '深色漆皮' },
      { key: 'coarse-linen', label: '粗纹亚麻' },
      { key: 'crimson-velvet', label: '暗红丝绒' }
    ]
  },
  {
    id: 'metal',
    label: '金属 / 机械系',
    presets: [
      { key: 'aged-brass', label: '古旧黄铜' },
      { key: 'brushed-silver', label: '拉丝冷银' },
      { key: 'matte-iron', label: '哑光黑铁' },
      { key: 'gilded-enamel', label: '鎏金珐琅' },
      { key: 'modern-matte-black', label: '现代哑黑' }
    ]
  },
  {
    id: 'plastic',
    label: '塑料 / 玻璃 / 胶片系',
    presets: [
      { key: 'frosted-acrylic', label: '磨砂亚克力' },
      { key: 'gloss-laminate', label: '亮面塑封' },
      { key: 'vintage-film', label: '复古胶片' },
      { key: 'frosted-glass', label: '半透毛玻璃' }
    ]
  },
  {
    id: 'wood',
    label: '木石 / 东方器物系',
    presets: [
      { key: 'old-bamboo', label: '旧木牌竹简' },
      { key: 'lacquer-vermilion', label: '朱黑漆器' },
      { key: 'celadon-jade', label: '温润青玉' },
      { key: 'stone-rubbing', label: '拓印石刻' }
    ]
  },
  {
    id: 'electronic',
    label: '电子 / 发光介质系',
    presets: [
      { key: 'crt-amber', label: '琥珀 CRT' },
      { key: 'crt-green', label: '绿光 CRT' },
      { key: 'e-ink', label: '电子墨水屏' },
      { key: 'holo-blue', label: '冷蓝全息' },
      { key: 'cassette-shell', label: '复古磁带壳' }
    ]
  }
])

export const WIDGET_EMBLEM_PRESETS = Object.freeze({
  compass: '罗盘',
  star: '星芒',
  anchor: '海锚',
  wing: '羽翼',
  crown: '皇冠',
  seal: '圆章',
  gear: '齿轮',
  crest: '纹章',
  tern: '燕鸥',
  feather: '羽毛',
  wreath: '花环',
  none: '无'
})

export const DEFAULT_WIDGET_SPEC = Object.freeze({
  id: '',
  name: '黄铜罗盘',
  trigger: '罗盘',
  aliases: [],
  note: '角色查看方位、线索或进行探索抉择时使用。',
  morph: '黄铜罗盘',
  interaction: '拨动表盖卡扣 → 旋转表盘指针 → 锁定方位读数 → 合盖复原',
  fieldNames: ['地点', '方位读数', '备注线索'],
  minFields: 2,
  sample: ['雾港旧码头', '北偏东 32°', '指针在灯塔方向微微颤动'],
  skinPresets: [
    { key: 'aged-brass', label: '古旧黄铜' },
    { key: 'brushed-silver', label: '拉丝冷银' },
    { key: 'matte-iron', label: '哑光黑铁' },
    { key: 'celadon-jade', label: '温润青玉' },
    { key: 'modern-matte-black', label: '现代哑黑' }
  ],
  defaultSkin: 'aged-brass',
  defaultEmblem: 'compass',
  labels: {
    header: '航海仪器',
    stamp: '已校准',
    seal: '',
    subtitle: 'NO.'
  },
  textureSlots: [
    { key: 'body', label: '主体表面纹理', description: '正视黄铜外壳，细密拉丝沿边缘分布，中央为表盘留空' },
    { key: 'face', label: '正面盘面底图', description: '正视圆形表盘，外缘细刻度，中央与下部留白供指针和读数叠加' },
    { key: 'emblem', label: '徽章印记', description: '独立金属纹章，轮廓完整，边缘清晰，中央留白' }
  ],
  sampleTheme: '雾港夜航',
  extraRequirements: ''
})

export const MAX_WIDGET_HTML_BYTES = 1024 * 1024

// 工坊、工作台工具和独立插件只在发送请求前添加一次素材约束。
export function buildWidgetTexturePrompt(description, background = 'opaque') {
  const brief = String(description || '').trim()
  if (!brief) throw new Error('请输入有效的纹理生图提示词')
  const backing = background === 'transparent'
    ? 'Background: 只画指定部件，保留完整轮廓和干净的半透明边缘。轮廓外用真实透明通道，不画白底、棋盘格或外投影。'
    : background === 'auto'
      ? '按素材用途选择背景。独立部件保留透明轮廓，整面底纹铺满画幅。'
      : '使用不透明背景，底纹铺满画幅，边缘不留多余画框。'
  const prompt = [
    '为互动道具制作一张可复用的无字平面素材。按以下美术描述保留指定的材质、配色、构图和固定装饰。',
    brief,
    '正视、平展、无透视。只交付指定图层，不画展示场景、手、界面、水印、其他活动部件或动作中的光影。',
    '文字区按描述留白，保留细腻的低对比底纹，装饰避开排字区。不要绘制文字、数字、伪文字、占位符或排版辅助线。保留材质细节，避免满幅随机噪点。',
    backing
  ].join('\n')
  if (prompt.length > 32000) throw new Error('素材描述加上制图要求超过 32000 字符，请缩短描述')
  return prompt
}

function singleLine(v, maxLen = 200) {
  return String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen)
}

function cleanFieldText(v, maxLen = 240) {
  return String(v ?? '').replace(/[【】｜|\r\n]+/g, ' ').trim().slice(0, maxLen)
}

function safeKey(raw, fallback = 'slot') {
  const s = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32)
  return s || fallback
}

export function normalizeSkinPresets(raw) {
  const list = Array.isArray(raw) ? raw : DEFAULT_WIDGET_SPEC.skinPresets
  const out = []
  const seen = new Set()
  for (let i = 0; i < list.length && out.length < 12; i++) {
    const entry = list[i]
    let key = ''
    let label = ''
    let aliases = []
    if (typeof entry === 'string') {
      label = singleLine(entry, 32)
      key = safeKey(label, 'skin-' + (i + 1))
    } else if (entry && typeof entry === 'object') {
      label = singleLine(entry.label || entry.name || entry.key, 32)
      key = safeKey(entry.key || label, 'skin-' + (i + 1))
      if (Array.isArray(entry.aliases)) {
        aliases = [...new Set(entry.aliases.map(a => singleLine(a, 32)).filter(Boolean))]
      }
    }
    if (!label) continue
    let uniqueKey = key
    let suffix = 2
    while (seen.has(uniqueKey)) { uniqueKey = key.slice(0, 28) + '-' + suffix++ }
    seen.add(uniqueKey)
    const item = { key: uniqueKey, label }
    if (aliases.length) item.aliases = aliases
    out.push(item)
  }
  return out.length ? out : DEFAULT_WIDGET_SPEC.skinPresets.map(p => ({ ...p }))
}

export function normalizeTextureSlots(raw) {
  const list = Array.isArray(raw) ? raw : DEFAULT_WIDGET_SPEC.textureSlots
  const out = []
  const seen = new Set()
  for (let i = 0; i < list.length && out.length < 6; i++) {
    const entry = list[i]
    if (!entry || typeof entry !== 'object') continue
    const label = singleLine(entry.label || entry.name || entry.key, 32)
    let key = safeKey(entry.key || label, 'slot-' + (i + 1))
    if (!key) continue
    let uniqueKey = key
    let suffix = 2
    while (seen.has(uniqueKey)) { uniqueKey = key.slice(0, 28) + '-' + suffix++ }
    seen.add(uniqueKey)
    const slot = {
      key: uniqueKey,
      label: label || uniqueKey,
      description: singleLine(entry.description || '', 160)
    }
    if (entry.media && typeof entry.media === 'object' && typeof entry.media.digest === 'string') {
      slot.media = {
        digest: entry.media.digest,
        mime: String(entry.media.mime || 'image/png'),
        width: Number(entry.media.width) || 0,
        height: Number(entry.media.height) || 0
      }
    }
    if (entry.upload && typeof entry.upload === 'string') {
      slot.upload = entry.upload
    } else if (entry.clearMedia === true) {
      slot.clearMedia = true
    }
    out.push(slot)
  }
  return out
}

export function normalizeWidgetLabels(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const out = {}
  for (const key of ['header', 'stamp', 'seal', 'tape', 'sub', 'subtitle']) {
    if (src[key] !== undefined && src[key] !== null) {
      const val = singleLine(src[key], 48)
      if (val) out[key] = val
    }
  }
  return out
}

export function normalizeWidgetSpec(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const fieldNamesRaw = Array.isArray(src.fieldNames) ? src.fieldNames : DEFAULT_WIDGET_SPEC.fieldNames
  const fieldNames = fieldNamesRaw.map(f => cleanFieldText(f, 24)).filter(Boolean).slice(0, 6)
  const finalFields = fieldNames.length ? fieldNames : [...DEFAULT_WIDGET_SPEC.fieldNames]
  const minFields = Math.max(1, Math.min(finalFields.length, Number.isInteger(src.minFields) ? src.minFields : (Number(src.minFields) || Math.min(2, finalFields.length))))
  const sampleRaw = Array.isArray(src.sample) ? src.sample : []
  const sample = finalFields.map((name, idx) => {
    const val = cleanFieldText(sampleRaw[idx], 240)
    if (val) return val
    if (idx < minFields) return DEFAULT_WIDGET_SPEC.sample[idx] || ('示例' + name)
    return ''
  }).slice(0, finalFields.length)
  // 去掉末尾空可选值（保留必填位）
  while (sample.length > minFields && !sample[sample.length - 1]) sample.pop()

  const skinPresets = normalizeSkinPresets(src.skinPresets)
  const rawDefaultSkin = singleLine(src.defaultSkin, 32)
  const defaultSkin = skinPresets.some(p => p.key === rawDefaultSkin)
    ? rawDefaultSkin
    : (skinPresets.find(p => p.label === rawDefaultSkin)?.key || skinPresets[0].key)

  const rawEmblem = singleLine(src.defaultEmblem, 24)
  const defaultEmblem = Object.hasOwn(WIDGET_EMBLEM_PRESETS, rawEmblem) ? rawEmblem : 'none'

  const name = cleanFieldText(src.name, 48) || DEFAULT_WIDGET_SPEC.name
  const trigger = cleanFieldText(src.trigger, 24) || name.slice(0, 12)
  const aliases = [...new Set((Array.isArray(src.aliases) ? src.aliases : []).map(a => cleanFieldText(a, 24)).filter(a => a && a !== trigger))]

  return {
    id: typeof src.id === 'string' ? src.id.trim() : '',
    name,
    trigger,
    aliases,
    note: singleLine(src.note, 200),
    morph: singleLine(src.morph, 120) || name,
    interaction: singleLine(src.interaction, 240) || DEFAULT_WIDGET_SPEC.interaction,
    fieldNames: finalFields,
    minFields,
    sample,
    skinPresets,
    defaultSkin,
    defaultEmblem,
    labels: normalizeWidgetLabels(src.labels),
    textureSlots: normalizeTextureSlots(src.textureSlots),
    sampleTheme: singleLine(src.sampleTheme, 80) || DEFAULT_WIDGET_SPEC.sampleTheme,
    extraRequirements: String(src.extraRequirements ?? '').trim().slice(0, 2000)
  }
}

const drawingGuidance = `根据用户想要的外观、动作和已有素材，逐个部件判断用生图、程序绘制还是直接复用。可以全用程序，也可以混合制作。考虑哪些细节值得保留、哪些位置必须精确、哪些内容会变化。例如浮雕表盖可以用整张透明图，由程序控制翻转。刻度、指针和可改文字可由程序精确绘制或排版。`

const performanceRequirements = `### 部件绘制与适配

${drawingGuidance}
按部件的实际轮廓和转轴对齐图层，图片、程序图形与触控热区共用坐标变换。检查不同宽度和拖动中途的接缝与触点。

### 性能与集成（硬性要求）

保留物理骨架、表面材质、任意剧情文字三层解耦，精美实物质感、4～5 套材质、可选纹理、五态、离线单 HTML 和现有宿主接口。示例仅作数据。先在 HTML 注释中写出初始化、静止、动画、拖拽、离屏各阶段的工作、触发条件、像素与耗时预算、缓存失效和释放时机。

1. **制作期预制固定美术，运行时只排字和互动。** 用压缩的无字底图、透明部件或静态矢量图交付纸纤维、磨损、雕花和固定阴影。裁掉多余透明边并记回原位置，共用相同素材。保留原始精度、细线、透明边缘和物理细节。首次打开、滚动回看、换字和首次互动都禁止现场生成固定美术，包括放进 Worker 延后生成。只解码当前状态所需素材。
   - 比较无损 WebP 和 PNG，对不透明连续色调图再试高质量 WebP 或 JPEG。检查明暗背景上的细线、齿孔、透明边和拖拽中间帧，选通过画质检查且字节最少的版本。单文件 HTML 上限 1 MiB，单张上传图上限 8 MiB。大图放在纹理槽位，避免按皮肤或实例重复内嵌。
   - 在原图坐标中标明 fields 和 skin.labels 的排字框、对齐、裁切和揭示时机。文字随所属部件运动，隐藏线索不得出现在封面。用两组不同正文验证固定图一致、可见文字各自正确。
2. **沿用 window.mountComponent(root, props)，返回 update(nextProps) 与 dispose()。** 宿主提供可选 props.frames，读取 frames.visible，用 frames.onVisibility(fn) 订阅变化并保存其返回的退订函数。仅有真实变化时用 frames.requestAnimationFrame(fn) 排一帧，用 frames.cancelAnimationFrame(id) 撤销。每实例最多一个待绘回调。旧宿主和独立 Demo 缺少此能力时用轻量共享适配器。离屏、后台或折叠即取消动画和排队，保存逻辑状态，恢复只画当前状态。静止时无持续 RAF、计时器或绘制，时钟只在可见且读数变化时低频更新。禁止自建永久循环、每卡 Worker 或成批观察器。
3. **分开缓存底图和排版。** 固定图按素材版本和尺寸档共享，不含剧情字段。文字按所属部件、内容、字体和排版宽度缓存，实例状态独立。update 仅重做变更部分。按宿主提供的 frames.maxPixels（若有，为单层建议上限）、DPR 和面积分档，ResizeObserver 合并通知，避免一像素抖动触发重制。另设总像素和字节预算，引用计数或 LRU 淘汰闲置项。RGBA 每像素 4 字节只是下限，计入中间板、双缓冲、ImageBitmap 和 GPU 副本。优先保障文字、当前操作和最终画面。禁止复制全图库或同时解码所有皮肤。
4. **阅读时直接显示当前状态的成图和可选中文字。** 首次操作需要变形时才合成相关部件。滚动和换肤保留可用画面，缺图时用内置静态样式保留文字与操作。缩略图和互动首帧共用相同数据与失效规则。尺寸、状态、主题、纹理或版本变化时取消或丢弃过期结果。手势开始只读一次布局，pointermove 仅记录最新输入并请求帧，合并同帧事件，优先当前触点，非热区允许阅读滚动。完成后才调用 onStateChange。plain 只输出可复制文字，零画布。dispose 取消帧、计时器、后台任务，解除监听和观察，关闭位图并释放缓冲。
5. **交付可复测的诊断入口。** 独立 Demo 默认 390px，另测 320/680px。真实宿主用至少 40 张混合卡，含多种物理形态、排版和新组件。同设备、DPR、降速、轨迹和数量至少跑三轮，测冷启动、首次显示、解码、桌面内层滚动区快速下拉再回顶、触控拖拽、反复挂卸、快速换肤、纹理失败、reducedMotion 和 plain。用两组不同剧情验证底图复用和排字更新。报告固定美术生成次数（应为零）、可见完整率、滚动与拖拽的 P50/P95 帧间隔和 FPS、超过 50ms 的长任务、常驻画布数与像素、内存、离屏及静止 RAF 和 Worker 任务数。核对文字、状态、触摸、缩略图和释放。以 60 FPS、P95 接近 16.7ms 为目标，区分真机和模拟，未测项明确标注，未达标定位瓶颈并复测。不得隐藏可见卡片、缩短交互或简化基准。`

export function buildWidgetDesignPrompt(rawSpec) {
  const spec = normalizeWidgetSpec(rawSpec)
  const fieldSyntaxCols = spec.fieldNames.map((n, i) => i >= spec.minFields ? `${n}(可选)` : n)
  const syntaxLine = `【${[spec.trigger, ...fieldSyntaxCols].join('｜')}】`
  const skinSummary = spec.skinPresets.map(p => `${p.label}（\`${p.key}\`）`).join(' / ')
  const slotSummary = spec.textureSlots.length
    ? spec.textureSlots.map(s => `\`${s.key}\`（${s.label}${s.description ? '：' + s.description : ''}）`).join('、')
    : '无外部纹理槽位，使用内置静态素材'
  const extraBlock = spec.extraRequirements
    ? `\n- **补充要求**：${spec.extraRequirements}`
    : ''

  return `# 纸上剧场 · 通用物理互动道具组件 Demo HTML 生成提示词

你是一名资深前端图形与交互工程师，正在为「DSH Tavern · 纸上剧场」设计一款**通用物理互动道具组件**的独立单文件 Demo HTML。

## 本次要制作的组件需求

- **组件类型与物理形态**：${spec.morph}
- **核心物理交互**：${spec.interaction}
- **LLM 触发字段（位置字段）**：\`${syntaxLine}\`（触发词：\`${spec.trigger}\`，默认示例：\`【${[spec.trigger, ...spec.sample].join('｜')}】\`）
- **适用材质预设（${spec.skinPresets.length} 套贴合本道具的风格）**：${skinSummary}
- **表面纹理槽位（${spec.textureSlots.length} 个平面图槽位）**：${slotSummary}
- **默认示例题材（仅用于默认预览数据，绝不写死在组件代码中）**：${spec.sampleTheme}${extraBlock}

---

## 一、核心架构要求：严格三层解耦

必须将组件清晰拆分为 **「物理交互骨架 × 表面材质与纹理 × 剧情字段数据」** 三层，**严禁将任何特定世界观、人名、地名、机构名或固定全文硬编码进渲染逻辑**：

### 1. 物理交互骨架层（通用、与题材无关）

- 按阅读和操作分配工作，保留完整物理反馈。
  - **阅读阶段**直接显示当前状态的预制图与动态文字。需要变形时才将参与动作的图层和对应文字合成局部纹理。
  - **交互阶段**：通过真实物理反馈呈现器物手感（如折纸/翻页弯曲、撕裂、抽拉阻尼、旋转/拨动卡顿感、翻面透视、暗房显影、按压回弹、随视角/拖拽移动的材质高光与阴影）。
- 支持**完整五态**：初始态、拖拽/操作中、完成态、已读重开态、纯文本/减少动效降级态。
- 交互同时支持 **鼠标/触控拖拽、点击快捷触发、键盘操作（\`Enter\`/\`Space\`/方向键/\`Escape\` 复原）**，并提供语义化 ARIA 标签。

### 2. 统一表面材质与纹理层（\`SurfaceSkin\`，供 LLM 生成时实时换皮）

组件必须接受统一的 \`skin\` 对象，并同时支持**预制材质切换**与**外部平面纹理覆盖**：

- **内置材质预设（\`skin.preset\`）**：必须实现上述全部 ${spec.skinPresets.length} 套材质预设（离线可用，允许复用内置静态矢量图和纹理），支持中文名与英文键名匹配，未命中时优雅回退到最接近预设。
  - 每套材质保留真实纹理与光影差异。固定纤维、拉丝、缝线等随素材交付，随视角变化的高光和投影由互动层控制。
- **通用内置矢量徽章/印记库**（通过 \`skin.emblem\` 切换，默认自适应或设为 \`none\`）：
  \`compass\`（罗盘）、\`star\`（星芒）、\`anchor\`（海锚）、\`wing\`（羽翼）、\`crown\`（皇冠）、\`seal\`（圆章）、\`gear\`（齿轮/几何）、\`crest\`（纹章）、\`none\`（无）。
- **可由 LLM 动态覆写的器物文字标签**（全部走 \`skin.labels\`，有通用中性默认值，绝不硬编码特定故事名词）：
  如 \`header\`（机构/发行方/抬头）、\`stamp\`（印章/状态字样）、\`seal\`（封条/警示文字）、\`subtitle\`（编号前缀/副标）等。
- **标准平面纹理槽位（\`textures\`）**：
  - 允许传入任意干净的平面图片（\`HTMLImageElement\` / \`ImageBitmap\` / Data URL / Blob URL）覆盖槽位：${slotSummary}。
  - 以部件的原图坐标约定排字框、对齐方式、遮挡顺序与变形锚点。把 fields 和 skin.labels 排在无字底图与前景印记之间，文字跟随所属部件裁切、撕裂、弯折。换字只重排受影响区域。缺图时回退到内置静态样式。

### 3. 剧情字段与动态排版层（适配 LLM 任意输出）

- **兼容纸上剧场行内语法**：演示页需内置极简解析器，支持从单行文本解析：
  \`【${spec.trigger}｜${spec.fieldNames.join('｜')}｜风格=…｜抬头=…｜印章=…｜封条=…｜徽章=…】\`
  （尾部 \`键=值\` 全部可选且顺序无关，未写时沿用默认材质；也支持半角 \`|\`；未命中预设表但传入合法风格关键词时优雅回退到最接近预设）。
- **禁止硬编码字库或固定换行**：
  - 严禁手写矢量笔画表拼汉字（换字必缺字）。
  - 严禁依赖手工断行符或固定字数排版。
  - 所有中英文与标点必须通过真实宽度测量（Canvas \`measureText\` 自动折行，或静止态使用可选中的 DOM 文字层）实现**任意长度自动换行**；长正文自动分页或优雅展开/滚动，空可选字段自动隐藏对应元素。
- **纯文本降级**：当传入 \`plain: true\` 时，不渲染 Canvas，直接按阅读顺序输出语义化、可复制的纯文本内容。

---

## 二、宿主集成与移动端硬约束

1. **零外部依赖、单文件可运行**：不引入任何外部 CDN 脚本、样式或网络字体，单 \`.html\` 文件离线可开。
2. **组件本体与演示外框严格隔离（兼顾宿主受限 iframe 桥接）**：
   - 组件本体封装为独立的 \`mountComponent(root, initialProps) -> { update(nextProps), dispose() }\`，**并同步挂载到 \`window.mountComponent = mountComponent\`**。
   - **宿主桥接约定**：初始化独立预览沙盒/控制台时必须判断 \`if (!window.__PAPER_HOST_BRIDGE__)\`——当纸上剧场正文在受限 iframe 中运行本文件时，宿主会提前注入 \`window.__PAPER_HOST_BRIDGE__ = true\` 并直接调用 \`window.mountComponent(root, props)\`，因此桥接模式下不得渲染测试控制台和演示外框。
   - 统一输入契约：
     \`\`\`ts
     {
       fields: string[],
       skin: {
         preset?: string,                // 当前组件支持的材质预设名（支持中文别名或英文键）
         emblem?: string,                // 徽章标识或 'none'
         labels?: Record<string, string> // header / stamp / seal / subtitle 等
       },
       textures?: Record<string, string | HTMLImageElement | null>,
       state?: Record<string, any>,
       mode?: 'book' | 'quiet' | 'stream',
       dark?: boolean,
       reducedMotion?: boolean,
       plain?: boolean,
       onStateChange?: (nextState) => void // 仅在用户完成交互时上报，禁止在组件内直接读写 localStorage
     }
     \`\`\`
3. **手机端触摸与手势隔离**：
   - 适配 \`320px ~ 680px\` 宽度，\`ResizeObserver\` 响应式重排，禁止横向溢出。
   - 仅在命中拖拽/拨动热区时调用 \`preventDefault()\` 与 \`setPointerCapture\`，非交互区保持 \`touch-action: pan-y\`（不拦截阅读器滚动与翻页）。
   - 遵循 \`reducedMotion\`（及 \`prefers-reduced-motion: reduce\`）：开启时跳过复杂过渡动画，点击即直达目标状态。
   - 自适应 \`book\`（亮/暗）、\`quiet\`（夜读深灰）、\`stream\`（清透连读）三种背景环境，阴影和轮廓在明暗底色下均有层次感。

---

${performanceRequirements}

---

## 三、独立预览沙盒（仅在 \`!window.__PAPER_HOST_BRIDGE__\` 时挂载）

在组件下方提供一个简洁的**测试控制台**（明确注释为“仅独立预览使用，不属组件本体”）：

1. **模拟 LLM 标记输入框**：可直接编辑 \`${syntaxLine}\`（带可选 \`风格=\`/\`抬头=\` 等）实时驱动组件重绘，并提供 3 个不同题材/材质的一键切换示例。
2. **快捷材质与徽章切换**：一键切换本组件的全部内置材质预设与矢量徽章。
3. **表面纹理槽位上传**：为每个纹理槽位提供 \`<input type="file" accept="image/*">\` 上传按钮与“清除并恢复内置素材”按钮，验证任意平面图叠加材质高光/磨损/形变后的贴合效果。
4. **环境与降级开关**：切换 390px 手机窄屏 / 宽屏、明暗主题（书卷/夜读/连读）、减少动效（\`reducedMotion\`）、纯文本模式（\`plain\`），以及一键重置状态。

---

## 四、输出要求

- 直接输出完整可运行的单个 \`.html\` 代码（放在 \`\`\`html 代码块中，不省略实现、不用 \`// ...\` 占位）。
- 代码注释使用简体中文，模块化分节（预制素材与皮肤 → 动态排版 → 按需合成 → 物理交互引擎 → \`mountComponent\` 导出 → 独立预览沙盒）。
- 代码后简要列出：支持的字段语法、内置材质预设清单、暴露的纹理槽位、以及可触发的状态变更事件。`
}

export function buildWidgetIteratePrompt(rawSpec, currentHtml, instruction) {
  const spec = normalizeWidgetSpec(rawSpec)
  const skinSummary = spec.skinPresets.map(p => `${p.label}(${p.key})`).join('、')
  const slotSummary = spec.textureSlots.map(s => `${s.key}(${s.label}${s.description ? '，' + s.description : ''})`).join('、') || '无'
  return `你正在迭代优化「DSH Tavern · 纸上剧场」的自定义物理互动小组件 Demo HTML。

## 当前组件规范摘要
- 名称 / 触发词：${spec.name} / \`${spec.trigger}\`
- 物理形态：${spec.morph}
- 核心交互：${spec.interaction}
- 字段：${spec.fieldNames.join('｜')}（最少 ${spec.minFields} 个）
- 材质预设：${skinSummary}
- 纹理槽位：${slotSummary}

## 本次修改要求
${String(instruction || '').trim()}

## 硬约束（务必保留）
1. 零外部依赖，单文件可离线运行，严禁任何外部 CDN/字体链接。
2. 保留 \`window.mountComponent = mountComponent\` 导出及 \`if (!window.__PAPER_HOST_BRIDGE__)\` 判断（桥接模式下不渲染独立控制台）。
3. 保留完整 \`onStateChange\`、\`reducedMotion\`、\`plain\`、\`ResizeObserver\` 与 \`textures\` 支持，禁止在组件本体内读写 \`localStorage\`。
4. 直接输出修改后的完整 \`.html\` 文件（放在 \`\`\`html 代码块中，禁止省略或使用 \`// ...\` 占位）。

${performanceRequirements}

## 当前 HTML
\`\`\`html
${String(currentHtml || '')}
\`\`\``
}

export function buildWidgetSpecAssistPrompt(idea) {
  const familyList = MATERIAL_FAMILIES.map(f => `${f.label}：${f.presets.map(p => `${p.label}(${p.key})`).join('/')}`).join('\n')
  return `你是「DSH Tavern · 纸上剧场」的小组件策划助手。请根据用户的一句话想法，补全一份适合生成通用物理互动道具组件的 JSON 需求配置。

严禁将具体人名、地名、机构名硬编码为组件通用名或标签（只可放在 sample 和 sampleTheme 预览示例里）。
材质预设请按道具物理形态从以下材质族选取或自行设计 4~5 套贴合的预设（格式为 {"key":"英文短横线键","label":"中文名"}）：
${familyList}

${drawingGuidance}
只为需要生成或替换的底图和部件分配 textureSlots，最多 6 个。每个 description 描述一张预制无字素材，包含构图、固定细节、留白和边缘要求。可改文字由 fields 和 labels 提供。
可用徽章键：${Object.keys(WIDGET_EMBLEM_PRESETS).join(', ')}

请只输出严格合法的 JSON 对象（不要附加解释文字），字段结构如下：
{
  "name": "组件中文名称（2~8字）",
  "trigger": "简洁触发词（2~6字）",
  "morph": "组件类型与物理形态",
  "interaction": "核心物理交互步骤（用 → 连接）",
  "fieldNames": ["字段1", "字段2", "字段3"],
  "minFields": 2,
  "sample": ["示例1", "示例2", "示例3"],
  "skinPresets": [
    { "key": "preset-key", "label": "预设中文名" }
  ],
  "defaultSkin": "第一个预设的 key",
  "defaultEmblem": "徽章键或 none",
  "labels": {
    "header": "中性抬头",
    "stamp": "中性印章字样",
    "seal": "",
    "subtitle": "NO."
  },
  "textureSlots": [
    { "key": "body", "label": "主体无字底图", "description": "画幅比例、材质、固定装饰和排字留白位置，不含示例文字" }
  ],
  "sampleTheme": "默认示例题材",
  "note": "给剧情模型的一行使用说明"
}

用户想法：${String(idea || '').trim()}`
}

export function extractHtmlFromModelReply(text) {
  const raw = String(text ?? '')
  if (!raw.trim()) return { html: '', truncated: false }

  const fenced = raw.match(/```(?:html|htm)?\s*\r?\n([\s\S]*?)```/i)
  if (fenced && /<html|<!doctype/i.test(fenced[1])) {
    const html = fenced[1].trim()
    return { html, truncated: !/<\/html\s*>/i.test(html) }
  }

  // 若代码块未闭合（常见于长输出被截断），提取其后内容并标记 truncated
  const openFence = raw.match(/```(?:html|htm)?\s*\r?\n([\s\S]+)$/i)
  if (openFence && /<html|<!doctype/i.test(openFence[1])) {
    const html = openFence[1].trim()
    return { html, truncated: !/<\/html\s*>/i.test(html) }
  }

  const startIdx = raw.search(/<!doctype\s+html|<html[\s>]/i)
  if (startIdx >= 0) {
    const endMatch = raw.slice(startIdx).match(/<\/html\s*>/i)
    if (endMatch) {
      const html = raw.slice(startIdx, startIdx + endMatch.index + endMatch[0].length).trim()
      return { html, truncated: false }
    }
    return { html: raw.slice(startIdx).trim(), truncated: true }
  }

  return { html: '', truncated: false }
}

export function auditWidgetHtml(html, _spec) {
  const source = String(html ?? '')
  const bytes = typeof TextEncoder === 'function'
    ? new TextEncoder().encode(source).byteLength
    : source.length
  const checks = []
  const add = (id, ok, level, message) => checks.push({ id, ok, level, message })

  const hasContent = source.trim().length > 0
  add('non-empty', hasContent, 'error', hasContent ? '已包含 HTML 内容' : '尚未提供 HTML 内容')

  const hasHtmlOpen = /<html[\s>]/i.test(source)
  const hasHtmlClose = /<\/html\s*>/i.test(source)
  add('html-structure', hasHtmlOpen && hasHtmlClose, 'error',
    hasHtmlOpen && hasHtmlClose ? 'HTML 文档结构完整（含 <html> 与 </html>）'
      : !hasHtmlOpen ? '缺少 <html> 根标签'
        : '缺少 </html> 闭合标签（可能输出被截断）')

  const sizeOk = bytes <= MAX_WIDGET_HTML_BYTES
  add('size-limit', sizeOk, 'error',
    sizeOk ? `体积 ${(bytes / 1024).toFixed(1)} KiB（限制 1 MiB）`
      : `体积 ${(bytes / 1024).toFixed(1)} KiB 超过 1 MiB 上限`)

  const externalPatterns = [
    /<script[^>]+src\s*=\s*["']?https?:\/\//i,
    /<link[^>]+href\s*=\s*["']?https?:\/\//i,
    /@import\s+(?:url\()?["']?https?:\/\//i
  ]
  const hasExternal = externalPatterns.some(re => re.test(source))
  add('no-external-cdn', !hasExternal, 'error',
    hasExternal ? '检测到外部 HTTP(S) 脚本、样式表或字体引用，须改为零外部依赖离线单文件'
      : '未检测到外部 CDN 或网络字体引用')

  const hasMountExport = /window\.mountComponent\s*=|function\s+mountComponent\s*\(|(?:const|let|var)\s+mountComponent\s*=/.test(source)
  add('mount-component', hasMountExport, 'error',
    hasMountExport ? '已检测到 mountComponent 导出'
      : '缺少 mountComponent 函数或 window.mountComponent 挂载，宿主无法在正文沙盒中驱动组件')

  const hasBridgeGuard = /__PAPER_HOST_BRIDGE__/.test(source)
  add('bridge-guard', hasBridgeGuard, 'warn',
    hasBridgeGuard ? '已支持 __PAPER_HOST_BRIDGE__ 宿主无外框挂载约定'
      : '建议加入 if (!window.__PAPER_HOST_BRIDGE__) 判断，避免独立预览控制台出现在正文中')

  const contractHints = [
    ['onStateChange', '状态上报（onStateChange）'],
    ['reducedMotion', '减少动效降级（reducedMotion）'],
    ['plain', '纯文本降级（plain）'],
    ['ResizeObserver', '响应式重排（ResizeObserver）'],
    ['textures', '外部纹理槽位（textures）']
  ]
  for (const [token, label] of contractHints) {
    const present = source.includes(token)
    add('contract-' + token, present, 'info',
      present ? `检测到 ${label}` : `未检测到 ${label}`)
  }

  const ok = hasContent && checks.every(c => c.level !== 'error' || c.ok)
  return { ok, bytes, checks }
}
