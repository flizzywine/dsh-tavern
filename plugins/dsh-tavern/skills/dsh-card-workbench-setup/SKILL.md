---
name: dsh-card-workbench-setup
description: >-
  Initialize a scoped DSH Tavern card workbench in a chosen directory for AGY or Codex, mounting Tavern card skills and MCP tools on demand without global pollution. Use when the user asks to set up a card workbench, mount DSH card tools, or author/edit character cards in an external agent.
---

# DSH Tavern Card Workbench Setup

Mount DSH Tavern's built-in card authoring skills (`presets/tavern/skills`) and card workbench MCP tools (`tavern_*`) into a single workspace directory for AGY and Codex, leaving all other projects untouched.

## Prerequisites

Check that `dsh-tavern` is installed and supports `card`:

```sh
dsh-tavern card --help
```

- If `dsh-tavern` is not installed yet, guide the user to install it first (see `dsh-tavern-cli` or the repository README).
- If running directly from a local checkout of `dsh-tavern`, use `node <repo>/bin/dsh-tavern.mjs card ...` instead of `dsh-tavern card ...`.

## Steps

1. **Choose the workspace directory**:
   - Use the directory the user specified (for example `~/tavern-cards` or the current folder).
   - If the user did not specify one and the current folder is an unrelated code repository, suggest creating a dedicated directory such as `~/tavern-cards` first.
2. **Initialize the scoped workspace**:
   ```sh
   dsh-tavern card workspace init "<target-dir>"
   ```
   - Pass `--data-dir "<dir>"` only if the user wants an isolated card library instead of their default DSH Tavern data directory.
   - Pass `--force` to refresh existing workspace configs (for example after reinstalling or moving `dsh-tavern`).
3. **Verify generated files and next step**:
   - `<target-dir>/.agents/plugins/dsh-card-workbench/{plugin.json,mcp_config.json}` — AGY workspace MCP plugin
   - `<target-dir>/.agents/skills` — symlink to DSH Tavern's `presets/tavern/skills` (shared by AGY and Codex, no duplication; falls back to `.agents/skills.json` if symlinks are unavailable)
   - `<target-dir>/.codex/config.toml` — Codex workspace `[mcp_servers.dsh-card-workbench]` entry
   - Tell the user to open or start a new AGY / Codex session inside `<target-dir>` so the card skills and `tavern_*` MCP tools load automatically.
