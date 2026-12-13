// Browser binaries omitted from runtime.zip because they are fetched and SHA-256-verified on demand
// (see tavern-plugin/lib/domain/tavern-runtime-assets.js). The release manifest and that catalog must agree:
// anything excluded here has to stay downloadable, or installed copies answer 503 for it.
const prefix = 'tavern-plugin/lib/vendor/runtime-assets/'

export function excludedRuntimeAsset(portable) {
  if (!portable.startsWith(prefix)) return false
  const relative = portable.slice(prefix.length)
  return /^fontawesome\/webfonts\/.*\.(?:ttf|woff2)$/i.test(relative)
    || /^three\/build\/three\.(?:core|module)\.js$/i.test(relative)
    || relative === 'pixi/pixi.min.js'
}
