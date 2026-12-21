#!/usr/bin/env node
// 为移动端 Web 基准准备隔离的 dsh-tavern profile（在 `pnpm run install:tavern` 之后运行）：
//   1. 把 profile 的模型路由改到内置 Mock OpenAI SSE 服务（script: mobile-bench-web.mjs）
//   2. 预置一张人物卡与默认模型，让基准脚本能 --card-name 直接开局
// 用法：node scripts/mobile-bench-profile.mjs --home <DSH_HOME> [--card-name 雾港酒馆] [--mock-port 18080]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values: cli } = parseArgs({
  options: {
    home: { type: 'string' },
    'card-name': { type: 'string', default: '雾港酒馆' },
    'mock-port': { type: 'string', default: '18080' },
    'model-id': { type: 'string', default: 'bench-mock-model' },
  },
});

const home = cli.home ? resolve(cli.home) : '';
if (!home) {
  console.error('缺少 --home <DSH_HOME>');
  process.exit(2);
}
const profileDir = join(home, 'profiles/tavern');
const dataDir = join(home, 'profile-data/tavern/data');
const patchFile = join(profileDir, 'cordis.patch.yml');
if (!existsSync(join(profileDir, 'package.json'))) {
  console.error(`找不到已安装的 tavern profile：${profileDir}；请先运行 pnpm run install:tavern`);
  process.exit(2);
}

const mockPort = Number.parseInt(cli['mock-port'], 10);
const modelId = cli['model-id'];
const cardName = cli['card-name'];

// 1. profile patch：删除既有的模型条目后追加 bench provider
//    DSH 0.2.2 的 llm-pi-ai 只支持 providers 字典（0.3 才导出 ./provider 子路径）。
let patchText = '';
try {
  patchText = await readFile(patchFile, 'utf8');
} catch {
  patchText = '';
}
const kept = [];
let skip = false;
for (const line of patchText.split(/\r?\n/)) {
  // The installer writes a comment followed by an empty YAML sequence.
  if (/^\[\][ \t]*$/.test(line)) continue;
  if (/^- /.test(line)) {
    skip = line.startsWith('- id: llm-pi-ai') || line.startsWith('- id: agent-default-model');
  }
  if (!skip) kept.push(line);
}
const base = kept.join('\n').trimEnd();
const benchPatch = `- id: llm-pi-ai
  config:
    providers:
      bench:
        displayName: Bench Mock
        api: openai-completions
        baseURL: http://127.0.0.1:${mockPort}/v1
        apiKeyEnv: BENCH_LLM_API_KEY
        models:
          - id: ${modelId}
            name: Bench Mock
- id: agent-default-model
  config:
    provider: bench
    model: ${modelId}
`;
await writeFile(patchFile, `${base ? `${base}\n` : ''}${benchPatch}`, 'utf8');

// 2. 预置人物卡与默认模型
await mkdir(join(dataDir, 'resources/cards'), { recursive: true });
await mkdir(join(dataDir, 'plugins'), { recursive: true });
await writeFile(
  join(dataDir, 'resources/cards/bench.json'),
  JSON.stringify({
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: cardName,
      description: '移动端性能基准验收角色',
      first_mes:
        '夜雨敲打着酒馆的木窗，壁炉里的松木发出轻微的噼啪声。\n\n' +
        '她抬起眼眸，手指轻轻摩挲着温热的陶杯边缘，语气平静却带着一丝试探。\n\n' +
        '柜台后的老酒保停下擦拭玻璃杯的动作，不动声色地瞥了一眼门口的风铃。',
      mes_example: '',
      scenario: '',
      personality: '',
      extensions: {},
    },
  }, null, 2) + '\n',
  'utf8',
);
await writeFile(
  join(dataDir, 'tavern-settings.json'),
  JSON.stringify(
    {
      defaultForegroundModel: { provider: 'bench', model: modelId },
      defaultBackgroundModel: { provider: 'bench', model: modelId },
    },
    null,
    2,
  ) + '\n',
  'utf8',
);

console.log(`[bench-profile] provider=bench model=${modelId} mock=http://127.0.0.1:${mockPort}/v1 card=${cardName}`);
