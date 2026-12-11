---
name: dsh-tavern-cli
description: "Operate the dsh-tavern CLI: install or switch hosts (cli/desktop/next/android), start/stop/restart/status/open, update, chat list/export, card mcp/workspace init, completion and man. Use when installing Tavern, diagnosing a running service, exporting offline chat logs, exposing the card workbench via MCP, or answering CLI/env questions."
---

# dsh-tavern CLI

DSH Tavern ships a single CLI entry `dsh-tavern` (see `bin/dsh-tavern.mjs` and `bin/cli-help.mjs`). Prefer these commands over inventing install paths or restarting random Node processes.

## Hosts

| Host | Meaning |
| --- | --- |
| `cli` | Standalone CLI runtime (Node.js 24.9+, pnpm); default data dir `~/.dsh-tavern` |
| `desktop` | Official DeepSeek Harness desktop |
| `next` | DSH NEXT profile |
| `android` | Android in-app install |

Install or switch:

```sh
dsh-tavern install --host cli
dsh-tavern help install
```

Omit `--host` to use `DSH_TAVERN_RUNTIME_HOST` / `DSH_TAVERN_HOST`, then the existing install, else `cli`. Re-install keeps character cards, sessions, and settings.

One-shot installers from the README use `DSH_TAVERN_HOST=cli|desktop|next` with the scripts published on `runtime-archive-main` (`install.sh` / `install.ps1`).

## Lifecycle

```sh
dsh-tavern start      # print URL; waits up to DSH_TAVERN_START_TIMEOUT (default 120s)
dsh-tavern status     # default action when no command is given; PID + URL when running
dsh-tavern open       # open the running service in a browser
dsh-tavern restart    # stop then start; keep data
dsh-tavern stop       # stop only the process this CLI started
dsh-tavern update     # check and apply update; preserves user data
```

`window` is desktop-only. CLI users should use `open`.

## Offline chat

No service required:

```sh
dsh-tavern chat list [--json] [--all]
dsh-tavern chat export <chatId|sessionId> [--out file.md] [--json]
```

Optional `--data-root` / `--dsh-home` override the host data directory.

## Card workbench MCP

Expose DSH Tavern's card workbench tools (`tavern_*`) over stdio MCP, or initialize a directory-scoped workspace for AGY and Codex without global installation:

```sh
dsh-tavern card workspace init [dir] [--data-dir <dir>] [--force]
dsh-tavern card mcp [--data-dir <dir>] [--card <cards/...>]
```

Default `--data-dir` uses the local DSH Tavern data directory so edited cards are immediately available in Tavern.

## Automated playtesting

Drive a running DSH Tavern service via isolated `test-<uuid>` sessions (start game, set foreground/background models and reasoning effort, send input, regenerate, inspect body and foreground/background traces):

```sh
dsh-tavern play --help
```

See the dedicated `dsh-tavern-playtest` skill for the full end-to-end workflow and JSON schema.

## Environment

| Variable | Role |
| --- | --- |
| `DSH_TAVERN_HOST` | Default install host |
| `DSH_TAVERN_PORT` | Service port (default 3081; auto-advances if free and unset) |
| `DSH_TAVERN_BIND` | Bind address (default `127.0.0.1`) |
| `DSH_TAVERN_CLI_HOME` | CLI data directory (default `~/.dsh-tavern`) |
| `DSH_TAVERN_NO_OPEN` | Skip auto-open browser on start |
| `DSH_TAVERN_START_TIMEOUT` | Seconds to wait for readiness |

Shell completion: `dsh-tavern completion bash|zsh|fish|powershell`. Full manual: `dsh-tavern man`.

## Docs

Product install paths: root `README.md` / `README.en.md`. Command source of truth: `bin/cli-help.mjs`. Wiki: https://github.com/flizzywine/dsh-tavern/wiki
