import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Load the runtime-cached ASCII-minified bundle when prepared by the service
// launcher; otherwise load the unbundled source directly (tests, dev, desktop).
const bundlePath = process.env.DSH_TAVERN_SERVER_BUNDLE
const target = bundlePath && bundlePath !== '0' && existsSync(bundlePath)
  ? pathToFileURL(bundlePath).href
  : './index.js'

const mod = await import(target)

export const Config = mod.Config
export const apply = mod.apply
export const createContextHost = mod.createContextHost
export const projectContextHistory = mod.projectContextHistory
export default mod
