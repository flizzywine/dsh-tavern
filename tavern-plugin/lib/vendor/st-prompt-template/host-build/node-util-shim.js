const hasSlot = fn => value => {
  if (typeof value !== 'object' || value === null) return false
  try { fn.call(value); return true } catch { return false }
}

export const types = {
  isNumberObject: hasSlot(Number.prototype.valueOf),
  isStringObject: hasSlot(String.prototype.valueOf),
  isBooleanObject: hasSlot(Boolean.prototype.valueOf),
  isBigIntObject: hasSlot(BigInt.prototype.valueOf)
}
