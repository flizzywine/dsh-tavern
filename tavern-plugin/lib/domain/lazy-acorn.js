import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
let acornMod

function loadAcorn() {
  return (acornMod ??= require('acorn'))
}

export function parse(input, options) {
  return loadAcorn().parse(input, options)
}

export function tokenizer(input, options) {
  return loadAcorn().tokenizer(input, options)
}
