// 在 APK 内 WebView 里运行的性能基准驱动：进入酒馆、选「性能基准卡」、发一条固定消息，
// 等待基准模型流式输出，然后来回滚动正文。所有采样在页面内完成，结果挂在
// window.__dshBench.result 上，由 PerfBenchmark.java 通过 evaluateJavascript 取回。
// 只在 TEST_LOOP / 启动页「高级 → 性能基准测试」期间注入。
(function () {
  if (window.__dshBench) return;

  var CARD = '性能基准卡';
  var PROMPT = '继续推进剧情，详细描写酒馆里的细节与状态变化。';
  var BEGIN = 'BENCH_STREAM_BEGIN';
  var END = 'BENCH_STREAM_END';
  var INPUT = '[data-composer-card] :is(textarea, [contenteditable="true"])';
  var SCROLL = '[data-conversation-scroll]';
  var PICK = /选择人物卡.*新开游玩|Select a Character Card.*New Play/;
  var SEND = /^(发送消息|Send message|排队发送|Queue message|插话发送|Steer message)$/;

  var B = window.__dshBench = {
    phase: 'init',
    done: false,
    result: null,
    errors: [],
    marks: {},
    longTasks: [],
    frames: [],
    capturingFrames: false,
    startedAt: performance.now()
  };

  function now() { return performance.now(); }
  function mark(name) { B.marks[name] = Math.round((now() - B.startedAt) * 10) / 10; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function round(v, digits) { var p = Math.pow(10, digits == null ? 2 : digits); return Math.round(v * p) / p; }

  function visible(el) {
    if (!el) return false;
    try {
      var r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      var s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || s.opacity === '0') return false;
      if (el.closest('[aria-hidden="true"]')) return false;
      return r.bottom > 0 && r.top < window.innerHeight;
    } catch (e) { return false; }
  }

  function nameOf(el) {
    var label = el.getAttribute('aria-label');
    if (label) return label.replace(/\s+/g, ' ').trim();
    var title = el.getAttribute('title');
    if (title) return title.replace(/\s+/g, ' ').trim();
    return (el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function findButton(re, root) {
    var scope = root || document;
    var nodes = scope.querySelectorAll('button, [role="button"], a[href]');
    for (var i = 0; i < nodes.length; i++) {
      if (visible(nodes[i]) && re.test(nameOf(nodes[i]))) return nodes[i];
    }
    return null;
  }

  function firstVisible(selector) {
    var nodes = document.querySelectorAll(selector);
    for (var i = 0; i < nodes.length; i++) if (visible(nodes[i])) return nodes[i];
    return null;
  }

  async function waitFor(fn, timeoutMs, label, interval) {
    var t0 = Date.now();
    var step = interval || 120;
    while (Date.now() - t0 < timeoutMs) {
      var v = null;
      try { v = fn(); } catch (e) { }
      if (v) return v;
      await sleep(step);
    }
    throw new Error('等待超时：' + label);
  }

  function inputEl() { return document.querySelector(INPUT); }
  function scroller() { return document.querySelector(SCROLL) || document.scrollingElement || document.body; }

  // ---- 采样 ----
  try {
    if (typeof PerformanceObserver !== 'undefined') {
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (e) { B.longTasks.push(e.duration); });
      }).observe({ type: 'longtask', buffered: true });
    }
  } catch (e) { }

  var lastFrame = now();
  function frame(ts) {
    var d = ts - lastFrame;
    lastFrame = ts;
    if (B.capturingFrames && B.frames.length < 20000) B.frames.push(d);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  var heapSamples = [];
  var heapTimer = setInterval(function () {
    try {
      if (performance.memory && performance.memory.usedJSHeapSize) {
        heapSamples.push(performance.memory.usedJSHeapSize / 1048576);
      }
    } catch (e) { }
  }, 250);

  function summarizeFrames(values) {
    if (!values || !values.length) return null;
    var s = values.slice().sort(function (a, b) { return a - b; });
    function q(p) { return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))]; }
    var p50 = q(0.5);
    return {
      n: s.length,
      p50Ms: round(p50),
      p90Ms: round(q(0.9)),
      p95Ms: round(q(0.95)),
      maxMs: round(s[s.length - 1]),
      fpsMedian: p50 > 0 ? round(1000 / p50, 1) : null
    };
  }

  function summarizeLongTasks(list) {
    var tbt = 0;
    var max = 0;
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      if (d > 50) tbt += d - 50;
      if (d > max) max = d;
    }
    return { count: list.length, tbtMs: round(tbt), maxMs: round(max) };
  }

  function summarizeHeap() {
    if (!heapSamples.length) return null;
    var max = 0;
    var min = heapSamples[0];
    for (var i = 0; i < heapSamples.length; i++) {
      if (heapSamples[i] > max) max = heapSamples[i];
      if (heapSamples[i] < min) min = heapSamples[i];
    }
    return { n: heapSamples.length, minMb: round(min), maxMb: round(max) };
  }

  // ---- 交互 ----
  function setInput(el, text) {
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      var proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, text);
    } else {
      el.textContent = text;
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function dispatchEnter(el) {
    var opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent('keydown', opts));
    el.dispatchEvent(new KeyboardEvent('keypress', opts));
    el.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  async function submit() {
    try {
      var btn = await waitFor(function () {
        var b = findButton(SEND);
        return b && !b.disabled ? b : null;
      }, 8000, '发送按钮');
      btn.click();
      return 'button';
    } catch (e) {
      var input = inputEl();
      if (input) dispatchEnter(input);
      return 'enter';
    }
  }

  async function enterChat() {
    if (visible(inputEl())) return;
    // 页面刚加载时可能先出现「预览版说明」弹层（Continue/继续），也可能已经在开始页。
    await waitFor(function () {
      return visible(inputEl()) || findButton(/^(Continue|继续)$/) || findButton(PICK)
        || firstVisible('[data-mobile-nav="fab"], [data-mobile-nav="toggle"]');
    }, 30000, '酒馆页面就绪').catch(function () { });
    if (visible(inputEl())) return;
    var cont = findButton(/^(Continue|继续)$/);
    if (cont) {
      cont.click();
      await sleep(700);
      if (visible(inputEl())) return;
    }
    var pick = findButton(PICK);
    for (var attempt = 0; !pick && attempt < 4; attempt++) {
      var again = findButton(/^(Continue|继续)$/);
      if (again) {
        again.click();
        await sleep(700);
        if (visible(inputEl())) return;
      }
      var toggle = firstVisible('[data-mobile-nav="fab"], [data-mobile-nav="toggle"]')
        || findButton(/^(打开侧边栏|Open sidebar)$/i);
      if (toggle) toggle.click();
      try {
        pick = await waitFor(function () { return findButton(PICK); }, 8000, '选择人物卡按钮');
      } catch (e) { }
    }
    if (!pick) throw new Error('找不到「选择人物卡」入口');
    pick.click();
    var dialog = await waitFor(function () { return document.querySelector('.dsh-tavern-card-picker'); }, 30000, '人物卡选择框');
    var card = await waitFor(function () {
      var nodes = dialog.querySelectorAll('.dsh-tavern-card-grid-open, button, [role="button"]');
      var match = null;
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        var label = (el.getAttribute('aria-label') || '').trim();
        var text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (label === CARD || text === CARD) { match = el; break; }
      }
      if (!match) return null;
      if (!visible(match)) {
        try { match.scrollIntoView({ block: 'center' }); } catch (e) { }
      }
      return visible(match) ? match : null;
    }, 30000, '人物卡「' + CARD + '」');
    card.click();
    await waitFor(function () { return visible(inputEl()); }, 60000, '输入框');
  }

  function hasText(marker) {
    function check(doc) {
      try {
        if (((doc.body && doc.body.textContent) || '').indexOf(marker) >= 0) return true;
        var win = doc.defaultView;
        if (win) {
          for (var i = 0; i < win.frames.length; i++) {
            try {
              if (check(win.frames[i].document)) return true;
            } catch (e) { }
          }
        }
      } catch (e) { }
      return false;
    }
    return check(document);
  }

  function buildResult() {
    return {
      fcpMs: B.fcpMs == null ? null : B.fcpMs,
      submitVia: B.submitVia || null,
      streamMs: B.streamMs == null ? null : B.streamMs,
      marks: B.marks,
      errors: B.errors,
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
      userAgent: navigator.userAgent,
      stream: {
        longTasks: B.streamLongTaskSummary || null,
        frames: summarizeFrames(B.streamFrames),
        heap: summarizeHeap()
      },
      scroll: {
        longTasks: B.scrollLongTaskSummary || null,
        frames: summarizeFrames(B.scrollFrames)
      }
    };
  }

  function finish() {
    try { clearInterval(heapTimer); } catch (e) { }
    try { B.capturingFrames = false; } catch (e) { }
    B.result = buildResult();
    B.phase = B.errors.length ? 'error' : 'done';
    B.done = true;
  }

  (async function run() {
    try {
      await waitFor(function () { return document.readyState === 'complete'; }, 30000, 'document ready');
      var fcpEntry = performance.getEntriesByName('first-contentful-paint')[0];
      B.fcpMs = fcpEntry ? round(fcpEntry.startTime, 1) : null;
      B.phase = 'enterChat';
      mark('enterChat');
      await enterChat();
      mark('chatReady');
      await sleep(1500);

      B.longTasks = [];
      B.frames = [];
      B.capturingFrames = true;
      var streamStart = now();
      B.streamStart = streamStart;
      var input = inputEl();
      if (!input) throw new Error('找不到输入框');
      setInput(input, PROMPT);
      await sleep(200);
      B.submitVia = await submit();
      mark('sent');
      await waitFor(function () { return hasText(BEGIN); }, 60000, '流式正文开始', 200);
      mark('streamBegin');
      await waitFor(function () { return hasText(END); }, 240000, '流式正文结束', 200);
      mark('streamEndDom');
      await waitFor(function () { return !document.querySelector('[data-streaming]'); }, 20000, '流式指示结束', 200)
        .catch(function () { });
      B.streamMs = Math.round(now() - streamStart);
      B.capturingFrames = false;
      B.streamFrames = B.frames.slice();
      B.streamLongTaskSummary = summarizeLongTasks(B.longTasks.slice());
      mark('streamSettled');

      B.phase = 'scroll';
      B.longTasks = [];
      B.frames = [];
      B.capturingFrames = true;
      var target = scroller();
      for (var i = 0; i < 20; i++) {
        target.scrollBy({ top: (i % 2 === 0 ? 450 : -450), behavior: 'smooth' });
        await sleep(120);
      }
      B.capturingFrames = false;
      B.scrollFrames = B.frames.slice();
      B.scrollLongTaskSummary = summarizeLongTasks(B.longTasks.slice());
      mark('done');
      B.phase = 'done';
      finish();
    } catch (e) {
      B.errors.push(String((e && e.stack) || e));
      B.phase = 'error';
      finish();
    }
  })();
})();
