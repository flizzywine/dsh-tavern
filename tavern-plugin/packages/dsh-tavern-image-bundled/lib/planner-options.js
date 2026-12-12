/** Planner temperature: 0 is a valid choice (`|| 1` used to turn it into 1); blank, non-numeric or out-of-range input falls back to 1. */
export function plannerTemperatureOf(value) {
  if (typeof value === 'string' && !value.trim() || value === null || value === undefined || typeof value === 'boolean') return 1
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 && n <= 2 ? n : 1
}

export function validateInstructionText(value, requiredString = false) {
  if (requiredString ? typeof value !== 'string' : (value === undefined ? false : typeof value !== 'string')) throw new Error('instruction 必须是字符串')
  const instruction = String(value ?? '').trim()
  if (instruction.length > 2000) throw new Error('instruction 不能超过 2000 个字符')
  return instruction
}

export function sizeLabel(size) {
  if (typeof size === 'string') return /^\d+x\d+$/.test(size) ? size : ''
  return size && Number.isFinite(size.width) && Number.isFinite(size.height) ? size.width + 'x' + size.height : ''
}
