// Recognize a narrow *startup path*, not two keywords anywhere in a script.
// Nothing is evaluated here. A match selects a bounded QuickJS shim; only
// the guest can observe whether this turn actually installed a wrapper.
const fn = node => ['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'].includes(node?.type);
const prop = node => node?.type === 'MemberExpression' ? (node.computed ? node.property.value : node.property.name) : undefined;
const globals = new Set(['window', 'self', 'globalThis']);
const scope = parent => ({ parent, bindings: new Map() });
const ref = (node, env) => ({ node, env });
const exhausted = Symbol('analysis limit');

export function hasDeferredFetchInstaller(tree) {
  let budget = 100000;
  const tick = () => { if (--budget < 0) throw exhausted; };
  const seen = [new WeakSet(), new WeakSet()];
  const pending = [{ root: tree, env: scope(null), deferred: false }];
  function lookup(env, name) {
    for (; env; env = env.parent) { tick(); if (env.bindings.has(name)) return env.bindings.get(name); }
    return undefined; // null = shadowed/unknown, undefined = unbound global
  }
  function pattern(env, node, value = null) {
    if (!node) return;
    tick();
    if (node.type === 'Identifier') env.bindings.set(node.name, value);
    else if (node.type === 'AssignmentPattern') pattern(env, node.left);
    else if (node.type === 'RestElement') pattern(env, node.argument);
    else if (node.type === 'ArrayPattern') for (const item of node.elements) pattern(env, item);
    else if (node.type === 'ObjectPattern') for (const item of node.properties) pattern(env, item.value ?? item.argument);
  }
  // `var` inside a nested block still shadows global names throughout this
  // function. Never infer a window/timer from such a shadowed identifier.
  function hoistVars(root, local) {
    const nodes = [root];
    while (nodes.length) {
      const node = nodes.pop(); tick();
      if (fn(node) || node.type === 'ClassDeclaration' || node.type === 'ClassExpression') continue;
      if (node.type === 'VariableDeclaration' && node.kind === 'var') {
        for (const decl of node.declarations) pattern(local, decl.id);
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) { for (const item of value) if (item?.type) nodes.push(item); }
        else if (value?.type) nodes.push(value);
      }
    }
  }
  function block(parent, statements) {
    const env = scope(parent);
    for (const st of statements) {
      tick();
      if (st.type === 'FunctionDeclaration') pattern(env, st.id, ref(st, env));
      else if (st.type === 'ClassDeclaration') pattern(env, st.id);
      else if (st.type === 'VariableDeclaration') for (const decl of st.declarations) {
        pattern(env, decl.id, st.kind === 'const' && decl.init ? ref(decl.init, env) : null);
      }
    }
    return env;
  }
  // Follow immutable direct bindings, including an argument passed to a local
  // installer. Dynamic name/property dispatch is deliberately not inferred.
  function resolve(node, env) {
    for (let depth = 0; node && depth < 12; depth++) {
      tick();
      if (node.type !== 'Identifier') return ref(node, env);
      const bound = lookup(env, node.name);
      if (bound === undefined) return ref(node, env);
      if (!bound) return {};
      ({ node, env } = bound);
    }
    return {};
  }
  function isWindow(node, env) {
    const resolved = resolve(node, env).node;
    return resolved?.type === 'GlobalWindow' || resolved?.type === 'Identifier' && globals.has(resolved.name);
  }
  function invoke(binding, args, env) {
    const local = scope(binding.env), target = binding.node;
    if (target.id) pattern(local, target.id, binding);
    target.params.forEach((param, i) => pattern(local, param, args[i] ? ref(args[i], env) : null));
    return local;
  }
  function returned(call, env) {
    const binding = resolve(call.callee, env);
    if (!fn(binding.node)) return {};
    const local = invoke(binding, call.arguments, env), body = binding.node.body;
    if (body.type !== 'BlockStatement') return ref(body, local);
    const last = body.body.at(-1);
    return last?.type === 'ReturnStatement' ? ref(last.argument, block(local, body.body)) : {};
  }
  function includesWindow(node, env, depth = 0) {
    if (!node || depth > 8) return false;
    ({ node, env } = resolve(node, env));
    if (node?.type === 'ArrayExpression') return node.elements.some(item => isWindow(item, env));
    if (node?.type === 'ConditionalExpression') return includesWindow(node.consequent, env, depth + 1) && includesWindow(node.alternate, env, depth + 1);
    if (node?.type === 'CallExpression') { const r = returned(node, env); return includesWindow(r.node, r.env, depth + 1); }
    return false;
  }
  function wrapper(node, env, depth = 0) {
    if (!node || depth > 8) return false;
    ({ node, env } = resolve(node, env));
    if (fn(node)) return !node.generator;
    if (node?.type === 'CallExpression') { const r = returned(node, env); return wrapper(r.node, r.env, depth + 1); }
    const key = prop(node);
    if (typeof key !== 'string') return false;
    // e.g. const patch = makePatch(original); target.fetch = patch.wrapped,
    // where makePatch actually returns an object containing a local function.
    let obj = resolve(node.object, env);
    if (obj.node?.type === 'CallExpression') obj = returned(obj.node, obj.env);
    if (obj.node?.type !== 'ObjectExpression' || obj.node.properties.some(p => p.type !== 'Property' || p.computed)) return false;
    const field = obj.node.properties.findLast(p => (p.key.name ?? p.key.value) === key);
    return field?.kind === 'init' && wrapper(field.value, obj.env, depth + 1);
  }
  function enqueue(binding, args, env, deferred) {
    if (!fn(binding.node) || binding.node.generator || seen[+deferred].has(binding.node)) return;
    seen[+deferred].add(binding.node);
    pending.push({ root: binding.node.body, env: invoke(binding, args, env), deferred });
  }
  try {
    for (let i = 0; i < pending.length; i++) {
      const { root, env: initial, deferred } = pending[i];
      hoistVars(root, initial);
      const stack = [ref(root, initial)];
      while (stack.length) {
        tick();
        let { node, env } = stack.pop();
        if (fn(node) || ['ClassDeclaration', 'ClassExpression', 'WithStatement'].includes(node.type)) continue;
        if (node.type === 'Program' || node.type === 'BlockStatement') {
          env = block(env, node.body);
          for (const st of node.body) {
            stack.push(ref(st, env));
            if (['ReturnStatement','ThrowStatement','BreakStatement','ContinueStatement'].includes(st.type)) break;
          }
          continue;
        }
        if (node.type === 'CatchClause') { env = scope(env); pattern(env, node.param); }
        if (node.type === 'ForOfStatement') {
          const decl = node.left;
          if (decl.type === 'VariableDeclaration') {
            const local = scope(env);
            for (const item of decl.declarations) pattern(local, item.id, decl.kind === 'const' && includesWindow(node.right, env) ? ref({ type: 'GlobalWindow' }, env) : null);
            stack.push(ref(node.right, env), ref(node.body, local)); continue;
          }
        }
        if (node.type === 'LogicalExpression' && node.left.type === 'Literal') {
          const v = node.left.value;
          if (node.operator === '&&' ? v : node.operator === '||' ? !v : v == null) stack.push(ref(node.right, env));
          continue;
        }
        if ((node.type === 'IfStatement' || node.type === 'ConditionalExpression') && node.test.type === 'Literal') {
          const live = node.test.value ? node.consequent : node.alternate;
          if (live) stack.push(ref(live, env));
          continue;
        }
        if (deferred && node.type === 'AssignmentExpression' && node.operator === '=') {
          const left = node.left;
          if ((left.type === 'Identifier' && left.name === 'fetch' && lookup(env, 'fetch') === undefined ||
              prop(left) === 'fetch' && isWindow(left.object, env)) && wrapper(node.right, env)) return true;
        }
        if (node.type === 'CallExpression') {
          const callee = node.callee, args = node.arguments;
          const timer = callee.type === 'Identifier' ? callee.name === 'setTimeout' && lookup(env, callee.name) === undefined
            : prop(callee) === 'setTimeout' && isWindow(callee.object, env);
          if (timer && (args.length === 1 || args[1]?.type === 'Literal' && args[1].value === 0)) {
            enqueue(resolve(args[0], env), args.slice(2), env, true);
          } else enqueue(resolve(callee, env), args, env, deferred);
        }
        for (const child of Object.values(node)) {
          if (Array.isArray(child)) { for (const item of child) if (item?.type) stack.push(ref(item, env)); }
          else if (child?.type) stack.push(ref(child, env));
        }
      }
    }
  } catch (e) { if (e !== exhausted) throw e; }
  return false;
}
