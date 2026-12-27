import { prompt } from '../prompt-catalog.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

export function resourceWorkspaceContext(value, projection, template = prompt('card-workspace')) {
  const root = str(value).trim()
  if (root === '') return ''
  const paths = projection && typeof projection === 'object'
    ? '- Projections: `' + str(projection.specPath) + '` (formats), `' + str(projection.contextPath) + '` (session), `' + str(projection.bindingsPath) + '` (bindings), `' + str(projection.diagnosticsPath) + '` (diagnostics).'
    : ''
  const variables = { resourceRoot: JSON.stringify(root), projectionPaths: paths }
  return str(template)
    .replace(/\{\{(resourceRoot|projectionPaths)\}\}/g, (_, key) => variables[key])
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n\n(- `\.tavern\/`)/g, '\n$1')
    .trim()
}
