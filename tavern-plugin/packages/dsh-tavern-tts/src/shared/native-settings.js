// Generated from Tavern host settings by build.mjs; do not edit.
// The one place the profile entry holding a context's sections is found; sections are read from its fiber and written to
// its id. A plugin mounted as a child of its entry (a deferred mount) shares the entry, not the entry's config: reading the
// child fiber's own config saw the defaults while the write replaced the entry's real section with them.
function ownerEntry(ctx) {
  // The owning loader entry is available before it appears in the editor's snapshot.
  const entry = ctx.fiber?.entry
    ?? ctx.get('configEditor')?.entries().find(row => row.fiber === ctx.fiber || row.fiber?.ctx?.fiber === ctx.fiber?.ctx?.fiber)
  if (!entry) throw new Error('Native settings owner is not a profile entry')
  return entry
}
function entryId(ctx) { return ownerEntry(ctx).options.id }
function entryConfig(ctx) { const fiber = ownerEntry(ctx).fiber; return fiber.effectiveConfig ?? fiber.config }

// Legacy providers own sections; 0.2.1+ forms own volatile fields of a profile entry.
// owner: the context of the profile entry whose config holds the section (default ctx); listeners stay on ctx. The
// stage plugin runs on its own fiber, but its sections (mod switches, engine, director probes) are dsh-tavern's.
export function installSettingsSection(ctx, provider, section, schema, defaults, hooks, owner = ctx) {
  if (typeof provider.installSection === 'function') return provider.installSection(ctx, section, schema, defaults, hooks)
  hooks.setSource(() => (hooks.validate || schema)(entryConfig(owner)?.[section]?.get() ?? defaults))
  ctx.on('settings/document-updated', ns => { if (ns === entryId(owner)) hooks.onChange?.() })
}

export function settingsSectionProvider(ctx, section, owner = ctx) {
  const provider = ctx.get('settings')
  if (!provider || typeof provider.installSection === 'function') return provider
  return {
    get writable() { return provider.writable !== false },
    describe() { return provider.describe().filter(row => row.ns === entryId(owner)).map(row => ({ ...row, ns: section, value: row.value[section] })) },
    async replace(name, value, revision) {
      if (name !== section || revision === undefined) throw new Error('Native settings section revision is unavailable')
      await provider.mutate(entryId(owner), [{ op: 'set', path: [section], value }], revision)
    },
  }
}

export const nativeSettingsEntryId = entryId
export const nativeSettingsEntryFiber = ctx => ownerEntry(ctx).fiber
