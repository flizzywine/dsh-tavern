// 判断图片地址是否为本地或同源安全地址（避免跨域污染 Canvas 像素读取）。
export function isLocalImageUrl(v) {
  if (typeof v !== 'string' || !v) return false
  if (/^(?:data:image\/|blob:|\/(?!\/))/i.test(v)) return true
  try {
    return typeof location !== 'undefined' && new URL(v, location.href).origin === location.origin
  } catch {
    return false
  }
}
