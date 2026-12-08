import { pathToFileURL } from 'node:url'
import { buildPluginClient } from '../../shared/build-plugin-client.mjs'

const root = new URL('./', import.meta.url)

/* 固定拼接顺序：先常量/样式/桥接/基础组件，再挂件、工作台与两个标签页，最后注册与导出 */
export const CLIENT_SOURCE_FILES = [
  'presets.js',
  'styles.js',
  'bridge.js',
  'uikit.js',
  'monogatari.js',
  'dice-3d.js',
  'widgets.js',
  'pre-send-gate.js',
  'workbench.js',
  'tab-checks.js',
  'tab-settings.js',
  'main.js',
]

function assertClientContract(text) {
  if (!/\.registerPanel\s*\(/.test(text)) throw new Error('client.js 契约失败：缺少 ui.registerPanel（右侧栏插件卡片区工作台）')
  if (/registerComposerAction\s*\(/.test(text)) throw new Error('client.js 契约失败：仍存在 registerComposerAction（发送栏骰盘按钮必须移除）')
  if (/DicePadOverlay/.test(text)) throw new Error('client.js 契约失败：仍存在 DicePadOverlay 手投弹窗')
  if (/<textarea/i.test(text)) throw new Error('client.js 契约失败：出现裸 <textarea> 标签，请统一使用 FdArea 组件')
}

export async function buildFateDiceClient({ check = false, packageRoot = root } = {}) {
  return buildPluginClient({
    id: 'dsh-tavern-fate-dice',
    files: CLIENT_SOURCE_FILES,
    styleConst: 'CSS_TEXT',
    cssPrefix: 'fd-',
    staleMessage: 'fate-dice client.js 已过期，请运行 node build.mjs',
    assertContract: assertClientContract,
    preambleLines: [
      '    try {',
      "      React = require('react')",
      '    } catch (error) {',
      "      try { console.warn('[dsh-tavern-fate-dice] React 不可用，浏览器界面已禁用:', error && error.message) } catch {}",
      '      exports.apply = () => {}',
      '      exports.inject = []',
      '      return module.exports',
      '    }',
      '    const h = React.createElement',
      '    const { Fragment, useEffect, useMemo, useRef, useState } = React',
      '    let ReactDOM = null',
      '    let ReactDOMClient = null',
      "    try { ReactDOM = require('react-dom') } catch {}",
      "    try { ReactDOMClient = require('react-dom/client') } catch {}",
    ],
    check,
    packageRoot,
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const res = await buildFateDiceClient({ check: process.argv.includes('--check') })
  console.log(res.changed ? 'built dsh-tavern-fate-dice/client.js' : 'up to date')
}
