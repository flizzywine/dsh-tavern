// Serialized into each QuickJS invocation. Nothing returned by this function is a host object.
export function createHelperStartup({ installBrowser, browserOptions, deny }) {
  const win = globalThis, makeFunction = Function;
  const states = new WeakMap();
  const getState = states.get.bind(states), setState = states.set.bind(states);
  class LocalAbortController {
    #state;
    constructor() {
      const state = this.#state = { aborted: false, reason: undefined, listeners: new Set() };
      const signal = Object.freeze({
        get aborted() { return state.aborted; },
        get reason() { return state.reason; },
        addEventListener(type, fn) { if (type === 'abort' && typeof fn === 'function' && !state.aborted) state.listeners.add(fn); },
        removeEventListener(type, fn) { if (type === 'abort') state.listeners.delete(fn); },
      });
      Object.defineProperty(this, 'signal', { value: signal, enumerable: true });
      setState(signal, state);
    }
    abort(reason) {
      const state = this.#state;
      if (state.aborted) return;
      state.aborted = true; state.reason = reason ?? new Error('Aborted');
      const callbacks = [...state.listeners]; state.listeners.clear();
      for (const fn of callbacks) fn.call(this.signal, { type: 'abort', target: this.signal });
    }
  }
  function signalState(signal) {
    const state = getState(signal);
    if (!state) return deny('仅接受沙箱自身创建的取消信号');
    return state;
  }

  let registrations = 0;
  function open() {
    // Lexical browser aliases live with this helper's callbacks, including fetch
    // hooks that execute after the next helper initializes. Do not switch global
    // timers or turn unrelated scripts in the group into bundled helpers.
    const scope = Object.create(win);
    scope.window = scope.self = scope.parent = scope.top = scope.globalThis = scope;
    installBrowser({ ...browserOptions, win: scope, isBundled: true, LocalAbortController });
    const timers = new Map(); let nextId = 0, initializing = true;
    scope.setTimeout = (fn, delay = 0, ...args) => {
      if (!initializing || typeof fn !== 'function' || delay !== 0) return deny('仅支持初始化阶段的零延迟回调');
      if (++registrations > 64) return deny('零延迟初始化回调超过每阶段 64 个');
      const id = ++nextId;
      timers.set(id, () => fn.apply(scope, args));
      return id;
    };
    scope.clearTimeout = id => { timers.delete(id); };
    // Periodic progress/UI counters are inert: no real clock or stream heartbeat.
    scope.setInterval = () => ++nextId;
    Object.defineProperty(scope, 'fetch', { get: () => win.fetch, set: fn => { win.fetch = fn; } });
    const keys = Object.keys(scope);
    // Evaluate as script code in QuickJS, retaining the completion value (async
    // initialization), lexical declarations, and the private browser aliases.
    const run = makeFunction(...keys, 'return eval(arguments[arguments.length - 1])').bind(scope, ...keys.map(k => scope[k]));
    return {
      run,
      get pending() { return timers.size > 0; },
      next() {
        const [id, fn] = timers.entries().next().value;
        timers.delete(id);
        return fn();
      },
      close() { initializing = false; timers.clear(); },
    };
  }
  return { LocalAbortController, signalState, open };
}
