import { pathToFileURL } from 'node:url'
import { buildPluginClient } from '../../shared/build-plugin-client.mjs'

const root = new URL('./', import.meta.url)

export const CLIENT_SOURCE_FILES = [
  'styles.js',
  'shared.js',
  'panel.js',
  'main.js'
]

function assertClientContract(text) {
  if (!/\.registerPanel\s*\(/.test(text)) {
    throw new Error('client.js 契约失败：缺少 ui.registerPanel（叙事阻尼器面板）')
  }
  if (!/narrative-damper:update/.test(text)) {
    throw new Error('client.js 契约失败：缺少 narrative-damper:update 宿主通信调用')
  }
  if (/narrative-damper:(set-key|test)/.test(text)) {
    throw new Error('client.js 契约失败：决策连接与密钥只在模型页管理')
  }
}

export async function buildNarrativeDamperClient({ check = false, packageRoot = root } = {}) {
  return buildPluginClient({
    id: 'dsh-tavern-narrative-damper',
    files: CLIENT_SOURCE_FILES,
    styleConst: 'TND_CSS',
    cssPrefix: 'tnd-',
    check, packageRoot, assertContract: assertClientContract,
    preambleLines: [
      '    try {',
      "      React = require('react')",
      '    } catch (error) {',
      "      try { console.warn('[dsh-tavern-narrative-damper] React 不可用，浏览器界面已禁用:', error && error.message) } catch {}",
      '      exports.apply = () => {}',
      '      exports.inject = []',
      '      return module.exports',
      '    }',
      '    const h = React.createElement',
      '    const { Fragment, useEffect, useState } = React',
    ],
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const res = await buildNarrativeDamperClient({ check: process.argv.includes('--check') })
  console.log(res.changed ? 'built dsh-tavern-narrative-damper/client.js' : 'up to date')
}
