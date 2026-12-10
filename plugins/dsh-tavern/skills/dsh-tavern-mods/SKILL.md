---
name: dsh-tavern-mods
description: "Author or review DSH Tavern stage mods under tavern-plugin/mods/<name>/: mod.json contract, plugin.mjs registration, runtime/stage/client layout, activation switch vs card-declared, and structure tests. Use when adding dice/phone/timer-style stage features — not for general tavern plugins."
---

# Stage mods

Stage **mods** are optional galgame-stage features (dice, phone, text cards, timers). They are **not** the same as Tavern plugins that use `ctx.tavern` / `ctx.tavernUi` (use the `dsh-tavern-plugin` skill for those).

Contract: `docs/mod-authoring.md`. Mechanical checks: `tests/mod-structure.test.mjs`. Domain validation: `tavern-plugin/lib/domain/mod-system-contract.js`.

## Layout

First-party mods live at `tavern-plugin/mods/<name>/` with id `dsh.<name>`:

```text
tavern-plugin/mods/<name>/
  mod.json          # sole manifest
  package.json      # name === mod.json packageName; exports → plugin.mjs
  plugin.mjs        # Cordis apply(ctx); register this mod's interfaces only here
  runtime.js        # host-side pure logic preferred
  stage.js          # optional director hooks (auto-discovered)
  tools.js          # optional foreground tools (auto-discovered)
  client/stage.cjs  # optional stage views (+ stage.css)
  prompts/ assets/ README.md
```

Rules:

- Import only files inside the mod folder and `tavern-plugin/packages/dsh-presentation-protocol/src/`. Cross-mod calls go through declared mod APIs, not direct imports.
- Host helpers for mods are exposed only via `tavern-plugin/lib/mod-library.js` (injected); do not scrape random Tavern internals.
- Outside code must not import a specific first-party mod id. Stage loads mods; when stage is off, mod code does not run (except tools frozen at boot).

## Manifest essentials

`mod.json` uses `format: "dsh-tavern-mod"`, `schemaVersion: 5`, semantic `version`, and `entry: "plugin.mjs"`. Groups cover identity, dependencies, settings schema, assets/lamps, director commands & performances, permissions/model slots, and `provides`.

Activation:

- `switch` (default): player four-state switch (global/card on/off). New installs start globally **off**.
- `card`: card-declared engine interface; no player global switch — only a card (or its skin) that lists the mod enables it.

There is no “default on” field in the manifest; the host owns switches.

## Verify

```sh
node bin/test-tavern.mjs tests/mod-structure.test.mjs
# plus any mod-specific tests you add
```

Card-author notes for declared mods: `presets/tavern/skills/stage/references/mod-card-declared.md`. Player-facing stage skill: `presets/tavern/skills/stage/SKILL.md`.
