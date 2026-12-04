const labels = {
  constantWorldbook: '固定世界书', worldbook: '本轮世界书（含检索结果）',
  writingRequirements: '本轮写作要求与指导', state: '生成前状态（会话变量、楼层变量、姿态）',
};

// A positive result means the complete text occurs in the compiled model input,
// not that a specific source supplied it or a provider/model consumed it.
export function inspectMaterialDelivery(expected, request) {
  const pending = new Map(Object.entries(expected).filter(([, text]) => text?.trim()));
  const materialDelivery = Object.fromEntries([...pending.keys()].map(key => [key, 'unconfirmed']));
  function match(text, exact = false) {
    for (const [key, needle] of pending) {
      if (exact ? text === needle : text.includes(needle)) {
        materialDelivery[key] = 'found'; pending.delete(key);
      }
    }
  }

  // Nested JSON string values are common in tool results and history calls.
  // Keep this optional, non-blocking diagnostic bounded even for opaque blobs.
  const maxField = 1024 * 1024;
  let parseChars = 8 * maxField, nodes = 65536, comparisons = 65536;
  const structured = new Map();
  for (const [key, text] of pending) {
    if (text.length > maxField || !/^\s*(?:\[|\{)/.test(text)) continue;
    try { structured.set(key, JSON.parse(text)); } catch { /* JSON-looking prose */ }
  }
  // Compare JSON snapshots as data too: key order and indentation are not
  // changes, but a missing variable, different type or array order is.
  function sameJson(a, b, depth = 0) {
    if (--comparisons < 0 || depth > 32) return false;
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    let count = 0;
    for (const key in a) {
      if (!Object.hasOwn(b, key) || !sameJson(a[key], b[key], depth + 1)) return false;
      count++;
    }
    for (const key in b) if (--count < 0) return false;
    return count === 0;
  }
  function visit(value, depth) {
    if (!pending.size || depth > 32 || nodes <= 0) return;
    if (typeof value === 'string') scan(value, depth);
    else if (value && typeof value === 'object') {
      for (const [key, snapshot] of structured) {
        if (pending.has(key) && comparisons > 0 && sameJson(snapshot, value)) {
          materialDelivery[key] = 'found'; pending.delete(key);
        }
      }
      for (const key in value) {
        if (!pending.size || --nodes <= 0) break;
        if (Object.hasOwn(value, key)) visit(value[key], depth + 1);
      }
    }
  }
  function scan(text, depth = 0) {
    if (!pending.size || !text) return;
    if (!/^\s*(?:\[|\{|")/.test(text)) { match(text); return; }
    // Literal JSON is also valid host material (notably the state snapshot).
    match(text, true);
    if (!pending.size || nodes <= 0 || depth >= 32 || text.length > maxField || text.length > parseChars) return;
    parseChars -= text.length;
    let parsed;
    try { parsed = JSON.parse(text); } catch { match(text); return; }
    visit(parsed, depth + 1); // Inspect values, not JSON keys or protocol metadata.
  }
  for (const message of request.messages) {
    if (!pending.size) break;
    scan(message.content);
    for (const call of message.tool_calls || []) scan(call.function.arguments);
  }
  for (const tool of request.tools || []) scan(tool.description);

  const warning = pending.size ? '材料送达检查：无法确认以下材料的完整原文已进入最终请求：'
    + [...pending.keys()].map(key => labels[key]).join('、') + '。预设可能已改写或省略这些材料；本检查不补发，也不阻断生成。' : undefined;
  return { materialDelivery, warning };
}
