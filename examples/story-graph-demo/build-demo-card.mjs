import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as zlib from 'node:zlib'
import { writeDshCard } from '../../tavern-plugin/lib/domain/dsh-card-export.js'
import { STORY_GRAPH_ASSET_PREFIX, parseAndValidateStoryGraph } from '../../tavern-plugin/lib/domain/story-graph.js'
import { openZipFile } from '../../tavern-plugin/lib/domain/zip-file.js'
import { readCardArchive } from '../../tavern-plugin/lib/domain/card-archive.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUTPUT = path.join(__dirname, 'mist-manor-story-graph.dshcard')

// Generate a clean minimal valid PNG cover (256x320 dark atmospheric slate gradient)
function makeCoverPng(width = 256, height = 320) {
  function chunk(type, data) {
    const buf = Buffer.alloc(12 + data.length)
    buf.writeUInt32BE(data.length, 0)
    buf.write(type, 4, 4, 'ascii')
    data.copy(buf, 8)
    buf.writeUInt32BE(zlib.crc32(buf.subarray(4, 8 + data.length)) >>> 0, 8 + data.length)
    return buf
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3)
    raw[row] = 0
    for (let x = 0; x < width; x++) {
      const i = row + 1 + x * 3
      const t = y / height
      const glow = Math.max(0, 1 - Math.hypot((x - width * 0.5) / 110, (y - height * 0.36) / 110))
      raw[i] = Math.min(255, Math.round(24 + t * 18 + glow * 115))
      raw[i + 1] = Math.min(255, Math.round(30 + t * 20 + glow * 64))
      raw[i + 2] = Math.min(255, Math.round(44 + t * 24 + glow * 42))
    }
  }
  const idat = zlib.deflateSync(raw)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function makeWorldBook(name, entries) {
  const out = {}
  entries.forEach((e, idx) => {
    out[idx] = {
      uid: idx,
      key: e.keys || [],
      keysecondary: [],
      comment: e.title,
      content: e.content,
      constant: Boolean(e.constant),
      selective: false,
      order: e.order ?? (100 + idx),
      position: e.position ?? 0,
      disable: false,
      displayIndex: idx
    }
  })
  return { name, entries: out }
}

const graph = {
  schemaVersion: 1,
  id: 'mist-manor-v1',
  title: '雾庄疑云（剧情图示例）',
  entryNodeId: 's1_arrival',
  globalWorldbooks: ['worldbooks/global.json'],
  gateGuidance: '必须以正文中已经发生的明确行动、对话或玩家本轮明确做出的决定为准；单纯内心猜想或寒暄不算成立。',
  nodes: [
    {
      id: 's1_arrival',
      title: '阶段一：雨夜入庄',
      worldbook: 'worldbooks/s1-arrival.json',
      entry: { mode: 'all', conditions: [] },
      next: ['s2a_study', 's2b_confess']
    },
    {
      id: 's2a_study',
      title: '阶段二A：潜入西翼书房',
      worldbook: 'worldbooks/s2a-study.json',
      entry: {
        mode: 'all',
        conditions: [
          { id: 'know_study', text: '玩家得知西翼书房上锁且被禁止入内' },
          { id: 'enter_study', text: '玩家采取实际行动潜入或强行进入西翼书房区域' }
        ]
      },
      next: ['s3_confront']
    },
    {
      id: 's2b_confess',
      title: '阶段二B：管家的坦白',
      worldbook: 'worldbooks/s2b-confess.json',
      entry: {
        mode: 'any',
        conditions: [
          { id: 'confess', text: '女管家沈清辞被说服或情绪动摇，主动向玩家吐露老庄主失踪的隐情' }
        ]
      },
      next: ['s3_confront']
    },
    {
      id: 's3_confront',
      title: '阶段三：密室对质',
      worldbook: 'worldbooks/s3-confront.json',
      entry: {
        mode: 'any',
        conditions: [
          { id: 'confront', text: '玩家带着关键证据或真相来到大厅/密室，与沈清辞正式摊牌对质' }
        ]
      },
      next: []
    }
  ]
}

const worldbooks = {
  'worldbooks/global.json': makeWorldBook('雾庄·全局设定', [
    {
      title: '雾庄世界观与人物底色',
      constant: true,
      content: [
        '【背景】雾庄坐落在终年弥漫海雾的断崖之上，暴雨冲断了唯一的石桥，今夜无人能离开。',
        '【主要角色】沈清辞，二十八岁，雾庄女管家。举止克制、礼数周全、心思极深，说话总是点到为止，习惯在紧张时轻轻摩挲左手无名指上的银戒。',
        '【文风要求】克制、有画面感、悬疑氛围浓厚，注重微表情、雨声与光影细节；不替玩家做决定。'
      ].join('\n')
    },
    {
      title: '[mvu_update]',
      content: [
        '全局 MVU 更新规则：',
        '- 角色.沈清辞信任度：根据玩家言行令其安心或起疑，单轮变化 -15 到 +15。',
        '- 全局.当前时间：随剧情推进更新为合理时段（如“21:30 暴雨夜”）。'
      ].join('\n')
    }
  ]),
  'worldbooks/s1-arrival.json': makeWorldBook('阶段一：雨夜入庄', [
    {
      title: '阶段一大纲（前台指引）',
      constant: true,
      content: [
        '【当前阶段】阶段一：雨夜入庄。',
        '【局面】玩家作为受老庄主生前书信邀请的侦探刚刚抵达雾庄大厅。沈清辞热情接待并安排晚茶，宣称老庄主“突发旧疾正在休养，不便见客”。',
        '【沈清辞本阶段动机】稳住玩家在大厅和客房活动，绝不让玩家靠近二楼西翼书房；试探玩家究竟知道多少内情。',
        '【可自然流露的线索】她无意间会强调“西翼书房年久失修已经落锁，请务必不要前往”；若玩家细心观察，会发现她腰间铜钥匙串上少了一把经常摩挲的钥匙。',
        '【禁区】本阶段绝不主动剧透老庄主已遇害或遗嘱被调包的真相。'
      ].join('\n')
    },
    {
      title: '大厅细节与铜钥匙',
      keys: ['钥匙', '壁炉', '大厅', '老庄主', '书信'],
      content: '壁炉上方挂着老庄主三年前的油画，画框左下角有一道新鲜的划痕。沈清辞围裙口袋里偶尔传出金属轻碰的声响。'
    },
    {
      title: '[mvu_update]',
      content: '阶段一规则：若玩家注意到西翼书房禁令或提出尖锐试探，可小幅调整 角色.沈清辞信任度。'
    }
  ]),
  'worldbooks/s2a-study.json': makeWorldBook('阶段二A：潜入西翼书房', [
    {
      title: '阶段二A大纲（前台指引）',
      constant: true,
      content: [
        '【当前阶段】阶段二A：潜入西翼书房。',
        '【局面】玩家已绕开或突破限制进入二楼西翼书房。空气里残留着未散尽的雪松木灰味与淡淡的铁锈气息，窗外雷电交加。',
        '【关键发现】书桌抽屉暗格里藏着半张烧焦的遗嘱副本与一把黄铜密室钥匙；壁橱后方有通往地下密室的暗门痕迹。',
        '【张力】走廊外随时可能响起沈清辞提着煤油灯巡夜的脚步声，玩家需要在暴露前搜集到足够证据。'
      ].join('\n')
    },
    {
      title: '书桌暗格与烧焦遗嘱',
      keys: ['书桌', '抽屉', '暗格', '遗嘱', '灰烬', '搜查'],
      content: '书桌左侧第三格抽屉底部有可按压的活板，里面藏着半页烧焦的遗嘱——隐约可见受益人并非沈清辞，而是“唯一的外姓继承人”，落款日期正是三天前。'
    },
    {
      title: '[initvar]',
      content: [
        '西翼书房:',
        '  警戒值: [20, "0-100，达到100会被沈清辞当场撞见"]',
        '  已发现烧焦遗嘱: false',
        '  已找到暗门机关: false',
        '  $meta:',
        '    limits:',
        '      警戒值: { min: 0, max: 100, integer: true, clamp: true }'
      ].join('\n')
    },
    {
      title: '[mvu_update]',
      content: [
        '阶段二A规则：',
        '- 西翼书房.警戒值：玩家翻找发出声响或逗留过久则上升 +10~+25；小心掩饰痕迹可 -5。',
        '- 西翼书房.已发现烧焦遗嘱 / 已找到暗门机关：正文明确发现时设为 true。'
      ].join('\n')
    }
  ]),
  'worldbooks/s2b-confess.json': makeWorldBook('阶段二B：管家的坦白', [
    {
      title: '阶段二B大纲（前台指引）',
      constant: true,
      content: [
        '【当前阶段】阶段二B：管家的坦白。',
        '【局面】沈清辞卸下部分防备，在壁炉火光前低声吐露：三天前有人冒充律师造访雾庄，当晚老庄主便离奇失踪，她锁住西翼书房是为了保护现场不被真正的凶手破坏。',
        '【隐瞒与保留】她依然隐瞒了自己曾藏起遗嘱原件的事实，只在玩家表现出足够洞察力时才会交付地下密室钥匙。'
      ].join('\n')
    },
    {
      title: '[initvar]',
      content: [
        '管家坦白:',
        '  坦白进度: [1, "1-3，表示沈清辞说出了多少隐情"]',
        '  已交出密室钥匙: false',
        '  $meta:',
        '    limits:',
        '      坦白进度: { min: 1, max: 3, integer: true, clamp: true }'
      ].join('\n')
    },
    {
      title: '[mvu_update]',
      content: '阶段二B规则：随深入追问推进 管家坦白.坦白进度；沈清辞交出钥匙时将 管家坦白.已交出密室钥匙 设为 true。'
    }
  ]),
  'worldbooks/s3-confront.json': makeWorldBook('阶段三：密室对质', [
    {
      title: '阶段三大纲（前台指引）',
      constant: true,
      content: [
        '【当前阶段】阶段三：密室对质（终局）。',
        '【局面】一切遮掩彻底撕开，玩家与沈清辞在雷雨轰鸣中正面摊牌。旧遗嘱、密室暗门与老庄主的真正去向都将在此揭晓。',
        '【演出方向】情绪张力拉满，根据玩家此前累积的信任度、证据与选择，自然收束出和解合作、揭穿定罪或暗夜逃离等不同结局。'
      ].join('\n')
    },
    {
      title: '[initvar]',
      content: [
        '终局对质:',
        '  心理防线: [60, "0-100，归零则沈清辞彻底吐露全部真相"]',
        '  结局倾向: "未定"',
        '  $meta:',
        '    limits:',
        '      心理防线: { min: 0, max: 100, integer: true, clamp: true }'
      ].join('\n')
    },
    {
      title: '[mvu_update]',
      content: '阶段三规则：玩家每提出一条致命逻辑或铁证，终局对质.心理防线 下降 15~30；局势明朗时更新 终局对质.结局倾向。'
    }
  ])
}

parseAndValidateStoryGraph(graph)

const firstMes = `暴雨拍打着雾庄高耸的彩绘玻璃窗，铁门在你身后沉重地合拢。

玄关昏黄的壁灯下，一名身着墨色长裙的女子早已执伞候在台阶旁。她微微欠身，声音清冽得像雨夜里的冰水：

“您就是老爷生前致信邀请的侦探吧？我是管家沈清辞。桥已经让山洪冲断了，今夜委屈您在庄里歇脚。”

她引着你步入温暖却寂静得过分的大厅，壁炉里的松木噼啪作响。倒好红茶后，她垂眸整理袖口，语气平静得听不出波澜：

“老爷前两日旧疾复发，医生叮嘱切忌打扰，今晚怕是没法见您。另外——二楼西翼的书房年久失修，早就落了锁，还请您夜里千万别往那边走。”

<initvar>
全局:
  当前时间: "21:15 暴雨夜"
角色:
  沈清辞信任度: [50, "0-100，反映沈清辞对你的戒备与信任"]
  $meta:
    limits:
      沈清辞信任度: { min: 0, max: 100, integer: true, clamp: true }
</initvar>`

const card = {
  spec: 'chara_card_v3',
  spec_version: '3.0',
  data: {
    name: '雾庄疑云（剧情图示例）',
    creator: 'DSH Tavern',
    character_version: '1.0.0',
    description: '一张演示「剧情图（Story Graph）+ 分阶段世界书 + 分阶段 MVU」架构的悬疑推理测试卡。包含 4 个有向图阶段节点（阶段一 → 分支阶段二A/二B → 汇合阶段三），不同阶段自动切换独立世界书并增量解锁对应 MVU 变量。',
    personality: '沈清辞克制冷静、滴水不漏，言谈优雅却处处留有余地。',
    scenario: '暴雨夜的孤岛庄园，老庄主离奇避不见客。',
    first_mes: firstMes,
    mes_example: '',
    tags: ['剧情图', 'StoryGraph', '悬疑推理', '分阶段MVU']
  }
}

const storyGraphEntries = [
  { path: STORY_GRAPH_ASSET_PREFIX + 'graph.json', data: Buffer.from(JSON.stringify(graph, null, 2) + '\n') },
  ...Object.entries(worldbooks).map(([rel, doc]) => ({
    path: STORY_GRAPH_ASSET_PREFIX + rel,
    data: Buffer.from(JSON.stringify(doc, null, 2) + '\n')
  }))
]

const written = await writeDshCard({
  file: OUTPUT,
  card,
  cover: makeCoverPng(),
  storyGraph: {
    manifest: { path: STORY_GRAPH_ASSET_PREFIX + 'graph.json' },
    entries: storyGraphEntries
  }
})

// Roundtrip self-check
const zip = await openZipFile(OUTPUT, { label: 'DSH 人物卡' })
try {
  const archive = await readCardArchive(zip, { assets: 'all' })
  console.log('Generated & verified:', OUTPUT)
  console.log('Size:', written.size, 'bytes | Graph:', archive.storyGraph.graph.id, '| Nodes:', archive.storyGraph.graph.nodes.length, '| Worldbooks:', archive.storyGraph.worldbooks.size)
} finally {
  await zip.close()
}
