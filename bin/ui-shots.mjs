// Run the same desktop runtime selection and preloads as the integration suite.
process.env.TAVERN_BROWSER_TESTS = '1'
process.env.TAVERN_PLUGIN_SHOTS ||= 'output/ui-native'
process.argv.splice(2, Infinity, 'tests/desktop-theme-browser.test.mjs', 'tests/mobile-plugin-controls-browser.test.mjs')
console.log('DSH UI 截图目录', process.env.TAVERN_PLUGIN_SHOTS)
await import('./test-tavern.mjs')
