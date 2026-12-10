---
name: dsh-tavern-contribute
description: "Contribute to the flizzywine/dsh-tavern repository: run targeted tests, sync local CLI installs, follow AGENTS.md commit and push rules, and keep CDN/runtime packaging constraints. Use when editing this repo, verifying a fix, or preparing a PR."
---

# Contribute to dsh-tavern

Follow root `AGENTS.md` for process. This skill summarizes the agent-facing workflow.

## Tests

Run only related tests (full suite is for releases):

```sh
node bin/test-tavern.mjs tests/<related>.test.mjs [more files…]
```

Useful package scripts (root `package.json`): `test`, `check:client`, `check:mods`, `i18n:check`, e2e variants under `test:e2e*`. Prefer the smallest test that covers the changed surface.

## Sync a local CLI install

After changing runtime files, sync into the installed CLI then restart as a long-lived daemon:

```sh
node bin/dev-sync-cli.mjs
dsh-tavern restart
dsh-tavern status
```

`dev-sync-cli.mjs` copies the runtime paths listed in that script (`bin`, `config`, `presets`, `patches`, `tavern-plugin`, lockfiles, installers, …). Desktop sync uses `node bin/dev-sync-desktop.mjs` when needed.

## Git and review habits

- Conventional commits (`feat:`, `fix:`, `docs:`, `chore:`, …). Scope to the subsystem when helpful (`feat(cards): …`).
- Commit only task-related files; leave research notes local (`docs/research/`, `docs/verification/`, `docs/experiments/` are gitignored).
- Small clear bugs: fix, test, push, comment on the issue with commit and verification, then close.
- Pushing `main`: `git fetch origin` and rebase onto any new `origin/main` commits before push.
- Default remote for upstream work is `flizzywine/dsh-tavern`.

## Architecture pointers

| Topic | Start here |
| --- | --- |
| Domain terms / one-main-many-subs | `docs/architecture.md`, `CONTEXT.md` |
| Plugin open layer | `docs/plugin-design.md`, `docs/plugin-ecosystem.md` |
| Stage mods | `docs/mod-authoring.md` |
| User tools & skills persistence | `docs/user-extensions.md` |
| Product principles | `docs/product-design.md` |

Do not invent parallel story timelines or session stores: Story Timeline is authoritative; DSH sessions and UI are projections (`CONTEXT.md`).

## Publish / CDN (when touching installers or runtime archives)

See `.github/workflows/publish-runtime-manifest.yml` and `AGENTS.md` “发布与 CDN”. Single CDN package under 20,000,000 bytes; distribution tree under 50,000,000 bytes. Manifest bytes and SHA-256 must match published artifacts.
