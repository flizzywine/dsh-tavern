// Generated from dsh-tavern-image-bundled by build.mjs; do not edit.
// The caller supplies the transport and model family filter.
export async function geminiCatalogue(endpoint, readPage, accepts, firstPage) {
  const url = new URL(endpoint), models = new Map(), tokens = new Set()
  for (;;) {
    const page = tokens.size === 0 && firstPage ? firstPage : await readPage(url.href)
    for (const row of page.models || []) {
      const id = row.name?.replace(/^models\//, '')
      if (id && accepts(id) && row.supportedGenerationMethods?.includes('generateContent')) {
        models.set(id, {id, label: row.displayName || id})
      }
    }
    if (!page.nextPageToken) return [...models.values()]
    if (tokens.has(page.nextPageToken)) throw new Error('Gemini 模型目录分页无效')
    tokens.add(page.nextPageToken)
    url.searchParams.set('pageToken', page.nextPageToken)
  }
}
