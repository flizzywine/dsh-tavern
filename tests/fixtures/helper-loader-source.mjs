export function helperLoaderBootstrap(html) {
  const match = html.match(/<script data-dsh-tavern-helper-loader>([\s\S]*?)<\/script>/)
  if (!match) throw new Error('Missing Helper loader bootstrap')
  return match[1]
}
// The loader first installs the embedded card image reader; a VM run gives it inert DOM globals.
export function embeddedImageGlobals(document = { baseURI: 'http://127.0.0.1:3081/' }) {
  document.documentElement ??= { nodeType: 1, getAttribute: () => null, querySelectorAll: () => [] }
  return { document, URL, setTimeout, clearTimeout, addEventListener() {}, parent: { postMessage() {} },
    HTMLImageElement: class { get src() { return '' } set src(value) {} }, MutationObserver: class { observe() {} } }
}
export function helperLoaderSource(html) {
  return JSON.parse(helperLoaderBootstrap(html).match(/\}\)\((.*)\);$/)[1])
}
