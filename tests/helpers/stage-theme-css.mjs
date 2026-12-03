// The stylesheets a mounted stage reads in production: the static theme, the runtime surface table
// (surfaces.js injects surfaces.css() at startup) and the stylesheet the stage client injects when it loads.
import { readdir, readFile } from 'node:fs/promises'
import surfaces from '../../tavern-plugin/src/client/surfaces.cjs'

const modsRoot = new URL('../../tavern-plugin/mods/', import.meta.url)

async function modStageCss() {
  const entries = (await readdir(modsRoot, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
  const parts = await Promise.all(entries.map(folder =>
    readFile(new URL(folder + '/client/stage.css', modsRoot), 'utf8').catch(error => (error?.code === 'ENOENT' ? '' : Promise.reject(error)))
  ))
  return parts.filter(Boolean).join('\n')
}

export async function stageThemeCss() {
  return await readFile(new URL('../../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8') + '\n' + surfaces.css() + '\n'
    + await readFile(new URL('../../tavern-plugin/packages/dsh-tavern-stage/src/client/themes.css', import.meta.url), 'utf8') + '\n' + await modStageCss()
}
