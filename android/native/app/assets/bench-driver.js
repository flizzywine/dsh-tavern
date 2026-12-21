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
  var PICK = /选择人物卡.*新开游玩|Select Character Card.*New Play/;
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

  // 只认当前可见的会话正文区：隐藏标签页/子代理视图里可能残留上一轮的正文与输入框。
  function activeScrollers() {
    var out = [];
    function collect(doc) {
      try {
        var nodes = doc.querySelectorAll(SCROLL);
        for (var i = 0; i < nodes.length; i++) {
          if (nodes[i].querySelector('[data-composer-card]') && visible(nodes[i])) out.push(nodes[i]);
        }
        var win = doc.defaultView;
        if (win) {
          for (var f = 0; f < win.frames.length; f++) {
            try { collect(win.frames[f].document); } catch (e) { }
          }
        }
      } catch (e) { }
    }
    collect(document);
    return out;
  }

  function inputEl() {
    var roots = activeScrollers();
    for (var i = 0; i < roots.length; i++) {
      var el = roots[i].querySelector('[data-composer-card] :is(textarea, [contenteditable="true"])');
      if (el && visible(el)) return el;
    }
    return document.querySelector(INPUT);
  }

  function activeSessionId() {
    var roots = activeScrollers();
    for (var i = 0; i < roots.length; i++) {
      var holder = roots[i].closest('[data-conversation-session]');
      if (holder) return holder.getAttribute('data-conversation-session');
    }
    var el = document.querySelector('[data-conversation-session]');
    return el ? el.getAttribute('data-conversation-session') : null;
  }

  function scroller() {
    var roots = activeScrollers();
    if (roots.length) return roots[0];
    return document.querySelector(SCROLL) || document.scrollingElement || document.body;
  }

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

  function summarizeHeap(samples) {
    var values = samples || [];
    if (!values.length) return null;
    var max = 0;
    var min = values[0];
    for (var i = 0; i < values.length; i++) {
      if (values[i] > max) max = values[i];
      if (values[i] < min) min = values[i];
    }
    return { n: values.length, minMb: round(min), maxMb: round(max) };
  }

  // ---- 交互 ----
  function selectAll(el) {
    try {
      var range = document.createRange();
      range.selectNodeContents(el);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (e) { }
  }

  // 宿主编辑器是 Lexical contenteditable：按 method 选一种注入路径，
  // 调用方根据发送按钮是否可用决定要不要换下一种。
  async function setInput(el, text, method) {
    try { el.focus(); } catch (e) { }
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      var proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, text);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    selectAll(el);
    try { document.execCommand('delete'); } catch (e) { }
    await sleep(60);
    if (method === 'beforeinput') {
      try {
        el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: text, bubbles: true, cancelable: true }));
      } catch (e) { }
    } else if (method === 'execcommand') {
      selectAll(el);
      try { document.execCommand('insertText', false, text); } catch (e) { }
    } else if (method === 'paste') {
      try {
        var data = new DataTransfer();
        data.setData('text/plain', text);
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      } catch (e) { }
    } else {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await sleep(250);
  }

  async function typePrompt() {
    var methods = ['beforeinput', 'execcommand', 'paste'];
    var input = null;
    for (var i = 0; i < methods.length; i++) {
      input = await waitFor(function () {
        var el = inputEl();
        return el && el.isConnected && visible(el) ? el : null;
      }, 10000, '输入框');
      await setInput(input, PROMPT, methods[i]);
      var btn = findButton(SEND);
      if (btn && !btn.disabled) return input;
      // 清掉可能只写进 DOM、没进编辑器状态的文本，换下一种方式重试
      selectAll(input);
      try { document.execCommand('delete'); } catch (e) { }
      await sleep(200);
    }
    return inputEl();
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
    // 每次都从人物卡选择开新局：复用上次会话会让旧正文里的 BENCH 标记污染流式计时。
    // 页面刚加载时可能先出现「预览版说明」弹层（Continue/继续），也可能已经在开始页或旧会话。
    await waitFor(function () {
      return visible(inputEl()) || findButton(/^(Continue|继续)$/) || findButton(PICK)
        || firstVisible('[data-mobile-nav="fab"], [data-mobile-nav="toggle"]');
    }, 30000, '酒馆页面就绪').catch(function () { });
    var openDialog = document.querySelector('.dsh-tavern-card-picker');
    if (openDialog) {
      var close = findButton(/^(Close|关闭)$/, openDialog);
      if (close) close.click();
      await sleep(300);
    }
    var cont = findButton(/^(Continue|继续)$/);
    if (cont) {
      cont.click();
      await sleep(700);
    }
    var pick = findButton(PICK);
    for (var attempt = 0; !pick && attempt < 6; attempt++) {
      var again = findButton(/^(Continue|继续)$/);
      if (again) {
        again.click();
        await sleep(700);
      }
      var toggle = firstVisible('[data-mobile-nav="fab"], [data-mobile-nav="toggle"]')
        || findButton(/^(打开侧边栏|Open sidebar)$/i);
      if (toggle) toggle.click();
      await sleep(300);
      try {
        pick = await waitFor(function () { return findButton(PICK); }, 6000, '选择人物卡按钮');
      } catch (e) { }
    }
    if (!pick) throw new Error('找不到「选择人物卡」入口');
    var previousSession = activeSessionId();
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
    // 必须等到会话真的换成新 id：选卡到新会话渲染之间，旧会话的输入框可能还可见。
    await waitFor(function () {
      var roots = activeScrollers();
      for (var i = 0; i < roots.length; i++) {
        var holder = roots[i].closest('[data-conversation-session]');
        var id = holder ? holder.getAttribute('data-conversation-session') : null;
        if (previousSession && id === previousSession) continue;
        var el = roots[i].querySelector(INPUT);
        if (el && visible(el)) return el;
      }
      return null;
    }, 60000, '新会话输入框');
  }

  function hasText(marker) {
    var roots = activeScrollers();
    if (!roots.length) {
      var fallback = document.querySelector(SCROLL);
      if (fallback) roots = [fallback];
    }
    for (var i = 0; i < roots.length; i++) {
      if ((roots[i].textContent || '').indexOf(marker) >= 0) return true;
    }
    return false;
  }
  function buildResult() {
    return {
      fcpMs: B.fcpMs == null ? null : B.fcpMs,
      sessionId: B.sessionId || null,
      submitVia: B.submitVia || null,
      inputInfo: B.inputInfo || null,
      streamMs: B.streamMs == null ? null : B.streamMs,
      sendToStreamMs: B.sendToStreamMs == null ? null : B.sendToStreamMs,
      marks: B.marks,
      errors: B.errors,
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
      userAgent: navigator.userAgent,
      stream: {
        longTasks: B.streamLongTaskSummary || null,
        frames: summarizeFrames(B.streamFrames),
        heap: summarizeHeap(B.streamHeap)
      },
      sendToSettle: {
        longTasks: B.sendLongTaskSummary || null,
        frames: summarizeFrames(B.sendFrames)
      },
      capture: {
        longTasks: B.totalLongTaskSummary || null,
        frames: summarizeFrames(B.totalFrames)
      },
      scroll: {
        longTasks: B.scrollLongTaskSummary || null,
        frames: summarizeFrames(B.scrollFrames)
      },
      debug: B.debug || null,
      dom: B.dom || null
    };
  }

  function finish() {
    try { clearInterval(heapTimer); } catch (e) { }
    try { B.capturingFrames = false; } catch (e) { }
    if (B.errors.length) {
      try {
        var btns = [];
        var nodes = document.querySelectorAll('button, [role="button"], a[href]');
        for (var i = 0; i < nodes.length && btns.length < 60; i++) {
          if (visible(nodes[i])) btns.push(nameOf(nodes[i]).slice(0, 48));
        }
        B.dom = {
          buttons: btns,
          text: ((document.body && document.body.innerText) || '').replace(/\s+/g, ' ').slice(0, 3000)
        };
      } catch (e) { }
    }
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
      B.sessionId = activeSessionId();
      if (hasText(BEGIN)) throw new Error('新会话里出现了上一轮的基准标记，无法作为干净样本');
      await sleep(1500);

      B.longTasks = [];
      B.frames = [];
      B.capturingFrames = true;
      var streamStart = now();
      B.streamStart = streamStart;
      var input = await typePrompt();
      if (!input) throw new Error('找不到输入框');
      try {
        B.inputInfo = {
          tag: input.tagName,
          contentEditable: !!input.isContentEditable,
          text: ((input.textContent || input.value || '') + '').slice(0, 80)
        };
      } catch (e) { }
      B.submitVia = await submit();
      mark('sent');
      B.sentAt = now();
      B.sentTaskBase = B.longTasks.length;
      B.sentFrameBase = B.frames.length;
      await waitFor(function () { return hasText(BEGIN); }, 180000, '流式正文开始', 200);
      mark('streamBegin');
      B.sendToStreamMs = Math.round(now() - B.sentAt);
      B.streamBeginAt = now();
      // 流式阶段指标从正文首个分片出现开始算；发送到首片之间的等待单独记为 sendToStreamMs。
      B.streamTaskBase = B.longTasks.length;
      B.streamFrameBase = B.frames.length;
      B.streamHeapBase = heapSamples.length;
      await waitFor(function () { return hasText(END); }, 240000, '流式正文结束', 200);
      mark('streamEndDom');
      await waitFor(function () { return !document.querySelector('[data-streaming]'); }, 20000, '流式指示结束', 200)
        .catch(function () { });
      B.streamMs = Math.round(now() - B.streamBeginAt);
      B.capturingFrames = false;
      B.totalFrames = B.frames.slice();
      B.totalLongTaskSummary = summarizeLongTasks(B.longTasks.slice());
      B.streamFrames = B.frames.slice(B.streamFrameBase || 0);
      B.streamLongTaskSummary = summarizeLongTasks(B.longTasks.slice(B.streamTaskBase || 0));
      B.streamHeap = heapSamples.slice(B.streamHeapBase || 0);
      B.sendFrames = B.frames.slice(B.sentFrameBase || 0);
      B.sendLongTaskSummary = summarizeLongTasks(B.longTasks.slice(B.sentTaskBase || 0));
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
