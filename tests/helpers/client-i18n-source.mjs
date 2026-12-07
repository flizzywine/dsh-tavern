import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL('../../tavern-plugin/' + path, import.meta.url), 'utf8')
// Load the real client translator alongside standalone client fragments, with a deterministic default locale.
export const clientI18nSource = read('src/client/i18n.js')
  .replace('__TAVERN_LOCALE_ZH__', () => read('locales/zh.json'))
  .replace('__TAVERN_LOCALE_EN__', () => read('locales/en.json')) + '\nsetTavernLocaleOverride("zh");\n'

// Fragments share the same translator when their harnesses are composed on one page.
export const clientI18nBootstrap = `\nvar tavernT = globalThis.__dshTavernI18n?.t ?? (() => {\n${clientI18nSource}\nreturn tavernT;\n})();\n`
