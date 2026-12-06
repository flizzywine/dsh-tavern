// 把《重回1980-2020：年代创业》改写版打成 .dshcard 卡包：node examples/era-startup-game/build.mjs [输出路径]
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeZipEntries } from '../../tavern-plugin/lib/domain/zip-entries.js'
import { pluginManifestProblem } from '../../tavern-plugin/lib/domain/plugin-manifest.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const target = process.argv[2] || path.join(here, '重回1980-2020.dshcard')
const iconSource = path.join(here, '../dshcard-hello/assets/avra-icon.webp')
const pluginDir = path.join(here, 'plugin')

const pluginManifest = JSON.parse(await readFile(path.join(pluginDir, 'package.json'), 'utf8'))
const manifestProblem = pluginManifestProblem(pluginManifest)
if (manifestProblem) throw new Error(pluginDir + ': ' + manifestProblem)

const card = {
  spec: 'chara_card_v3',
  spec_version: '3.0',
  data: {
    name: '重回1980-2020：年代创业',
    description: '由传统 MVU 商战世界书卡改写为程序主导型 AI 游戏（Program as Harness, LLM as Function）：程序 0 Token 引擎接管 5 大年代时钟、18 场历史大事件、四大股市行情、企业季报与三方资本博弈；大模型专注商战谈判、年代质感与平行世界蝴蝶效应。',
    personality: '写实克制、极具 1980–2020 年代质感的商战群像与时代叙事导演。',
    scenario: '1988 年初春，羊城老街骑楼下，手握三万五千元启动资金开启下海创业。',
    first_mes: '1988 年初春，羊城老街的骑楼下飘着早茶和煤炉混杂的气味。你把装有三万五千元存款折的旧皮包往桌上一放，隔壁国营厂的赵科长正端着搪瓷缸子打量你：“小陆，今年风声可紧，你是真打算自己拉摊子干，还是先倒腾几批紧俏货试试水？”',
    mes_example: '',
    creator_notes: '基于《重回1980-2020年代创业增量版》迁移改写的程序主导型 .dshcard 卡包。',
    system_prompt: '',
    post_history_instructions: '',
    tags: ['年代创业', '商战', '程序主导', '全屏游戏', 'DSHT'],
    creator: 'DSH Tavern Examples',
    character_version: '1.0.0',
    alternate_greetings: [],
    extensions: {
      dsh_tavern: {
        schemaVersion: 1,
        assetBindings: { boundPackIds: [] },
        stage: { enabled: false },
        gameMode: 'era-startup-1980:era-startup',
      },
    },
    assets: [
      { type: 'icon', uri: 'embeded://assets/icon/images/main.webp', name: 'main', ext: 'webp' },
    ],
  },
}

const manifest = {
  format: 'dshcard',
  formatVersion: 1,
  card: {
    version: '1.0.0',
    title: '重回1980-2020：年代创业',
    author: 'DSH Tavern Examples',
  },
  requires: { tavernApi: 2 },
  plugins: [
    {
      name: pluginManifest.name,
      path: 'plugins/era-startup-1980/',
      purpose: '年代创业程序主导引擎：5 大年代时钟 + 18 场历史大事件 + 四大股市 + 企业季报 + 真全屏 UI',
    },
  ],
}

async function collect(dir, prefix) {
  const out = []
  for (const entry of await readdir(dir)) {
    const full = path.join(dir, entry)
    const st = await stat(full)
    if (st.isDirectory()) out.push(...(await collect(full, prefix + entry + '/')))
    else out.push({ path: prefix + entry, content: await readFile(full) })
  }
  return out
}

const entries = [
  { path: 'card.json', content: JSON.stringify(card, null, 2) },
  { path: 'assets/icon/images/main.webp', content: await readFile(iconSource) },
  { path: 'dsh.json', content: JSON.stringify(manifest, null, 2) },
  ...(await collect(pluginDir, 'plugins/era-startup-1980/')),
]

await mkdir(path.dirname(target), { recursive: true })
await writeFile(target, writeZipEntries(entries))
console.log(`已生成 ${target}（${entries.length} 个文件）`)
