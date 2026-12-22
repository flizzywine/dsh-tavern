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
import { chromium, devices, errors } from 'playwright';
import { compareMobileBenchPairs, confirmedMobileBenchAlerts, formatMobileBenchComparison, median, mobileBenchMetrics } from './mobile-bench-compare.mjs';

const { values: cli } = parseArgs({
  args: import.meta.main ? process.argv.slice(2) : [],
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:3000' },
    'baseline-url': { type: 'string' },
    runs: { type: 'string', default: '3' },
    'cpu-rate': { type: 'string', default: '4' },
    'mock-port': { type: 'string', default: '18080' },
    'token-interval-ms': { type: 'string', default: '30' },
    'input-selector': { type: 'string', default: '[data-composer-card] :is(textarea, [contenteditable="true"])' },
    'scroll-selector': { type: 'string', default: '[data-conversation-scroll]' },
    'card-name': { type: 'string', default: '' },
    out: { type: 'string', default: 'web-bench-result.json' },
    'samples-out': { type: 'string' },
    'comparison-out': { type: 'string' },
    'alert-out': { type: 'string' },
  },
});

const CONFIG = {
  url: cli.url,
  baselineUrl: cli['baseline-url'],
  runs: Math.max(1, Number.parseInt(cli.runs, 10)),
  cpuRate: Math.max(1, Number.parseFloat(cli['cpu-rate'])),
  mockPort: Number.parseInt(cli['mock-port'], 10),
  tokenIntervalMs: Math.max(5, Number.parseInt(cli['token-interval-ms'], 10)),
  inputSelector: cli['input-selector'],
  scrollSelector: cli['scroll-selector'],
  cardName: cli['card-name'],
  out: resolve(cli.out),
  samplesOut: cli['samples-out'],
};

const PROMPT = '继续推进剧情，详细描写酒馆里的细节与状态变化。';
const REPLY_END = '雾港的钟声终于响了三下。';
const SCROLL_MIN_TURN_AGE_MS = 6000;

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
  const stats = { chatRequests: 0, completedRequests: 0 };
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer((req, res) => {
      if (req.method === 'GET' && req.url?.includes('/models')) {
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
            stats.completedRequests += 1;
            return;
          }
          const content = MOCK_CHUNKS[idx % MOCK_CHUNKS.length] +
            (idx === totalChunks - 1 ? REPLY_END : '');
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

export async function openBenchmarkCardPicker(page) {
  const notice = page.getByRole('dialog', { name: /^(预览版说明|Preview Notice)$/ });
  const proceed = notice.getByRole('button', { name: /^(继续|Continue)$/ });
  const dialog = page.getByRole('dialog', { name: /^(选择人物卡开始游玩|Select a Character Card to start playing)$/i });
  const collapsedDrawer = '[data-sidebar-drawer][data-sidebar-collapsed]';
  const openDrawer = page.locator('[data-sidebar-drawer]:not([data-sidebar-collapsed])');
  const pick = page.getByRole('button', { name: /选择人物卡.*新开游玩|Select a Character Card.*New Play/ })
    .and(page.locator(`:not(${collapsedDrawer} *)`)).filter({ visible: true }).first();
  const opener = page.locator('[data-mobile-nav="fab"], [data-mobile-nav="toggle"], [data-sidebar-opener]')
    .or(page.getByRole('button', { name: /^(打开侧边栏|Open sidebar)$/i }))
    .filter({ visible: true }).first();

  const deadline = Date.now() + 30000;
  let openedSidebar = false;
  let requestedPicker = false;
  let lastClickError;
  while (Date.now() < deadline) {
    // The Host loads its acknowledgement asynchronously. Recheck between
    // clicks because the notice can cover controls that were already visible.
    if (await notice.isVisible()) {
      await proceed.click();
      await notice.waitFor({ state: 'hidden' });
      continue;
    }
    // The picker can already be open, or appear during a click attempt and
    // intercept it. Once the button was clicked, wait for the picker to render.
    if (await dialog.isVisible()) return dialog;
    const pickReady = !requestedPicker && await pick.isVisible();
    const shouldOpen = !requestedPicker && !pickReady && !openedSidebar &&
      !await openDrawer.isVisible() && await opener.isVisible();
    if (pickReady || shouldOpen) {
      try {
        await (pickReady ? pick : opener).click({ timeout: Math.min(1000, Math.max(1, deadline - Date.now())) });
        if (pickReady) requestedPicker = true;
        else openedSidebar = true;
        lastClickError = undefined;
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) throw error;
        lastClickError = error;
      }
    } else {
      await sleep(100);
    }
  }
  throw new Error(requestedPicker
    ? '点击新开游玩后，人物卡选择框未显示'
    : '无法打开人物卡选择框：无法操作侧栏或开局按钮', { cause: lastClickError });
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

  const dialog = await openBenchmarkCardPicker(page);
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
  if (!(await visible(input, 30000))) {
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
        await button.evaluate((el) => {
          el.addEventListener('click', () => performance.mark('mobile-bench-submit'), { capture: true, once: true });
        });
        await button.click();
        return 'button';
      }
      await sleep(250);
    }
  }
  await input.evaluate((el) => {
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') performance.mark('mobile-bench-submit');
    }, { capture: true, once: true });
  });
  await input.press('Enter');
  return 'enter';
}

async function runSingleIteration(browser, stats, url) {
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
    const longTasks = [];
    const append = (entries) => {
      for (const { startTime, duration } of entries) longTasks.push({ startTime, duration });
    };
    const observer = new PerformanceObserver((list) => append(list.getEntries()));
    observer.observe({ type: 'longtask', buffered: true });
    window.__bench = { collectLongTasks() {
      append(observer.takeRecords());
      return longTasks;
    } };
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
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page
      .waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0, null, { timeout: 20000 });
    const fcpMs = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0].startTime);
    await updatePeakHeap();

    await enterChat(page, { fresh: true });

    // 2. 触发一次对话发送，压测流式渲染
    const input = page.locator(CONFIG.inputSelector).first();
    await sleep(1500); // Allow composer initialization to finish before entering the prompt.
    const chatBefore = stats.chatRequests;
    const completedBefore = stats.completedRequests;
    await input.fill(PROMPT);
    const typed = await input.evaluate((el) => el.value ?? el.innerText ?? '').catch(() => '');
    if (!typed.trim()) throw new Error('输入框填充后为空，无法发送消息');
    const submitVia = await submitMessage(page, input);

    // Wait for the complete mock reply to appear as settled content. The browser clock
    // defines the window, independent of delays in polling the renderer heap over CDP.
    const settled = page.waitForFunction((replyEnd) => {
      if (document.querySelector('[data-streaming]')) return false;
      const floor = Array.from(document.querySelectorAll('.dsh-tavern-assistant')).at(-1);
      if (!floor?.textContent.includes(replyEnd)) return false;
      return performance.mark('mobile-bench-settled').startTime;
    }, REPLY_END, { timeout: 30000 }).then((handle) => handle.jsonValue());
    let end = await Promise.race([settled, sleep(400)]);
    while (end === undefined) {
      await updatePeakHeap();
      end = await Promise.race([settled, sleep(400)]);
    }
    const streamRequests = stats.chatRequests - chatBefore;
    if (streamRequests !== 1 || stats.completedRequests - completedBefore !== 1) {
      throw new Error(
        `Expected one completed mock request (submit=${submitVia}, requests=${streamRequests})`,
      );
    }
    await updatePeakHeap();

    const { start, longTasks } = await page.evaluate(() => ({
      start: performance.getEntriesByName('mobile-bench-submit')[0]?.startTime,
      longTasks: window.__bench.collectLongTasks(),
    }));
    if (!Number.isFinite(start) || end < start) throw new Error('Missing or invalid browser submit timestamp');
    // Include the task that delivered the submit event even if its dispatch started
    // just before the click mark. Timing by entry also excludes late observer deliveries.
    const turnLongTasks = longTasks
      .filter(({ startTime, duration }) => startTime < end && startTime + duration > start)
      .map(({ duration }) => duration);

    // Give post-settlement UI work the same grace period on each page before
    // estimating scroll frame times. This wait is outside the turn TBT window.
    await page.waitForFunction((earliest) => performance.now() >= earliest, start + SCROLL_MIN_TURN_AGE_MS);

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
    const tbtMs = turnLongTasks.reduce((sum, d) => sum + Math.max(0, d - 50), 0);
    const maxLongTaskMs = turnLongTasks.length > 0 ? Math.max(...turnLongTasks) : 0;
    if (pageErrors.length) throw new Error(`Browser errors: ${pageErrors.join('; ')}`);

    return {
      fcpMs,
      tbtMs,
      maxLongTaskMs,
      scrollP95Ms,
      peakHeapMb,
      submitVia,
      streamRequests,
      longTaskCount: turnLongTasks.length,
      turnWindowMs: end - start,
    };
  } finally {
    await context.close();
  }
}

function summarize(values) {
  const valid = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  const sorted = [...valid].sort((a, b) => a - b);
  return {
    median: Number(median(sorted).toFixed(2)),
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
    const urls = { candidate: CONFIG.url };
    if (CONFIG.baselineUrl) urls.baseline = CONFIG.baselineUrl;
    for (const [variant, url] of Object.entries(urls)) {
      console.log(`[warmup] ${variant}: running 1 warmup iteration at ${CONFIG.cpuRate}x CPU throttling...`);
      await runSingleIteration(browser, stats, url);
    }

    const samples = [];
    const measure = async () => {
      const block = [];
      for (let i = 0; i < CONFIG.runs; i++) {
        const index = samples.length + 1;
        const order = Object.keys(urls);
        if (index % 2) order.reverse();
        const pair = {};
        for (const name of order) {
          pair[name] = await runSingleIteration(browser, stats, urls[name]);
          console.log(`[pair ${index}] ${name} ${JSON.stringify(pair[name])}`);
        }
        block.push(pair);
        samples.push(pair);
      }
      return block;
    };
    const initial = await measure();

    if (CONFIG.baselineUrl) {
      const metrics = compareMobileBenchPairs(initial, CONFIG.cpuRate);
      let comparison = `## Initial pairs\n\n${formatMobileBenchComparison(metrics)}`;
      let confirmed = [];
      if (metrics.some(({ alert }) => alert)) {
        console.log('[confirm] Repeating the paired benchmark to check initial threshold breaches.');
        const confirmation = compareMobileBenchPairs(await measure(), CONFIG.cpuRate);
        confirmed = confirmedMobileBenchAlerts(metrics, confirmation);
        comparison += `\n## Confirmation pairs\n\n${formatMobileBenchComparison(confirmation)}\n` +
          (confirmed.length ? `Confirmed: ${confirmed.map(({ name }) => name).join(', ')}.\n` : 'No initial breach repeated.\n');
      }
      console.log(comparison);
      if (cli['comparison-out']) writeFileSync(cli['comparison-out'], comparison);
      if (cli['alert-out']) {
        writeFileSync(cli['alert-out'], confirmed.length ? comparison : '');
      }
    }
    const results = [];
    for (const [key, name, unit] of mobileBenchMetrics(CONFIG.cpuRate)) {
      pushMetric(results, name, unit, summarize(initial.map(({ candidate }) => candidate[key])));
    }
    if (CONFIG.samplesOut) writeFileSync(CONFIG.samplesOut, `${JSON.stringify(samples, null, 2)}\n`);
    writeFileSync(CONFIG.out, `${JSON.stringify(results, null, 2)}\n`, 'utf8');
    console.log(`[done] wrote ${results.length} metrics to ${CONFIG.out} (mock chat requests: ${stats.chatRequests})`);
  } finally {
    await browser.close();
    mockServer.close();
  }
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(`[error] ${err.message}`);
    if (err.cause) console.error(err.cause.message);
    process.exit(1);
  });
}
