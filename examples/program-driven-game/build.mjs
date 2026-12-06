// 把《同居女友》教学项目打成一张 .dshcard 卡包：node examples/program-driven-game/build.mjs [输出路径]
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeZipEntries } from '../../tavern-plugin/lib/domain/zip-entries.js'
import { pluginManifestProblem } from '../../tavern-plugin/lib/domain/plugin-manifest.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const target = process.argv[2] || path.join(here, '同居女友-教学版.dshcard')
const iconSource = path.join(here, '../dshcard-hello/assets/avra-icon.webp')
const pluginDir = path.join(here, 'plugin')

const pluginManifest = JSON.parse(await readFile(path.join(pluginDir, 'package.json'), 'utf8'))
const manifestProblem = pluginManifestProblem(pluginManifest)
if (manifestProblem) throw new Error(pluginDir + ': ' + manifestProblem)

const card = {
  spec: 'chara_card_v3',
  spec_version: '3.0',
  data: {
    name: '同居女友（程序主导型 AI 游戏教学版）',
    description: '程序主导型 AI 游戏（Program as Harness, LLM as Function）教学样板：从陌生合租 → 渐渐熟络 → 心照不宣 → 正式恋爱。程序强控 4 阶段跳转与解锁门槛，正文 Agent 通过末尾临时汇报工具零成本判定剧情进度。',
    personality: '温柔细腻、真实有分寸感的合租插画师林微，随 4 个关系阶段自然递进。',
    scenario: '第 1 天午后，刚搬进合租公寓的客厅。',
    first_mes: '你好呀，刚才听见开门声，我还以为快递到了。厨房我已经顺手收拾干净了——以后合租有什么作息习惯，我们可以先对一下？',
    mes_example: '',
    creator_notes: 'Program as Harness, LLM as Function 架构教学样板卡（含 4 阶段状态机与末尾阶段汇报工具）。',
    system_prompt: '',
    post_history_instructions: '',
    tags: ['教学样板', '程序主导', '同居女友', '全屏游戏', 'DSHT'],
    creator: 'DSH Tavern Examples',
    character_version: '1.0.0',
    alternate_greetings: [],
    extensions: {
      dsh_tavern: {
        schemaVersion: 1,
        assetBindings: { boundPackIds: [] },
        stage: { enabled: false },
        gameMode: 'roommate-gf-demo:roommate-gf',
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
    title: '同居女友（程序主导型 AI 游戏教学版）',
    author: 'DSH Tavern Examples',
  },
  requires: { tavernApi: 2 },
  plugins: [
    {
      name: pluginManifest.name,
      path: 'plugins/roommate-gf-demo/',
      purpose: '程序主导型 AI 游戏教学插件：4 阶段状态机 + 末尾临时汇报工具 + 0 字上下文隔离 + 真全屏 UI',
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
  ...(await collect(pluginDir, 'plugins/roommate-gf-demo/')),
]

await mkdir(path.dirname(target), { recursive: true })
await writeFile(target, writeZipEntries(entries))
console.log(`已生成 ${target}（${entries.length} 个文件）`)
