<p align="center">
  <a href="README.md">中文</a> | <strong>English</strong>
</p>

<p align="center">

> **Desktop supports official DeepSeek Harness 0.2.x / 0.3.x and DSH NEXT.** DSH `0.4.0-alpha.1` / `0.4.0-alpha.2` / `0.4.0-rc.1` / `0.4.0-rc.2` / `0.4.1-alpha.1` / `0.4.1-alpha.2` are available as compatibility previews. See [Quick Start](#quick-start) for installation steps.
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/flizzywine/dsh-tavern/main/docs/assets/brand/dsh-tavern-lockup-on-dark.svg">
    <img src="docs/assets/brand/dsh-tavern-lockup.svg" width="360" alt="DSH Tavern">
  </picture>
</p>

# DSH Tavern

**An Agent-powered Tavern built on DSH (DeepSeek Harness). Compatible with the SillyTavern ecosystem — import a character card and start playing right away.**

Faster · More stable · More alive · Works with any model · Playable on mobile

[Website](https://flizzywine.github.io/dsh-tavern/) · [Install](#quick-start) · [Wiki Docs](https://github.com/flizzywine/dsh-tavern/wiki) · [Discord](https://discord.gg/dshtavern)

[![Watch the 3-minute live demo: SillyTavern-compatible, faster, more stable, more alive](docs/images/readme/promo-video.jpg)](https://www.bilibili.com/video/BV1MHaU6NE7S/)

- **Compatible with the SillyTavern ecosystem**: Character cards, worldbooks, presets, regex styling, MVU, and Tavern Helper scripts work out of the box upon import.
- **Faster**: ~10 seconds per turn, with over 95% prompt cache hit rate.
- **More stable**: Status bars never lose formatting. Variables are settled in the background by rules with per-turn update results and independent retries on failure; updates and reinstalls preserve your data.
- **More alive**: With the same model and the same preset, responses feel noticeably more natural and lifelike — because the foreground model focuses purely on writing the story while task-oriented work like variable settlement is handled by background models.
- **Playable on mobile**: Install directly on Android, or scan a QR code on your phone to remotely play a Tavern instance running on your computer.

## SillyTavern vs DSH Tavern

|           | SillyTavern                               | DSH Tavern                                                                                                  |
| --------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Onboarding** | ❌ Requires configuring presets, regex, and extensions yourself; steep learning curve | ✅ Configure a model, import a character card, and play — no external preset required by default |
| **Workflow** | ❌ All-in-one: a single model handles everything in one request | ✅ Decoupled steps: story writing, variable settlement, and reply candidates each run independently |
| Retry on error | ❌ Regenerates the entire turn, discarding parts you liked | ✅ Retry only the step that failed; you can attach guidance when rewriting the story or regenerating candidates |
| Story writing | ❌ Model has to juggle formatting rules while writing, splitting its attention | ✅ Foreground model focuses solely on writing the story |
| Status bar | ❌ Model must re-output the status bar every turn; breaks easily in long chats | ✅ Fixed status bar: MVU cards render from a fixed template driven by variables rather than model output — never loses formatting |
| Reply candidates | ❌ Generated alongside the story, distracting the model and risking broken formatting | ✅ Split from story generation; submitted and validated via tools and shown in a dedicated panel — never loses formatting |
| **Plot planning** | ❌ No built-in plot planning; direction depends purely on model improvisation | ✅ Multiple ways to guide the plot:<br>① Script Mode to follow a storyline<br>② Inject Guides for on-the-fly direction<br>③ Candidates automatically propose next steps to prevent stalls |
| **Memory** | ❌ Relies on summaries guessing in advance what memories might be needed | ✅ Built-in memory retrieval tools — the Agent searches and pulls exact original text on demand |
| Caching & speed | ❌ Not cache-friendly: any worldbook entry change invalidates the cache | ✅ Over 95% cache hit rate, ~10 seconds per turn |
| Writing techniques | ❌ Stuffed into presets and sent on every turn | ✅ Packaged as Skills and invoked dynamically per scene |
| **Edit cards while playing** | ❌ Fixing bugs or tweaking preferences means manually digging through card fields, worldbooks, and regex | ✅ Edit as you play:<br>① Debugging: hand issues to the Debug Agent to inspect actual play logs and fix them<br>② Customization: tell the Agent in chat what you'd like changed |
| **Tavern ecosystem** | ✅ Massive ecosystem: character cards, worldbooks, presets, regex, MVU, Tavern Helper scripts, and third-party extensions | ✅ Compatible with most character cards (including MVU, regex, Tavern Helper scripts, and frontend styling), with direct worldbook & preset import<br>⚠️ SillyTavern extensions are not supported (DSH plugins are), but built-in Tavern Helper, MVU, and prompt template support covers the vast majority of cards |

## Highlights

### Script Mode

Import a novel, script, or outline and bind it to a character card to step directly into the main storyline. The script sets the direction and key beats while you decide how the characters get there — and you can diverge at any time. Scripts are read in segments on demand, so even massive novels never bloat the context window. [Learn more →](https://github.com/flizzywine/dsh-tavern/wiki/%E7%BB%91%E5%AE%9A%E5%89%A7%E6%9C%AC%E5%90%8E%E5%BC%80%E5%A7%8B%E6%B8%B8%E6%88%8F)

![Script Mode: story progresses along the script while the right panel displays progress and current excerpt](docs/images/readme/script-mode.png)

### Long-Term Memory

Every turn of story text is preserved in full so the Agent can look up original passages whenever needed rather than relying solely on lossy summaries. Combined with context compaction, it still recalls opening details hundreds of turns in. [Learn more →](https://github.com/flizzywine/dsh-tavern/wiki/%E6%8C%89%E9%9C%80%E6%89%BE%E5%9B%9E%E5%8E%86%E5%8F%B2%E7%BB%86%E8%8A%82)

### Conversational Card Editing

No need to learn card schemas. Tell the Agent what you dislike or want changed — it proposes a plan first and only writes after you confirm. You can also extract characters from a novel to build new cards, or edit worldbooks and presets the same way. [Learn more →](https://github.com/flizzywine/dsh-tavern/wiki/%E4%BF%AE%E6%94%B9%E4%BA%BA%E7%89%A9%E5%8D%A1%E4%B8%AD%E4%B8%8D%E5%96%9C%E6%AC%A2%E7%9A%84%E5%86%85%E5%AE%B9)

![Card Mode: chat with the Agent to edit a character card with card fields shown on the right](docs/images/readme/card-editor.png)

### Convert Cards to MVU for Rock-Solid Status Bars

Tired of inline status bars breaking format? Ask the Agent to convert your card to MVU: the foreground model writes only the story, variables settle in the background according to rules, the status bar stays pinned on the right, and all original images and lore are preserved. [Learn more →](https://github.com/flizzywine/dsh-tavern/wiki/%E7%8A%B6%E6%80%81%E6%A0%8F%E6%8E%89%E6%A0%BC%E5%BC%8F%E6%97%B6%EF%BC%8C%E8%BD%AC%E6%8D%A2%E4%B8%BA-MVU-%E7%89%88)

### Self-Service Debug Agent

Regex not firing, custom HTML broken, or status bar not updating? Expand **"Display or generation issue?"** on the right and click **"Hand to Card Agent to Debug"**. The Agent inspects your actual session history and logs, diagnoses the root cause, and fixes the relevant resources for you. [Learn more →](https://github.com/flizzywine/dsh-tavern/wiki/%E6%8A%8A%E6%B8%B8%E7%8E%A9%E9%97%AE%E9%A2%98%E4%BA%A4%E7%BB%99-Agent-%E8%B0%83%E8%AF%95)

### Guide: Persistent Session Steering

Write your desired style, pacing, or plot direction as a Guide — for example, *"focus more on inner thoughts, keep dialogue under three sentences"* or *"slow down affection gain"*. It is injected into context and referenced by story generation, candidates, and variable settlement on every turn without repeating yourself. [Learn more →](https://github.com/flizzywine/dsh-tavern/wiki/%E6%8C%81%E7%BB%AD-Guide)

### Guided Rewrite

Not happy with the latest reply? Write what should change — e.g. *"keep the events, but cut down narrator explanations"* — and regenerate only that turn, giving far more control than blind rerolling. [Learn more →](https://github.com/flizzywine/dsh-tavern/wiki/%E9%87%8D%E6%96%B0%E7%94%9F%E6%88%90%E5%BD%93%E5%89%8D%E6%AD%A3%E6%96%87)

![Guided rewrite of the current turn with session Guides on the right](docs/images/readme/rewrite-body.png)

### Background Character Design

When an important character enters the scene, the background Agent designs a complete profile — motivation, personality, appearance, speech style, and relationship to the protagonist — so recurring appearances stay consistent. Existing lore is reused directly without duplicating characters. [Learn more →](https://github.com/flizzywine/dsh-tavern/wiki/%E4%BA%BA%E7%89%A9%E6%A1%A3%E6%A1%88%E8%AE%BE%E8%AE%A1)

### Writing Skills

Give the Agent writing tutorials or sample prose you love, and it distills them into scene-specific Writing Skills (combat, suspense, romance, etc.) that the model automatically activates when the scene calls for them. [Learn more →](https://github.com/flizzywine/dsh-tavern/wiki/%E5%88%9B%E5%BB%BA%E5%86%99%E4%BD%9C-Skill)

### Plugin Ecosystem

Two kinds of plugins are supported:

**DSH Plugins**: Because Tavern runs on DSH, you can install other DSH plugins alongside it — such as [dsh-pocket](https://github.com/shaobeichen/dsh-pocket) for mobile QR access, [dsh-webui-auth](https://github.com/Yuuz12/dsh-webui-auth) for remote login authentication, TTS plugins, and more. Need something custom? You can even ask the Agent to build a tool for you. [Learn more →](https://github.com/flizzywine/dsh-tavern/wiki/%E5%AE%89%E8%A3%85%E9%85%92%E9%A6%86%E6%8F%92%E4%BB%B6)

**DSH Tavern Plugins**: Plugins built specifically for Tavern gameplay — see the [DSH Tavern Plugin Directory](https://github.com/flizzywine/dsh-tavern/wiki/DSH-Tavern-%E4%B8%93%E5%B1%9E%E6%8F%92%E4%BB%B6%E6%B8%85%E5%8D%95). Looking for more plugins? Join our [Discord community](https://discord.gg/dshtavern).

## See It in Action

**MVU Status Bar**: Character states evolve with the story, with per-turn update details shown right beneath each reply.

![MVU variable update details and right-hand Tavern Status panel](docs/images/readme/mvu-status-panel.png)

**Mini Phone**: Character cards with interactive mini-phone widgets work seamlessly.

**Scene Illustrations**: Generate illustrations matching the current scene.

![Scene illustration and full product interface from the public lighthouse demo](docs/images/readme/scene-image-product.png)

## Card Workbench

**Create your own character cards.**

Play Mode is compatible with the SillyTavern ecosystem so you can import and play immediately; Card Workbench turns card authoring and editing into a conversational workspace — build and refine cards without wrestling raw JSON fields, then jump straight back into Play Mode.

### One-Sentence Edits

No need to understand card internals. Tell the Agent what feels off and how you want it adjusted — it proposes changes first and writes only after confirmation. Presets and worldbooks can be edited together the same way so your lore stays cohesive.

### Build Cards from Scratch

Start from a novel, a setting doc, or a single idea. Let the Agent extract characters, flesh out details, and package a ready-to-play card. Already writing a large text card? The workbench also spots structural and character-design contradictions and suggests fixes.

### Edit and Play Immediately

Card Workbench and Play Mode are one unified product, not two separate tools. Test your edits in a live session right away, and whenever an issue pops up during play, hand the session log to the Debug Agent to fix it on the fly.

![Card Mode: conversational card editing with the Agent](docs/images/readme/card-editor.png)

[Learn how to edit character cards conversationally →](https://github.com/flizzywine/dsh-tavern/wiki/%E4%BF%AE%E6%94%B9%E4%BA%BA%E7%89%A9%E5%8D%A1%E4%B8%AD%E4%B8%8D%E5%96%9C%E6%AC%A2%E7%9A%84%E5%86%85%E5%AE%B9)

## Quick Start

### Desktop (Windows / macOS)

First install official [DeepSeek Harness](https://deepseek.com/harness/), open it, and finish initial setup. Use DSH core **0.2.2-rc.5 or a newer 0.2.x or 0.3.x release**, with bundled Node.js **24.9 or newer** (`^24.22.3 || >=26.13.1` for 0.2.3+, 0.3.x, 0.4.0-alpha.1, 0.4.0-alpha.2, 0.4.0-rc.1, 0.4.0-rc.2, 0.4.1-alpha.1, and 0.4.1-alpha.2). Then choose either installation method below.

> **Trying DSH `0.4.0-alpha.1` / `0.4.0-alpha.2` / `0.4.0-rc.1` / `0.4.0-rc.2` / `0.4.1-alpha.1` / `0.4.1-alpha.2`.** These preview hosts use v3 workspace and schedule storage. Tavern checks storage compatibility in its CLI and desktop installers and during Profile switches it manages. The official desktop app manages its own launches and updates. NEXT manages its native Profile switcher. Keep the original environment and use `.dshtransfer` to move playthroughs into a separate environment. Android launchers with protected runtime switching verify the backup before switching. An explicit downgrade restores the snapshot associated with that upgrade and retains a v3 archive.
>
> Uninstalling Tavern preserves both sets of Profile data. If the current host cannot read the original storage, NEXT can remove Tavern and stay closed. If the official desktop still uses Tavern through its desktop link, use a host that can read the original data before removing Tavern.

#### Option 1: Manual Install (via DSH UI)

1. **Install the Tavern Launcher.** In standard DSH, open **Plugins → Add Plugin** on the left, enter `@flizzywine/dsh-tavern`, install, and enable it.

   [Fallback download link](https://github.com/flizzywine/dsh-tavern/releases/download/launcher-current/dsh-tavern.tgz)

2. **Install Tavern.** Open **Settings → Tavern Launcher**, click **Install Tavern**, and confirm. Existing compatible Tavern installations can be switched to directly.
3. **Launch Tavern.** Click **Restart and Switch to DSH Tavern**. You can configure which profile opens on next startup on the same page.

#### Option 2: One-Line Install or Update (can also be run by an Agent)

Fully quit DeepSeek Harness first (exit from the system tray on Windows, press `⌘Q` on macOS), then run the command for your OS. **The first run installs both Tavern and the Launcher; re-run the same command to update later.** If using a custom DSH directory, set `DSH_HOME` to that directory first.

- **GitHub Direct (Recommended, real-time latest `main`)**

Windows (PowerShell):

```powershell
$env:DSH_TAVERN_HOST='desktop'; $tavernInstaller=[Text.Encoding]::UTF8.GetString((New-Object Net.WebClient).DownloadData('https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/install.ps1')); Invoke-Expression $tavernInstaller
```

macOS (Terminal):

```sh
curl -fsSL 'https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/install.sh' -o /tmp/dsh-tavern-install.sh && DSH_TAVERN_HOST=desktop sh /tmp/dsh-tavern-install.sh
```

- **CDN Mirror (if GitHub is unreachable)**

Windows (PowerShell):

```powershell
$env:DSH_TAVERN_HOST='desktop'; $tavernInstaller=[Text.Encoding]::UTF8.GetString((New-Object Net.WebClient).DownloadData('https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@runtime-archive-main/install.ps1')); Invoke-Expression $tavernInstaller
```

macOS (Terminal):

```sh
curl -fsSL 'https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@runtime-archive-main/install.sh' -o /tmp/dsh-tavern-install.sh && DSH_TAVERN_HOST=desktop sh /tmp/dsh-tavern-install.sh
```

> To force GitHub direct and skip CDN completely, set `DSH_TAVERN_UPDATE_SOURCE=github` (or pass `--source github` / `-Source github`).

Once the command finishes, reopen DeepSeek Harness and switch to Tavern from **Settings → Tavern Launcher**.

### DSH NEXT (Windows / macOS)

Open DSH NEXT first and complete initial setup. Use DSH core **0.2.2-rc.5 or a newer 0.2.x or 0.3.x release**, with bundled Node.js **24.9 or newer** (`^24.22.3 || >=26.13.1` for 0.2.3+ and 0.3.x). Tavern installs into its own `tavern` Profile and uses NEXT's native Profile switcher.

If NEXT shares the same `DSH_HOME` as official Desktop and official Desktop is currently in Tavern, first switch official Desktop back to standard DSH under **Settings → Tavern Launcher**, then quit official Desktop. This restores the real `profiles/desktop` directory so NEXT can switch back to the standard Profile cleanly.

#### Install via Plugin UI

1. In NEXT, go to **Desktop Settings → Profile** and select `desktop`. Open **Plugins → Add Plugin**, enter `@flizzywine/dsh-tavern`, install, and enable it.

   [Fallback download link](https://github.com/flizzywine/dsh-tavern/releases/download/launcher-current/dsh-tavern.tgz)

2. Open **Settings → Tavern Launcher**, click **Install Tavern**, and confirm. Quit NEXT from the app menu or tray when prompted; NEXT will reopen automatically once installation completes.
3. Click **Restart and Switch to DSH Tavern**. To return to your regular workspace, click **Restart and Switch to Standard DSH** on the same page.

To update inside Tavern, open **Settings → Tavern Launcher → Tavern Version & Updates**, check for updates, and click **Prepare Update**. You can keep using Tavern while it prepares. Once ready, click **Restart and Apply Update** and NEXT will reopen into the new version.

#### Install or Update via Command Line

Fully quit NEXT, any Desktop instance sharing the same config directory, and any terminal open inside the Profile directory, then run from PowerShell or Terminal. The first run installs both Tavern and the Launcher; re-run to update. Set `DSH_HOME` first if using a custom directory, and set `DSH_TAVERN_NEXT_EXECUTABLE` to the full path of the NEXT executable if the installer cannot locate it automatically.

**Windows (PowerShell)**

```powershell
$env:DSH_TAVERN_HOST='next'; $tavernInstaller=[Text.Encoding]::UTF8.GetString((New-Object Net.WebClient).DownloadData('https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/install.ps1')); Invoke-Expression $tavernInstaller
```

**macOS (Terminal)**

```sh
curl -fsSL 'https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/install.sh' -o /tmp/dsh-tavern-install.sh && DSH_TAVERN_HOST=next sh /tmp/dsh-tavern-install.sh
```

Once complete, open DSH NEXT and switch to Tavern from **Settings → Tavern Launcher**.

### Android

#### Native APK (Beta, Recommended)

Install and play directly: [Download APK (v3.7-rc16)](https://github.com/flizzywine/dsh-tavern/releases/download/v3.7/dsh-tavern-beta-v3.7-rc16.apk) (or visit the [Latest Release](https://github.com/flizzywine/dsh-tavern/releases/latest)).

Rebuilt from the ground up — **completely leaving behind Ubuntu + proot containers and Termux CLI**, running Tavern directly on native Android Node.js for dramatically better smoothness:

- **Silky smooth & ultra-responsive**: Eliminates `proot` syscall interception I/O overhead and stutter — file reads/writes, module loading, card opening, and MVU background settlement are all much faster with lower heat and battery drain. First launch takes ~**20 seconds**; daily cold starts take only **5–6 seconds**.
- **Native session drawer**: Enabled by default under Advanced on the launcher page. In portrait, open it from the top-left button or swipe to pick character cards, switch models, search, favorite, or rename sessions, and long-press a session to pin, rename, rescue, or delete it. Management, card selection, and settings open directly; the drawer follows Tavern's mobile layout, theme, and session grouping. Switching sessions keeps the list visible until the target can be drawn, then transitions straight into the story without a separate loading screen; cancelling mid-switch restores the previous session. Upgrades keep a manual opt-out.
- **Mobile settings & interaction**: Settings now include an editable bottom favorites bar (up to four items, remembered per device) and an All Settings directory; the Android settings page fills the WebView and respects system bars, the keyboard, and landscape cutouts; send animations collapse the composer into the real message bubble, and the native drawer fixes tab text overlap, transition frame drops, and grouped-row reuse crashes.
- **Native reading mode for Android**. In APKs with the native reader, tap the glasses beside Full Screen. Tap either side or swipe to turn pages. Tap the center for text size, transitions, turn navigation and full screen. Images, cards and plugin controls stay interactive. Tap Original to see the conversation. Browsers and older APKs keep the regular full-screen control.
- **Mobile controls**. The sidebar adapts to narrow screens. Mobile and native drawers show up to three lines of unread replies and keep the total when collapsed. You can copy the current record's raw text with one tap.
- **Live Updates & polish**: Android Live Updates summarize concurrent sessions and prioritize pending confirmations while tracking reasoning, writing progress, tools, retries, context compaction, and session images. The WebView now handles keyboard resizing with a single bottom navigation inset; the chat bar stays in place with a single-line draft preview while a separate floating input window takes over draft editing, so the chat page no longer scales with the keyboard. The floating window adds a quick-symbol bar, character/inspiration/phrases panels, undo (long-press to redo), and expand editing, and renders list, bold, and italic Markdown live; long-pressing Send on mobile outlines the input card with regeneration progress, and sent drafts hand off to real chat bubbles; overlay exits, the lightbox, and list motion are smoother. The native drawer stays in sync with the original story entrance. In-app install state is restored if the process is recreated, and a failed install keeps the APK for retry; the candidate action bar keeps React hooks in order when switching session modes. Bubble conversation editing now opens in a separate window so the chat page no longer scales with the keyboard; tab swipes and the native drawer reveal chain avoid forced reflows, and the drawer settings entry gives one haptic per tap; a top-level instant transition cover now collapses the native drawer immediately when a session is tapped and plays the loading animation, and a StoryLoading null-reference crash that could leave the session blank under the cover is fixed; upstream compatibility, install recovery, and legacy save-import fixes are included.
- **Workbench & story director**: The workbench links story and play-chat context with a shared guide queue; the new play-story editor reads numbered turns and supports paragraph/anchor edits with whitespace tolerance, sharing text patches across story, worldbook, and card editing. The latest regenerated body version is archived, and the director now reads and edits worldbooks directly, showing context usage and supporting context compaction.
- **Built-in dsh-agy-link**: Bundles dsh-agy-link and the Antigravity CLI, opt-in from Advanced. This build is arm64-only.
- **Lighter footprint**: Drops the entire Ubuntu image; the current arm64 build with dsh-agy-link is ~**360 MB** (legacy container APK: ~686 MB).
- **Truly offline out of the box**: Runtime dependencies, pnpm, metadata cache, and 20 common SillyTavern-compatible card stylesheets are all bundled — no internet needed for first launch or opening cards.
- **Painless two-tier updates**: Daily updates (**even when dependencies are added or changed**) happen incrementally in-app with one tap and automatic rollback on failure; runtime upgrades install cleanly over the existing app while keeping all saves, cards, and model configs.
- **Native feel & reliable keep-alive**: Tavern-themed splash screen and adaptive icon, automatic light/dark status bar, plus built-in foreground service keep-alive, wake lock, and crash auto-restart to resist Android 12+ background killing.

App name is **DSH Tavern Beta** with an independent package ID, so it can coexist safely alongside legacy DSHA APKs and Termux. To migrate from a legacy setup, export your saves and cards there first, then import them here.

#### Comparison

| Feature | Native APK (Beta, Recommended) | Termux CLI Edition |
| --- | --- | --- |
| **Smoothness & performance** | ✅ **Native execution, silky smooth**, zero proot overhead, fast I/O, card opening & settlement, low heat | ✅ Termux native Node, zero proot overhead |
| **Architecture** | ✅ Native Android Node.js, no Ubuntu container | ✅ Termux native Node (same runtime approach), no Ubuntu container |
| **Size & startup** | ✅ ~360 MB (arm64, with dsh-agy-link); 5–6s cold start | ⚠️ Requires installing Termux and running a setup script manually |
| **Offline ready** | ✅ Dependencies, pnpm, cache, and card stylesheets bundled; zero network needed on first boot | ❌ Requires network during installation to fetch dependencies |
| **UI & keep-alive** | ✅ Dedicated fullscreen app, native session drawer, adaptive status bar, foreground keep-alive + crash auto-recovery | ❌ Terminal launch + external browser; prone to background killing |
| **Updates** | ✅ One-tap in-app updates (including dependency changes + rollback), data preserved | ⚠️ Requires re-running scripts or manual CLI maintenance |
| **Ease of use** | ✅ Zero config — install and play within seconds | ❌ Requires CLI familiarity and troubleshooting skills |

> Note: The legacy DSHA container-based standalone APK is archived and no longer maintained. Existing users should export saves and character cards first, then import them into the Native APK or Termux.

#### Alternative (Advanced)

- **Termux**: For users comfortable with the command line who want full control over their environment. Install with one command:

```sh
curl -fsSL https://raw.githubusercontent.com/flizzywine/dsh-tavern/main/scripts/termux/termux-tavern.sh -o ~/termux-tavern.sh && bash ~/termux-tavern.sh
```

Always pulls the latest version from `main`; runs directly on Termux's `nodejs-lts` (same container-free approach as the Native APK, no Ubuntu + proot), installs Tavern and mobile layout, starts the service, and opens the browser. Saves, cards, and model settings from legacy containers are automatically copied on first install (originals are preserved). See the [Termux Wiki section](https://github.com/flizzywine/dsh-tavern/wiki/Android-%E5%AE%89%E8%A3%85%E4%B8%8E%E6%9B%B4%E6%96%B0#termux在手机里跑命令行版) for details.

### CLI Edition (Windows / macOS / Linux, Play in Browser)

Requires [Node.js 24.9+](https://nodejs.org/) and pnpm. Bundles a standalone DSH instance installed to `~/.dsh-tavern` by default, completely isolated from any existing Desktop or global DSH installation.

- **GitHub Direct (Recommended, real-time latest `main`)**

Windows (PowerShell):

```powershell
$env:DSH_TAVERN_HOST='cli'; $tavernInstaller=[Text.Encoding]::UTF8.GetString((New-Object Net.WebClient).DownloadData('https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/install.ps1')); Invoke-Expression $tavernInstaller
```

macOS / Linux:

```sh
curl -fsSL 'https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/install.sh' -o /tmp/dsh-tavern-install.sh && DSH_TAVERN_HOST=cli sh /tmp/dsh-tavern-install.sh
```

- **CDN Mirror (if GitHub is unreachable)**

Windows (PowerShell):

```powershell
$env:DSH_TAVERN_HOST='cli'; $tavernInstaller=[Text.Encoding]::UTF8.GetString((New-Object Net.WebClient).DownloadData('https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@runtime-archive-main/install.ps1')); Invoke-Expression $tavernInstaller
```

macOS / Linux:

```sh
curl -fsSL 'https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@runtime-archive-main/install.sh' -o /tmp/dsh-tavern-install.sh && DSH_TAVERN_HOST=cli sh /tmp/dsh-tavern-install.sh
```

After installation, run `dsh-tavern start` and open the displayed URL in your browser. To update, open **Settings → Tavern Launcher → Tavern Version & Updates** (where you can also choose between Auto, GitHub direct only, and CDN mirror), click **Check for Updates**, then **Update Tavern** — the service restarts automatically when done and you can simply refresh the page. You can also run `dsh-tavern update` (or `dsh-tavern update --source github` to force GitHub direct) from the terminal.

Use `dsh-tavern stop` / `status` to stop or inspect the service, `dsh-tavern --help` for all commands, and `dsh-tavern help install` for host options.

### Mobile Remote Access

Run Tavern on your PC or server and play from your phone's browser. [Details →](https://github.com/flizzywine/dsh-tavern/wiki/%E5%AE%89%E8%A3%85%E4%B8%8E%E5%90%AF%E5%8A%A8#user-content-a02--section-2)

- **PC host + QR code**: Install [dsh-pocket](https://github.com/shaobeichen/dsh-pocket), choose LAN or public access under **Settings → Phone Access**, and scan the QR code.
- **Server deployment + login**: Install [dsh-webui-auth](https://github.com/Yuuz12/dsh-webui-auth) to add login authentication to the remote web UI.

### Start Playing

Open **Settings → Models** to enter your model provider and API key (any model works, including local models), import a character card, and start a session. [Step-by-step guide →](https://github.com/flizzywine/dsh-tavern/wiki/%E5%AE%89%E8%A3%85%E4%B8%8E%E5%90%AF%E5%8A%A8#user-content-a02--section-5)

## Community & Feedback

Join us to share tips, character cards, or report issues:

- **[Discord](https://discord.gg/dshtavern)**: Official DSH Tavern community server — everyone is welcome.

Other than Discord, this project has no official QQ groups, WeChat groups, or other chat groups.

When reporting a bug, you can download the execution record from **"Logs"** at the top of the conversation; please review it for sensitive conversation or attachment data before sharing.
