import { pathToFileURL } from 'node:url'
import { buildPluginClient } from '../../shared/build-plugin-client.mjs'
import {
  PLOT_COMPASS_MAX_GOAL_LENGTH,
  PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH
} from './lib/plot-compass.js'

const root = new URL('./', import.meta.url)

export const CLIENT_SOURCE_FILES = ['styles.js', 'panel.js', 'main.js']

function assertClientContract(text) {
  if (!/\.registerPanel\s*\(/.test(text)) throw new Error('client.js 契约失败：缺少 ui.registerPanel（剧情罗盘面板）')
  if (!/plot-compass:state/.test(text)) throw new Error('client.js 契约失败：缺少 plot-compass:state 宿主通信调用')
}

export async function buildPlotCompassClient({ check = false, packageRoot = root } = {}) {
  return buildPluginClient({
    id: 'dsh-tavern-plot-compass',
    files: CLIENT_SOURCE_FILES,
    styleConst: 'PC_CSS_TEXT',
    cssPrefix: 'pc-',
    assertContract: assertClientContract,
    preambleLines: [
      '    let ReactDOM = null',
      '    try {',
      "      React = require('react')",
      '    } catch (error) {',
      "      try { console.warn('[dsh-tavern-plot-compass] React 不可用，浏览器界面已禁用:', error && error.message) } catch {}",
      '      exports.apply = () => {}',
      '      exports.inject = []',
      '      return module.exports',
      '    }',
      "    try { ReactDOM = require('react-dom') } catch {}",
      '    const h = React.createElement',
      '    const { Fragment, useEffect, useState } = React',
      `    const PC_GOAL_RECOMMENDED_LENGTH = ${PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH}`,
      `    const PC_GOAL_MAX_LENGTH = ${PLOT_COMPASS_MAX_GOAL_LENGTH}`,
    ],
    check,
    packageRoot,
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const res = await buildPlotCompassClient({ check: process.argv.includes('--check') })
  console.log(res.changed ? 'built dsh-tavern-plot-compass/client.js' : 'up to date')
}
