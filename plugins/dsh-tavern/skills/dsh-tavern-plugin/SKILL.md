---
name: dsh-tavern-plugin
description: "Write or fix DSH Tavern plugins that use ctx.tavern / ctx.tavernUi: media, markers, panels, prompt/settlement hooks, gameMode, and card-scoped plugins. Use when adding features under plugins/, packaging for Settings → DSH Tavern → Plugins, or extending the public plugin API."
---

# Tavern plugins

Third-party extensions live as folders under the **user data** plugins directory (not the git tree):

```text
~/.dsh/profile-data/tavern/data/plugins/<name>/
  package.json
  index.mjs          # host: ctx.tavern
  client.js          # optional browser: ctx.tavernUi
  assets/            # optional static files via tavernUi.assetUrl()
```

With `DSH_HOME` set, the data root is `$DSH_HOME/profile-data/tavern/data/`. In-repo examples live under `examples/`; first-party runtime code is `tavern-plugin/`. Do **not** put user plugins into `tools/` or `tools.cordis.yml` (those are Cordis tools only — see `docs/user-extensions.md`).

## Package shape

```json
{
  "name": "dsh-tavern-xxx",
  "version": "1.0.0",
  "type": "module",
  "exports": { ".": "./index.mjs", "./client": "./client.js" },
  "dsh": { "client": { "platform": "web", "inject": ["dsh-tavern-plugin"] } }
}
```

- `name` and `version` are required non-empty strings.
- Host entry is required even for UI-only plugins (`export function apply() {}`).
- Drop `"./client"` and `dsh` when there is no browser side.
- Avoid colliding with built-in package names such as `dsh-tavern-plugin`.

## Public surfaces

Use only the published APIs. Design overview: `docs/plugin-design.md`. Full interface docs ship as skill references under `presets/tavern/skills/tavern-plugin/references/` (`plugin-api.md`, `plugin-api-game.md`, `plugin-api-prompt.md`, `plugin-api-data.md`, `plugin-api-cards.md`, `plugin-api-ui.md`, recipes and publishing).

Rules of thumb:

- Call `ctx.tavern.*` / `ctx.tavernUi.*`; bind media and async work to the `gameId` / `turn` / `textVersion` the API gives you.
- Prefer **observe** and **add** hooks; **replace** hooks must return validated results or Tavern falls back.
- For official MVU, project the successful foreground tool value with `registerTool({ settlementResult })` and read `tick(ctx).toolSettlementResults` on the adopted reply. Check `capabilities.toolSettlementResults` for older hosts.
- Persist settings with `savePluginData`; secrets go in DSH credentials — never in the plugin folder that updates overwrite.
- New folders load host-side within seconds; host `index.mjs` edits need a full DSH restart; browser `client.js` hot-reloads. Always verify under **Settings → DSH Tavern → Plugins** and in a real game before claiming success.
- Wrap browser `apply` work in `try/catch` so a single plugin cannot fail the whole page boot.

## Related but different

| Kind | Where | Skill / doc |
| --- | --- | --- |
| Stage mods (dice, phone, …) | `tavern-plugin/mods/<name>/` | `dsh-tavern-mods` skill, `docs/mod-authoring.md` |
| Card Markdown / workbench skills | `presets/tavern/skills/` | built-in `create-skill`, `edit-card`, … |
| Interface skin | single `.css` | not a plugin |

Install for users: **Settings → DSH Tavern → Plugins** (GitHub URL or ZIP). Publishing checklist: `plugin-publishing.md` in the tavern-plugin skill references.
