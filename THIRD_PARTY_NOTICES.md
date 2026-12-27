# Third-Party Notices & Legal Disclaimer / 第三方项目引用与免责法律义务说明

## Project License / 项目开源协议

**DSH Tavern** as a whole is licensed under the **GNU Affero General Public License v3.0 (GNU AGPL-3.0)** — see [LICENSE](./LICENSE).
Complete Corresponding Source is hosted at <https://github.com/flizzywine/dsh-tavern>.
Individual bundled modules, plugins, and third-party libraries retain their respective original open-source licenses listed below.

本项目整体遵循 **GNU AGPL-3.0** 开源协议（见根目录 [LICENSE](./LICENSE)），所含各独立子模块、插件与第三方库均保留其各自原有许可证。任何二次分发、修改或面向网络用户部署本项目的衍生方，须遵守 GNU AGPL-3.0（含第 4–6 条与第 13 条）的署名、许可证保留与对应源码公开义务。

---

## Upstream Projects & Attributions / 上游项目与开源致谢

| Project / 项目 | Upstream / 来源 | License / 许可证 | Role / 说明 |
| --- | --- | --- | --- |
| **DeepSeek Harness (DSH)** | DSH Runtime Ecosystem | Upstream Licenses | Core agent & plugin runtime framework; early Android packaging also drew on DSHA concepts. / 底层 Agent 与插件运行框架。 |
| **dsh-better-sidebar** | <https://github.com/omdsh-dev/DSH-better-sidebar> (© 2026 dsh-external) | MIT | Enhanced sidebar, file tree, and tab service plugin for DSH. / DSH 侧边栏增强与文件树/标签页服务插件。 |
| **dsh-pocket** | <https://github.com/shaobeichen/dsh-pocket> | GPL-2.0 | Optional mobile companion plugin for LAN/remote QR-code access to desktop DSH. / 可选移动端局域网/公网扫码同屏访问插件。 |
| **dsh-web-mobile** | <https://github.com/mexiaosqwq/dsh-web-mobile> (© 2026 mexiaosqwq) | MIT | Mobile portrait layout and touch UI adapter for DSH. / 移动端竖屏布局与触控适配插件。 |
| **dsh-agy-link** | <https://github.com/bigmalove/dsh-agy-link> | MIT | Optional Antigravity (`agy`) integration plugin for OAuth model access & quota management. / 可选 Antigravity 接入插件。 |
| **dsh-mnemon** | <https://github.com/omdsh-dev/dsh-mnemon> | MIT | Memory and retrieval plugin dependencies (`dsh-mnemon`, `dsh-mnemon-source-runtime`, `dsh-mnemon-source-documents`). / 记忆与检索侧插件依赖。 |
| **SillyTavern (Macros)** | <https://github.com/SillyTavern/SillyTavern> | AGPL-3.0 | Adapted macro engine compatibility (`tavern-plugin/lib/vendor/sillytavern-macros`). / 酒馆宏引擎语法与行为兼容改编来源。 |
| **ST-Prompt-Template** | <https://github.com/zonde306/ST-Prompt-Template> | AGPL-3.0 | Adapted EJS / prompt template engine (`tavern-plugin/lib/vendor/st-prompt-template`). / EJS / 提示词模板引擎兼容改编来源。 |
| **MagVarUpdate** | <https://github.com/MagicalAstrogy/MagVarUpdate> (© 2025 MagicalAstrogy & StageDog) | MIT | Variable update mechanics & JSON Patch compatibility (`tavern-plugin/lib/vendor/magvarupdate`). / 状态变量更新机制与兼容参考来源。 |
| **Node.js & Termux Packages** | <https://nodejs.org> / <https://packages.termux.dev> | MIT / Upstream Licenses | Embedded Android Bionic `nodejs-lts` runtime and native libraries. / APK 内置 Android Bionic `nodejs-lts` 运行时与动态库。 |
| **Google Antigravity CLI (`agy`)** | Google (Optional Component) | Third-Party Terms | Optional bundled binary invoked only when the user explicitly enables `dsh-agy-link`. / 仅在用户主动开启 `dsh-agy-link` 时调用的可选组件。 |

### Foundation Libraries & Assets / 基础开源库与媒体资源

- **zip.js** — BSD-3-Clause (`tavern-plugin/lib/vendor/zipjs/LICENSE`, © 2023 Gildas Lormeau)
- **OpenCC** — Apache-2.0 (`tavern-plugin/shared/OpenCC-LICENSE.txt`)
- **mathjs** — Apache-2.0 (`package.json`)
- **Server, Image & Parsing Libraries** (`package.json` / `tavern-plugin/package.json`):
  - **sharp** (Apache-2.0), **@jsquash/jpeg**, **@jsquash/png**, **@jsquash/webp** (Apache-2.0) — Image processing and Wasm codecs
  - **jsdom** (MIT), **parse5** (MIT) — HTML parsing and DOM compatibility
  - **acorn** (MIT), **chevrotain** (Apache-2.0) — Script and expression parsing
  - **ws** (MIT), **undici** (MIT), **schemastery** (MIT), **yaml** (ISC) — Transport, schema validation, and YAML parsing
- **Flexoki** — MIT. The light appearance preset adapts the [Flexoki](https://stephango.com/flexoki) palette. / 浅色外观预设采用 Flexoki 配色。 [Bundled license and attribution / 随附许可与署名](tavern-plugin/packages/dsh-dream-skin/lib/FLEXOKI-LICENSE.txt)
- **Obsidian Minimal / Nord** — MIT. The Nord appearance presets adapt the palette roles from [Obsidian Minimal](https://github.com/kepano/obsidian-minimal) and [Nord](https://github.com/nordtheme/nord). / Nord 外观预设采用 Minimal 与 Nord 的配色语义。 [Bundled license and attribution / 随附许可与署名](tavern-plugin/packages/dsh-dream-skin/lib/NORD-LICENSE.txt)
- **Everforest / Obsidian Minimal** — MIT. The dark appearance preset adapts [Everforest](https://github.com/sainnhe/everforest) and [Obsidian Minimal’s Everforest variant](https://github.com/kepano/obsidian-minimal/blob/master/src/scss/color-schemes/everforest.scss). / 深色外观预设采用 Everforest 与 Obsidian Minimal 的 Everforest 配色。 [Bundled license and attribution / 随附许可与署名](tavern-plugin/packages/dsh-dream-skin/lib/EVERFOREST-LICENSE.txt)
- **Frontend Vendor Assets** (`tavern-plugin/lib/vendor/runtime-assets/SOURCES.md`):
  - Font Awesome Free (MIT / CC-BY 4.0 fonts)
  - PixiJS & `pixi-filters` (`tavern-plugin/lib/vendor/runtime-assets/pixi/`, MIT, © Mathew Groves, Chad Engler)
  - Tailwind CSS Browser, Vue, Vue Router, jQuery, jQuery UI, jQuery UI Touch Punch, Three.js, Marked, Lodash, YAML (ISC), Zod, `@chenglou/pretext` (MIT)
- **Optional User-Installed Stage Runtimes** (not bundled; downloaded or imported by the user on demand):
  - Live2D Cubism Core & `pixi-live2d-display` (subject to Live2D Proprietary Software License / MIT)
  - Spine Runtime (`pixi-spine`, subject to the Esoteric Software Spine Runtimes License)
- **UI Audio Assets**:
  - `tavern-plugin/lib/client-assets/ui-sfx/CREDITS.md` (Original & CC0-1.0)
  - `tavern-plugin/lib/vendor/runtime-assets/gal-stage/CREDITS.md` (AI-generated audio, no third-party recordings)

---

## Disclaimer & Legal Obligations / 免责声明与法律义务

### 中文

1. **按“现状”提供与无担保**：本项目依据 GNU AGPL-3.0（第 15–16 条）按“现状”提供，不作任何明示或默示担保。因使用、版本热更新、系统查杀后台进程或设备异常导致的数据丢失或损坏，开发者不承担赔偿责任；重要存档请定期备份。
2. **本地工具定位与用户/AI 内容免责**：DSH Tavern 仅提供本地运行环境与通用酒馆格式兼容能力，不内置、不托管、不审查第三方角色卡、世界书、预设、插件或对话记录。AI 生成内容由用户自行配置的外部模型/API 产出，不代表开发者立场；用户对其导入、生成、存储与传播的全部内容（含版权及适用法域合规义务）自行承担全部责任。
3. **第三方服务、API 与账号风险**：用户自行接入的模型 API、代理服务及可选启用的第三方组件（如 `dsh-agy-link` / Antigravity CLI）均独立受对应服务提供商条款约束；由此产生的费用、限流、配额消耗或账号风险由用户自行承担。
4. **本地隐私与局域网访问安全义务**：默认仅在 `127.0.0.1` 本地监听，开发者不收集或上传用户数据与 API Key。开启「局域网访问」时，用户须自行确认网络可信并妥善保管含登录令牌的访问链接。
5. **非官方关联与商标声明**：DSH Tavern 为独立开源社区项目，与 DeepSeek、SillyTavern、Google、Termux 等上游项目或商标权利人无隶属、赞助或官方合作关系，提及名称仅用于技术兼容与开源署名。
6. **开源再分发与网络部署义务**：修改、二次分发或面向网络用户部署本项目的衍生方，须遵守 GNU AGPL-3.0 及各上游协议的署名、许可证保留和对应源码公开义务。

### English

1. **Provided "AS IS" Without Warranty**: Pursuant to GNU AGPL-3.0 (Sections 15–16), this software is provided "AS IS" without warranty of any kind. The developers are not liable for data loss, corruption, or damages arising from usage, hot updates, OS background kills, or device issues. Back up important saves regularly.
2. **Local Tool Only; User & AI-Generated Content Responsibility**: DSH Tavern provides local runtime and compatibility tooling only. It does not bundle, host, or moderate third-party character cards, lorebooks, presets, plugins, or chats. All AI outputs are generated by external models/APIs configured by the user and do not reflect the developers' views. Users bear sole legal responsibility for all content they import, generate, store, or distribute, including copyright and local law compliance.
3. **Third-Party Services, APIs & Account Risk**: Model APIs, proxies, and optional third-party integrations enabled by the user (including `dsh-agy-link` / Antigravity CLI) are governed solely by their respective providers' terms. Users assume all responsibility for billing, quota usage, rate limits, account restrictions, or terms-of-service compliance.
4. **Local Privacy & LAN Access Security**: By default, the app listens only on `127.0.0.1`; the developers do not collect or upload user data or API keys. If LAN Access is enabled, the user is responsible for network trust and safeguarding tokenized access URLs.
5. **No Affiliation & Trademarks**: DSH Tavern is an independent open-source community project and is not affiliated with, endorsed by, or sponsored by DeepSeek, SillyTavern, Google, Termux, or any other upstream project or trademark holder.
6. **Open-Source Redistribution & Network Deployment Obligations**: Anyone modifying, redistributing, or deploying this software over a network must comply with GNU AGPL-3.0 (Sections 4–6, 13) and upstream licenses, including attribution, license preservation, and providing Corresponding Source.
