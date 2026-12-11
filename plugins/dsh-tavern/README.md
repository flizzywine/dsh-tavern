# DSH Tavern agent plugin

Shared agent skills for this repository: the `dsh-tavern` CLI, automated gameplay testing (`dsh-tavern play`), scoped card workbench setup (`dsh-tavern card workspace init` / `card mcp`), Tavern plugin and stage-mod authoring, and contribute workflows. Claude Code, Codex, and AGY all install the same skill tree under `skills/`.

This plugin does not launch a global MCP server by itself; when you want DSH Tavern's card authoring skills and `tavern_*` MCP tools in a dedicated folder, run `dsh-tavern card workspace init <dir>` (or ask your agent to initialize the card workbench).

## Install

Generic agent-skills marketplace (preferred):

```sh
# From a checkout of flizzywine/dsh-tavern, or after adding the repo marketplace:
# enable the dsh-tavern plugin listed in .agents/plugins/marketplace.json
```

Claude Code:

```sh
claude plugin marketplace add flizzywine/dsh-tavern
claude plugin install dsh-tavern@dsh-tavern
```

Codex: add `flizzywine/dsh-tavern` as a marketplace and enable `dsh-tavern@dsh-tavern`.
