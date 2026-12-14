import * as chevrotain from 'chevrotain'

export function createRequire() {
  return id => {
    if (id === 'chevrotain') return chevrotain
    throw new Error('Unsupported server-artifact require: ' + id)
  }
}
