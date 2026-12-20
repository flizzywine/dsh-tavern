#!/usr/bin/env node
// Mobile Web performance benchmark for dsh-tavern.
//
// Measures a real Chromium page (iPhone 13 viewport, mobile/touch emulation)
// against a running dsh-tavern service while a local mock OpenAI-compatible
// SSE server streams a fixed long reply. No real model traffic is involved.
//
// Output: JSON array in github-action-benchmark `customSmallerIsBetter` format.
//
// dsh-tavern specifics:
//   - Input:        [data-composer-card] :is(textarea, [contenteditable="true"])
//   - Scroll area:  [data-conversation-scroll]
//   - On touch devices Enter inserts a newline by default (feature
//     `disable-enter-send`), so the benchmark submits through the send button
//     and only falls back to Enter when the button is unavailable.
//   - A clean profile opens on the start page; `--card-name` lets the script
//     open the benchmark card and reach the chat screen before measuring.
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, devices } from 'playwright';

const { values: cli } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:3000' },
    runs: { type: 'string', default: '3' },
    'cpu-rate': { type: 'string', default: '4' },
    'mock-port': { type: 'string', default: '18080' },
    'token-interval-ms': { type: 'string', default: '30' },
    'input-selector': { type: 'string', default: '[data-composer-card] :is(textarea, [contenteditable="true"])' },
    'scroll-selector': { type: 'string', default: '[data-conversation-scroll]' },
    'card-name': { type: 'string', default: '' },
    'stream-wait-ms': { type: 'string', default: '6000' },
    out: { type: 'string', default: 'web-bench-result.json' },
  },
});

const CONFIG = {
  url: cli.url,
  runs: Math.max(1, Number.parseInt(cli.runs, 10)),
  cpuRate: Math.max(1, Number.parseFloat(cli['cpu-rate'])),
  mockPort: Number.parseInt(cli['mock-port'], 10),
  tokenIntervalMs: Math.max(5, Number.parseInt(cli['token-interval-ms'], 10)),
  inputSelector: cli['input-selector'],
  scrollSelector: cli['scroll-selector'],
  cardName: cli['card-name'],
  streamWaitMs: Number.parseInt(cli['stream-wait-ms'], 10),
  out: resolve(cli.out),
};

const PROMPT = '继续推进剧情，详细描写酒馆里的细节与状态变化。';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 模拟包含长正文、对话与状态栏块的高负载流式回复片段
const MOCK_CHUNKS = [
  '夜雨敲打着酒馆的木窗，壁炉里的松木发出轻微的噼啪声。',
  '她抬起眼眸，手指轻轻摩挲着温热的陶杯边缘，语气平静却带着一丝试探：\n\n',
  '“你比我预想的来得更晚一些。城北的雾已经起得连马灯都照不透了，',
  '一路上没遇到巡夜的守卫盘查吧？”\n\n',
  '柜台后的老酒保停下擦拭玻璃杯的动作，不动声色地瞥了一眼门口的风铃。',
  '空气里混杂着麦芽酒、潮湿羊毛与旧羊皮纸的气味。',
  '角落里的吟游诗人拨动琴弦，低沉的旋律恰好盖住了你们压低的交谈声。\n\n',
  '```yaml\nstatus:\n  location: "雾港酒馆·二楼包厢"\n  mood: "警觉中带着好奇"\n  affection: 42\n  stamina: 88\n```\n',
];

/**
 * 启动内置 Mock OpenAI 兼容 SSE 流式服务器
 * 在 Benchmark profile 的 model provider 配置中将 baseURL 指向 http://127.0.0.1:<mock-port>/v1
 */
function startMockLlmServer(port, intervalMs) {
  const stats = { chatRequests: 0, modelRequests: 0 };
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer((req, res) => {
      if (req.method === 'GET' && req.url?.includes('/models')) {
        stats.modelRequests += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          object: 'list',
          data: [{ id: 'bench-mock-model', object: 'model', owned_by: 'bench' }],
        }));
        return;
      }
      if (req.method === 'POST' && req.url?.includes('/chat/completions')) {
        stats.chatRequests += 1;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });

        let idx = 0;
        const totalChunks = MOCK_CHUNKS.length * 3;
        const timer = setInterval(() => {
          if (idx >= totalChunks) {
            clearInterval(timer);
            res.write(`data: ${JSON.stringify({
              id: 'chatcmpl-bench',
              object: 'chat.completion.chunk',
              created: Math.floor(Date.now() / 1000),
              model: 'bench-mock-model',
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }
          const content = MOCK_CHUNKS[idx % MOCK_CHUNKS.length];
          const payload = {
            id: 'chatcmpl-bench',
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model: 'bench-mock-model',
            choices: [{ index: 0, delta: { content }, finish_reason: null }],
          };
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
          idx += 1;
        }, intervalMs);

        req.on('close', () => clearInterval(timer));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
    });

    server.on('error', rejectPromise);
    server.listen(port, '127.0.0.1', () => resolvePromise({ server, stats }));
  });
}

async function sampleJsHeapMb(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const used = metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;
  return used / (1024 * 1024);
}

async function visible(locator, timeout = 1000) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout });
    return true;
  } catch {
    return false;
  }
}

// 真实酒馆在干净 profile 下先落在开始页（hero）：首次有预览说明弹层，
// 默认 CLI 用宿主的「打开侧边栏」按钮，移动布局也可用导航按钮打开左侧抽屉，
// 点「选择人物卡 · 新开游玩」→ 选卡开局 → 进入聊天界面。
// 默认已在聊天界面时直接返回；options.fresh 为 true 时强制新开一局。
async function enterChat(page, options = {}) {
  const input = page.locator(CONFIG.inputSelector).first();
  // 每次采样都从同一状态开局。宿主会恢复上一轮打开的会话；直接复用会让
  // 第 2、3 次采样在更长的聊天上运行，中位数随历史漂移。
  if (!options.fresh && await visible(input, 1500)) return;

  const proceed = page.getByRole('button', { name: /^(Continue|继续)$/ });
  if (await visible(proceed, 1500)) {
    await proceed.first().click();
    if (await visible(input, 1500)) return;
  }

  const sidebarToggle = page.locator('[data-mobile-nav="fab"], [data-mobile-nav="toggle"]')
    .or(page.getByRole('button', { name: /^(打开侧边栏|Open sidebar)$/i }))
    .filter({ visible: true });
  if (await visible(sidebarToggle, 20000)) await sidebarToggle.first().click();

  const pick = page.getByRole('button', { name: /选择人物卡.*新开游玩|Select a Character Card.*New Play/ });
  if (await visible(pick, 15000)) {
    await pick.first().click();
    const dialog = page.locator('.dsh-tavern-card-picker');
    await visible(dialog, 15000);
    // 当前人物卡列表是 .dsh-tavern-card-grid-open（aria-label = 卡名）；
    // 兼容旧版/工作台任务用的 .dsh-tavern-card-pick。
    const cards = CONFIG.cardName
      ? dialog.getByRole('button', { name: CONFIG.cardName, exact: true }).or(
          dialog.locator('.dsh-tavern-card-pick').filter({ hasText: CONFIG.cardName }),
        )
      : dialog.locator('.dsh-tavern-card-grid-open, .dsh-tavern-card-pick').filter({ visible: true });
    if (!(await visible(cards, 15000))) {
      throw new Error(`人物卡选择框中找不到人物卡「${CONFIG.cardName || '(任意)'}」`);
    }
    await cards.first().click();
    await visible(input, 30000);
  }
  if (!(await visible(input, 20000))) {
    throw new Error(
      `无法进入聊天界面：输入框 "${CONFIG.inputSelector}" 不可见` +
        (CONFIG.cardName ? `（人物卡「${CONFIG.cardName}」可能不存在）` : '（可用 --card-name 指定人物卡）'),
    );
  }
}

// 触屏端默认 Enter=换行，优先点发送按钮，按钮不可见时退回 Enter。
async function submitMessage(page, input) {
  const send = page.getByRole('button', {
    name: /^(发送消息|Send message|排队发送|Queue message|插话发送|Steer message)$/,
  });
  if (await visible(send, 5000)) {
    const button = send.first();
    for (let i = 0; i < 20; i++) {
      if (await button.isEnabled().catch(() => false)) {
        await button.click();
        return 'button';
      }
      await sleep(250);
    }
  }
  await input.press('Enter');
  return 'enter';
}

async function runSingleIteration(browser, stats) {
  const { defaultBrowserType: _ignoreBrowserType, ...iPhone } = devices['iPhone 13'];
  const context = await browser.newContext({
    ...iPhone,
    viewport: { width: 390, height: 844 },
    locale: 'zh-CN',
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  // 在页面加载前注入 Long Task 监控
  await page.addInitScript(() => {
    window.__bench = { longTasks: [] };
    if (typeof PerformanceObserver !== 'undefined') {
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            window.__bench.longTasks.push(entry.duration);
          }
        });
        obs.observe({ type: 'longtask', buffered: true });
      } catch {
        // 忽略不支持的环境
      }
    }
  });

  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CONFIG.cpuRate });

  let peakHeapMb = 0;
  const updatePeakHeap = async () => {
    const cur = await sampleJsHeapMb(cdp);
    if (cur > peakHeapMb) peakHeapMb = cur;
  };

  try {
    // 1. 首次加载并采集 FCP
    // dsh-tavern 的页面持有长连接与轮询，networkidle 不可靠，改用 domcontentloaded。
    await page.goto(CONFIG.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page
      .waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0, null, { timeout: 20000 })
      .catch(() => {});
    const fcpMs = await page.evaluate(() => {
      const entry = performance.getEntriesByName('first-contentful-paint')[0];
      return entry ? entry.startTime : null;
    });
    await updatePeakHeap();

    // 进入聊天界面后清空 Long Task，单独统计流式输出与滚动阶段
    await enterChat(page, { fresh: true });
    await page.evaluate(() => {
      window.__bench.longTasks = [];
    });

    // 2. 触发一次对话发送，压测流式渲染
    const input = page.locator(CONFIG.inputSelector).first();
    await sleep(1500); // 新开局后等 composer 完成初始化，再开始计流式阶段的 Long Task
    await page.evaluate(() => {
      window.__bench.longTasks = [];
    });
    const chatBefore = stats.chatRequests;
    await input.fill(PROMPT);
    const typed = await input.evaluate((el) => el.value ?? el.innerText ?? '').catch(() => '');
    if (!typed.trim()) throw new Error('输入框填充后为空，无法发送消息');
    const submitVia = await submitMessage(page, input);

    // 在流式输出期间定时采样 JS Heap 峰值
    const sampleInterval = 400;
    const steps = Math.ceil(CONFIG.streamWaitMs / sampleInterval);
    for (let i = 0; i < steps; i++) {
      await sleep(sampleInterval);
      await updatePeakHeap();
    }
    const streamRequests = stats.chatRequests - chatBefore;
    if (streamRequests === 0) {
      throw new Error(
        `发送后仍未收到任何模型请求（submit=${submitVia}）；检查输入框选择器、发送逻辑或 mock provider 配置`,
      );
    }
    await updatePeakHeap();

    // 流式窗口的 Long Task 在开始模拟滚动前收口，避免把滚动阶段的阻塞算进
    // “Streaming TBT”。滚动阶段的流畅度由 scrollP95Ms 单独度量。
    const streamLongTasks = await page.evaluate(() => window.__bench.longTasks);
    await page.evaluate(() => { window.__bench.longTasks = []; });
    // 流式渲染可能因主线程排队晚于 6s 采样窗口结束；等正文收尾后再滚动，
    // 避免把流式尾部任务算进滚动帧耗时。
    await page.waitForFunction(() => !document.querySelector('[data-streaming]'), null, { timeout: 30000 }).catch(() => {});

    // 3. 模拟移动端长对话连续滚动，通过 rAF 间隔估算 P95 帧耗时
    const scrollP95Ms = await page.evaluate(async (selector) => {
      const target = document.querySelector(selector) || document.scrollingElement || document.body;
      const deltas = [];
      let running = true;
      let last = performance.now();

      const tick = (now) => {
        deltas.push(now - last);
        last = now;
        if (running) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);

      for (let i = 0; i < 20; i++) {
        const dir = i % 2 === 0 ? 450 : -450;
        target.scrollBy({ top: dir, behavior: 'smooth' });
        await new Promise((r) => setTimeout(r, 120));
      }
      running = false;

      if (deltas.length === 0) return null;
      deltas.sort((a, b) => a - b);
      return deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.95))];
    }, CONFIG.scrollSelector);

    await updatePeakHeap();

    // 4. 汇总流式阶段 Long Task 指标（TBT = 所有超过 50ms 任务的超出部分之和）
    const longTasks = streamLongTasks;
    const tbtMs = longTasks.reduce((sum, d) => sum + Math.max(0, d - 50), 0);
    const maxLongTaskMs = longTasks.length > 0 ? Math.max(...longTasks) : 0;

    return {
      fcpMs,
      tbtMs,
      maxLongTaskMs,
      scrollP95Ms,
      peakHeapMb,
      submitVia,
      streamRequests,
      longTaskCount: longTasks.length,
      pageErrors: pageErrors.length,
    };
  } finally {
    await context.close();
  }
}

function summarize(values) {
  const valid = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  const sorted = [...valid].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  return {
    median: Number(median.toFixed(2)),
    min: Number(sorted[0].toFixed(2)),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    n: sorted.length,
  };
}

function pushMetric(list, name, unit, stats) {
  if (!stats) return;
  list.push({
    name,
    unit,
    value: stats.median,
    extra: `min=${stats.min}, max=${stats.max}, runs=${stats.n}`,
  });
}

async function main() {
  const { server: mockServer, stats } = await startMockLlmServer(CONFIG.mockPort, CONFIG.tokenIntervalMs);
  console.log(`[mock-llm] listening on http://127.0.0.1:${CONFIG.mockPort}/v1`);

  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-dev-shm-usage', '--no-sandbox'],
  });

  try {
    console.log(`[warmup] running 1 warmup iteration at ${CONFIG.cpuRate}x CPU throttling...`);
    await runSingleIteration(browser, stats);

    const samples = {
      fcpMs: [],
      tbtMs: [],
      maxLongTaskMs: [],
      scrollP95Ms: [],
      peakHeapMb: [],
    };

    for (let i = 1; i <= CONFIG.runs; i++) {
      const res = await runSingleIteration(browser, stats);
      console.log(
        `[run ${i}/${CONFIG.runs}] FCP=${res.fcpMs?.toFixed(1) ?? 'N/A'}ms, ` +
          `TBT=${res.tbtMs.toFixed(1)}ms, MaxLongTask=${res.maxLongTaskMs.toFixed(1)}ms, ` +
          `ScrollP95=${res.scrollP95Ms?.toFixed(1) ?? 'N/A'}ms, PeakHeap=${res.peakHeapMb.toFixed(1)}MB ` +
          `(submit=${res.submitVia}, streamRequests=${res.streamRequests}, longTasks=${res.longTaskCount})`,
      );
      samples.fcpMs.push(res.fcpMs);
      samples.tbtMs.push(res.tbtMs);
      samples.maxLongTaskMs.push(res.maxLongTaskMs);
      samples.scrollP95Ms.push(res.scrollP95Ms);
      samples.peakHeapMb.push(res.peakHeapMb);
    }

    const results = [];
    pushMetric(results, `Mobile Web FCP (${CONFIG.cpuRate}x CPU)`, 'ms', summarize(samples.fcpMs));
    pushMetric(results, 'Streaming Total Blocking Time (TBT)', 'ms', summarize(samples.tbtMs));
    pushMetric(results, 'Streaming Max Long Task', 'ms', summarize(samples.maxLongTaskMs));
    pushMetric(results, 'Mobile Scroll Frame Time P95', 'ms', summarize(samples.scrollP95Ms));
    pushMetric(results, 'JS Heap Used Peak', 'MB', summarize(samples.peakHeapMb));

    writeFileSync(CONFIG.out, `${JSON.stringify(results, null, 2)}\n`, 'utf8');
    console.log(`[done] wrote ${results.length} metrics to ${CONFIG.out} (mock chat requests: ${stats.chatRequests})`);
  } finally {
    await browser.close();
    mockServer.close();
  }
}

main().catch((err) => {
  console.error(`[error] ${err.message}`);
  process.exit(1);
});
