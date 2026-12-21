// 世界书常驻条目与整本默认注入位置定义：
//
// 'prefix' — 注入头部（会话系统提示前缀缓存），跳过关键词/冷却/语义筛选且不计预算；含变量/模板/随机的条目仍走尾部。
// 'tail'   — 注入尾部（紧贴最新消息），跳过关键词/冷却/语义筛选，但仍计入 Token 预算。
//
// 仅对常驻条目（constant === true）开放生效；非常驻条目忽略该字段，按触发词/相关性命中后注入尾部。
// 旧数据中的 'auto' 或空值按默认 'prefix'（注入头部）处理。
// 值保存在条目的 `extensions.tavern_channel` 中（整本默认保存在文档根的 `extensions.tavern_channel`），
// 以便 SillyTavern 导入导出往返保留；视图将其暴露为 `channel`。
const str = value => value == null ? '' : String(value)

export const WORLD_BOOK_CHANNELS = Object.freeze(['prefix', 'tail'])

/**
 * 规范化世界书注入位置取值，`'tail'` 保持 `'tail'`，其余（含旧版 `'auto'` 或空值）回退为 `'prefix'`。
 */
export function worldBookChannelValue(value) {
  return str(value) === 'tail' ? 'tail' : 'prefix'
}

/**
 * 读取条目的有效注入位置，兼容视图投影（`channel` / `tavernChannel`）与原始文档条目（`extensions.tavern_channel`）。
 */
export function worldBookChannel(entry) {
  const extensions = entry?.extensions
  const extensionChannel = extensions && typeof extensions === 'object' ? extensions.tavern_channel : undefined
  return worldBookChannelValue(entry?.channel ?? entry?.tavernChannel ?? extensionChannel)
}

/**
 * 读取整本世界书的默认注入位置，存于文档根的 `extensions.tavern_channel`
 *（同时兼容手写世界书根级的 `channel` 字段）。
 */
export function worldBookDefaultChannel(book) {
  const extensions = book?.extensions
  const extension = extensions && typeof extensions === 'object' ? extensions.tavern_channel : undefined
  return worldBookChannelValue(book?.channel ?? extension)
}
