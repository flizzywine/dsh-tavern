// 桌面/Web 端「关于 · About」弹窗：与 APK 启动页关于弹窗和 THIRD_PARTY_NOTICES.md 保持同口径。
const TAVERN_ABOUT_REPO_URL = "https://github.com/flizzywine/dsh-tavern";
const TAVERN_ABOUT_LICENSE_URL = TAVERN_ABOUT_REPO_URL + "/blob/main/LICENSE";
const TAVERN_ABOUT_NOTICES_URL = TAVERN_ABOUT_REPO_URL + "/blob/main/THIRD_PARTY_NOTICES.md";

const TAVERN_ABOUT_CREDITS = [
    {
        name: "DeepSeek Harness (DSH)",
        license: "Upstream Runtime",
        url: null,
        descZh: "底层 Agent 与插件运行框架；DSH Tavern 基于其插件与运行时生态构建，Android 早期封装架构亦参考 DSHA 方案。",
        descEn: "Core agent and plugin runtime framework; DSH Tavern builds on its plugin and runtime ecosystem, and early Android packaging also drew on DSHA concepts."
    },
    {
        name: "dsh-better-sidebar",
        license: "MIT · © 2026 dsh-external",
        url: "https://github.com/omdsh-dev/DSH-better-sidebar",
        descZh: "DSH 侧边栏增强与文件树/标签页扩展服务插件，为酒馆及角色工作台提供侧边栏扩展位与文件浏览能力。",
        descEn: "Enhanced sidebar, file tree, and tab service plugin for DSH, providing sidebar extension slots and file viewing for DSH Tavern."
    },
    {
        name: "dsh-pocket",
        license: "GPL-2.0",
        url: "https://github.com/shaobeichen/dsh-pocket",
        descZh: "可选移动端局域网/公网扫码同屏访问插件，支持手机直连电脑端 DSH Tavern 同步游玩。",
        descEn: "Optional mobile companion plugin for LAN/remote QR-code access to desktop DSH Tavern."
    },
    {
        name: "dsh-web-mobile",
        license: "MIT · © 2026 mexiaosqwq",
        url: "https://github.com/mexiaosqwq/dsh-web-mobile",
        descZh: "移动端竖屏布局与触控体验适配插件（由 mexiaosqwq 开发，随本 Profile 集成与分发）。",
        descEn: "Mobile portrait layout and touch-friendly UI adapter plugin for DSH (authored by mexiaosqwq, bundled with this profile)."
    },
    {
        name: "dsh-agy-link",
        license: "MIT",
        url: "https://github.com/bigmalove/dsh-agy-link",
        descZh: "可选 Antigravity (agy) 接入插件，支持多账号池化、配额监控与浏览器 OAuth 登录。",
        descEn: "Optional Antigravity (agy) integration plugin supporting multi-account pooling, quota monitoring, and browser OAuth login."
    },
    {
        name: "dsh-mnemon",
        license: "MIT",
        url: "https://github.com/omdsh-dev/dsh-mnemon",
        descZh: "DSH 生态记忆与检索侧插件依赖（含 dsh-mnemon-source-runtime 与 dsh-mnemon-source-documents）。",
        descEn: "Memory and retrieval plugin dependencies in the DSH ecosystem (including dsh-mnemon-source-runtime and dsh-mnemon-source-documents)."
    },
    {
        name: "SillyTavern (Macros)",
        license: "AGPL-3.0",
        url: "https://github.com/SillyTavern/SillyTavern",
        descZh: "酒馆宏引擎（Macros）语法与行为兼容改编来源。",
        descEn: "Source of adapted macro engine syntax and behavior compatibility."
    },
    {
        name: "ST-Prompt-Template",
        license: "AGPL-3.0",
        url: "https://github.com/zonde306/ST-Prompt-Template",
        descZh: "EJS / 提示词模板引擎兼容改编来源（由 zonde306 开发）。",
        descEn: "Source of adapted EJS / prompt template engine compatibility (authored by zonde306)."
    },
    {
        name: "MagVarUpdate",
        license: "MIT · © 2025 MagicalAstrogy & StageDog",
        url: "https://github.com/MagicalAstrogy/MagVarUpdate",
        descZh: "状态变量更新机制与 JSON Patch 兼容参考来源。",
        descEn: "Reference source for state variable update mechanics and JSON Patch compatibility."
    },
    {
        name: "Node.js & Termux Packages",
        license: "MIT / Upstream Licenses",
        url: "https://packages.termux.dev",
        descZh: "Node.js 运行时；Android APK 发行版内置的 Android Bionic nodejs-lts 运行时及动态库源自 Termux 构建。",
        descEn: "Node.js runtime; the Android APK distribution bundles Android Bionic nodejs-lts and native shared libraries from Termux package builds."
    },
    {
        name: "Google Antigravity CLI (agy)",
        license: "Third-Party Terms",
        url: null,
        descZh: "可选组件，仅在用户主动启用 dsh-agy-link 时调用，独立受对应服务条款约束。",
        descEn: "Optional component invoked only when the user explicitly enables dsh-agy-link; governed by its own third-party terms."
    },
    {
        name: "外观配色方案 / Appearance Color Palettes",
        license: "MIT",
        url: TAVERN_ABOUT_NOTICES_URL,
        descZh: "包含 Flexoki（浅色预设）、Obsidian Minimal、Nord 与 Everforest（深色预设）配色体系，随附许可文本位于 dsh-dream-skin。",
        descEn: "Includes Flexoki (light preset), Obsidian Minimal, Nord, and Everforest (dark preset) color palettes; bundled license notices reside in dsh-dream-skin."
    },
    {
        name: "服务端与解析依赖 / Server, Image & Parsing Libraries",
        license: "MIT / Apache-2.0 / ISC",
        url: TAVERN_ABOUT_NOTICES_URL,
        descZh: "包含 sharp (Apache-2.0)、@jsquash/jpeg·png·webp (Apache-2.0)、jsdom (MIT)、parse5 (MIT)、acorn (MIT)、chevrotain (Apache-2.0)、ws (MIT)、undici (MIT)、schemastery (MIT) 与 yaml (ISC)。",
        descEn: "Includes sharp (Apache-2.0), @jsquash/jpeg·png·webp (Apache-2.0), jsdom (MIT), parse5 (MIT), acorn (MIT), chevrotain (Apache-2.0), ws (MIT), undici (MIT), schemastery (MIT), and yaml (ISC)."
    },
    {
        name: "基础开源库与前端资源 / Foundation Libraries & Assets",
        license: "BSD-3 / Apache-2.0 / MIT / CC-BY / CC0",
        url: TAVERN_ABOUT_NOTICES_URL,
        descZh: "包含 zip.js (BSD-3-Clause)、OpenCC (Apache-2.0)、mathjs (Apache-2.0)、PixiJS 与 pixi-filters、Three.js、Vue、Vue Router、Tailwind CSS、jQuery、jQuery UI / Touch Punch、Marked、Lodash、Font Awesome、Zod、@chenglou/pretext 及 CC0-1.0 / AI 生成 UI 音效（Live2D / Spine 运行时仅按需由用户自行下载或导入）。完整清单请见仓库 THIRD_PARTY_NOTICES.md。",
        descEn: "Includes zip.js (BSD-3-Clause), OpenCC (Apache-2.0), mathjs (Apache-2.0), PixiJS & pixi-filters, Three.js, Vue, Vue Router, Tailwind CSS, jQuery, jQuery UI / Touch Punch, Marked, Lodash, Font Awesome, Zod, @chenglou/pretext, and CC0-1.0 / AI-generated UI audio assets (optional Live2D / Spine runtimes are user-installed on demand). See THIRD_PARTY_NOTICES.md for the full list."
    }
];

const TAVERN_ABOUT_CLAUSES = [
    {
        titleZh: "1. 按“现状”提供与无担保",
        bodyZh: "本项目依据 GNU AGPL-3.0（第 15–16 条）按“现状”（AS IS）提供，不作任何明示或默示担保（包括适销性、特定用途适用性及无故障运行）。对因使用、版本热更新、宿主异常退出或设备故障导致的数据损坏、丢失或其他损失，开发者不承担赔偿责任；重要存档与人物卡请定期导出备份。",
        titleEn: "1. Provided \"AS IS\" Without Warranty",
        bodyEn: "In accordance with GNU AGPL-3.0 (Sections 15–16), this software is provided \"AS IS\" without warranty of any kind, express or implied, including merchantability, fitness for a particular purpose, or uninterrupted operation. The developers are not liable for data loss, corruption, or any damages arising from usage, updates, host crashes, or device issues. Export backups of important saves and cards regularly."
    },
    {
        titleZh: "2. 本地工具定位与用户/AI 内容免责",
        bodyZh: "DSH Tavern 仅提供本地运行环境与通用酒馆格式兼容能力，不内置、不托管、不审查第三方角色卡、世界书、预设、插件或对话记录。所有 AI 生成内容均由用户自行配置的外部模型/API 产出，不代表开发者立场；用户须对其导入、生成、存储、展示及传播的全部内容（含知识产权及所在法域合规义务）自行承担全部法律责任。",
        titleEn: "2. Local Tool Only; User & AI-Generated Content Responsibility",
        bodyEn: "DSH Tavern provides a local runtime and format-compatibility tooling only. It does not bundle, host, or moderate third-party character cards, lorebooks, presets, plugins, or chats. All AI outputs are produced by external models/APIs configured by the user and do not reflect the developers' views. Users bear sole legal responsibility for all content they import, generate, store, or distribute, including copyright and local law compliance."
    },
    {
        titleZh: "3. 第三方服务、API 与账号风险",
        bodyZh: "用户自行接入的模型 API、网络代理及可选启用的第三方组件（包括但不限于 dsh-agy-link / Antigravity CLI）均独立受对应服务提供商的条款与政策约束。因使用第三方接口产生的费用、配额消耗、限流、封禁或违约风险均由用户自行承担。",
        titleEn: "3. Third-Party Services, APIs & Account Risk",
        bodyEn: "Any model APIs, proxies, or optional third-party integrations configured or enabled by the user (including dsh-agy-link / Antigravity CLI) are governed solely by their respective providers' terms and policies. Users assume all responsibility for API billing, quota usage, rate limits, account restrictions, or terms-of-service compliance."
    },
    {
        titleZh: "4. 本地隐私与局域网/远程访问安全义务",
        bodyZh: "本应用默认仅在本机回环地址（127.0.0.1）运行，开发者不收集、不上传用户的聊天内容、角色卡与 API Key。若用户主动开启局域网访问、反向代理或远程访问功能，须自行确保网络环境可信并妥善保管访问凭证与登录令牌。",
        titleEn: "4. Local Privacy & LAN / Remote Access Security",
        bodyEn: "By default, this app listens strictly on localhost (127.0.0.1); the developers do not collect or transmit user chats, character cards, or API keys. If you enable LAN access, reverse proxies, or remote access, you are responsible for ensuring the network is trusted and safeguarding credentials and login tokens."
    },
    {
        titleZh: "5. 非官方关联与商标声明",
        bodyZh: "DSH Tavern 为独立开源社区项目，与 DeepSeek、SillyTavern、Google、Termux 及其他上游项目或商标持有人均无隶属、赞助、代理或官方合作关系。文中提及的各方名称与商标仅用于技术兼容说明与开源来源署名。",
        titleEn: "5. No Affiliation & Trademarks",
        bodyEn: "DSH Tavern is an independent open-source community project and is not affiliated with, endorsed by, or sponsored by DeepSeek, SillyTavern, Google, Termux, or any other upstream project or trademark holder. All third-party names and trademarks are referenced solely for compatibility and open-source attribution."
    },
    {
        titleZh: "6. 开源许可证与再分发义务（AGPL-3.0）",
        bodyZh: "本项目整体按 GNU AGPL-3.0 许可发布，所含各独立子模块与第三方组件分别保留其原有开源许可证（MIT / BSD-3-Clause / Apache-2.0 / AGPL-3.0 等）。任何对本项目进行修改、二次打包分发或面向网络用户部署的衍生方，均须遵守 GNU AGPL-3.0（含第 4–6 条与第 13 条）及各上游协议的署名、许可证保留和完整对应源码公开义务。",
        titleEn: "6. Open-Source License & Redistribution Obligations (AGPL-3.0)",
        bodyEn: "This project as a whole is licensed under GNU AGPL-3.0, while bundled modules and third-party components retain their respective original licenses (MIT, BSD-3-Clause, Apache-2.0, AGPL-3.0, etc.). Anyone modifying, redistributing, or deploying this software over a network must comply with GNU AGPL-3.0 (including Sections 4–6 and 13) and all upstream license terms, including attribution, license notice preservation, and providing Corresponding Source."
    }
];

function formatTavernAboutPlainText(english, versionSummary) {
    const en = Boolean(english);
    const lines = [
        en ? "DSH Tavern — Project References, Open-Source Notices & Legal Disclaimer"
            : "DSH Tavern — 项目引用说明、开源致谢与免责法律义务声明"
    ];
    if (versionSummary) lines.push(versionSummary);
    lines.push((en ? "Repository & Corresponding Source: " : "项目仓库与对应源码：") + TAVERN_ABOUT_REPO_URL);
    lines.push((en ? "License: GNU AGPL-3.0 (" : "开源协议：GNU AGPL-3.0（") + TAVERN_ABOUT_LICENSE_URL + (en ? ")" : "）"));
    lines.push("");
    lines.push(en ? "== Project References & Open-Source Attributions ==" : "== 项目引用与开源致谢 ==");
    for (const credit of TAVERN_ABOUT_CREDITS) {
        lines.push("- " + credit.name + " [" + credit.license + "]" + (credit.url ? " — " + credit.url : ""));
        lines.push("  " + (en ? credit.descEn : credit.descZh));
    }
    lines.push("");
    lines.push(en ? "== Disclaimer & Legal Obligations ==" : "== 免责声明与法律义务 ==");
    for (const clause of TAVERN_ABOUT_CLAUSES) {
        lines.push(en ? clause.titleEn : clause.titleZh);
        lines.push(en ? clause.bodyEn : clause.bodyZh);
        lines.push("");
    }
    return lines.join("\n").trim();
}

function defaultTavernAboutLang() {
    if (typeof globalThis !== "undefined" && globalThis.__dshTavernI18n && typeof globalThis.__dshTavernI18n.isZh === "function") {
        return globalThis.__dshTavernI18n.isZh() ? "zh" : "en";
    }
    return "zh";
}

function useTavernAboutVersion(enabled, versionLabel, rpcFn) {
    const [fetchedVersion, setFetchedVersion] = React.useState(null);
    React.useEffect(function () {
        if (!enabled || versionLabel || fetchedVersion) return;
        const callRpc = typeof rpcFn === "function" ? rpcFn : (typeof rpc === "function" ? rpc : null);
        if (!callRpc) return;
        let active = true;
        Promise.resolve(callRpc("getUpdateStatus")).then(function (status) {
            if (!active || !status) return;
            const ver = status.currentVersion && status.currentVersion !== "unknown" ? "v" + status.currentVersion : "";
            const commit = (status.currentCommit || "").slice(0, 7);
            const hostMap = { desktop: "Desktop", next: "NEXT", android: "Android", cli: "CLI" };
            const host = hostMap[status.host] || "";
            setFetchedVersion({ ver, commit, host });
        }).catch(function () {});
        return function () { active = false; };
    }, [enabled, versionLabel, fetchedVersion, rpcFn]);
    return fetchedVersion;
}

function resolveTavernAboutVersionParts(versionLabel, hostLabel, fetchedVersion) {
    const parts = [];
    if (versionLabel) {
        parts.push(versionLabel);
        if (hostLabel) parts.push(hostLabel);
    } else if (fetchedVersion) {
        if (fetchedVersion.ver) parts.push(fetchedVersion.ver);
        if (fetchedVersion.commit) parts.push(fetchedVersion.commit);
        if (fetchedVersion.host) parts.push(fetchedVersion.host);
    }
    return parts;
}

function renderTavernAboutBody(h, { en, setLang, setCopied, resolvedVersionParts, inline, copyLabel, onCopy }) {
    const inner = [
        h("section", { key: "overview", className: "dsh-tavern-about-card dsh-tavern-about-overview" },
            h("div", { className: "dsh-tavern-about-brand-line" },
                h("strong", null, "DSH Tavern"),
                resolvedVersionParts.length ? h("span", { className: "dsh-tavern-about-version" }, resolvedVersionParts.join(" · ")) : null
            ),
            h("p", { className: "dsh-tavern-about-summary" },
                en
                    ? "Licensed as a whole under GNU AGPL-3.0. Bundled modules and third-party components retain their original licenses. Complete Corresponding Source is available in the repository below."
                    : "本项目整体按 GNU AGPL-3.0 许可发布，所含各独立子模块与第三方组件分别保留其原有开源许可证。完整对应源码（Corresponding Source）可在下方开源仓库获取。"
            ),
            h("div", { className: "dsh-tavern-about-links" },
                h("a", { className: "dsh-tavern-about-link-pill", href: TAVERN_ABOUT_REPO_URL, target: "_blank", rel: "noopener noreferrer" },
                    en ? "GitHub Repo ↗" : "项目仓库 ↗"),
                h("a", { className: "dsh-tavern-about-link-pill", href: TAVERN_ABOUT_LICENSE_URL, target: "_blank", rel: "noopener noreferrer" },
                    en ? "AGPL-3.0 License ↗" : "AGPL-3.0 协议 ↗"),
                h("a", { className: "dsh-tavern-about-link-pill", href: TAVERN_ABOUT_NOTICES_URL, target: "_blank", rel: "noopener noreferrer" },
                    en ? "Third-Party Notices ↗" : "完整第三方清单 ↗"),
                inline && typeof onCopy === "function" ? h("button", {
                    type: "button",
                    className: "dsh-tavern-about-link-pill dsh-tavern-about-copy-pill",
                    onClick: onCopy
                }, copyLabel) : null
            )
        ),
        h("h3", { key: "credits-h", className: "dsh-tavern-about-heading" },
            en ? "Project References & Open-Source Attributions" : "项目引用与开源致谢"),
        h("section", { key: "credits", className: "dsh-tavern-about-card dsh-tavern-about-list" },
            TAVERN_ABOUT_CREDITS.map(function (credit) {
                return h("div", { key: credit.name, className: "dsh-tavern-about-item" },
                    h("div", { className: "dsh-tavern-about-item-head" },
                        h("strong", { className: "dsh-tavern-about-item-name" }, credit.name),
                        h("span", { className: "dsh-tavern-about-item-license" }, credit.license)
                    ),
                    h("p", { className: "dsh-tavern-about-item-desc" }, en ? credit.descEn : credit.descZh),
                    credit.url ? h("a", {
                        className: "dsh-tavern-about-item-url",
                        href: credit.url,
                        target: "_blank",
                        rel: "noopener noreferrer"
                    }, credit.url + " ↗") : null
                );
            })
        ),
        h("h3", { key: "legal-h", className: "dsh-tavern-about-heading" },
            en ? "Disclaimer & Legal Obligations" : "免责声明与法律义务"),
        h("section", { key: "legal", className: "dsh-tavern-about-card dsh-tavern-about-list" },
            TAVERN_ABOUT_CLAUSES.map(function (clause) {
                return h("div", { key: clause.titleEn, className: "dsh-tavern-about-item" },
                    h("strong", { className: "dsh-tavern-about-clause-title" }, en ? clause.titleEn : clause.titleZh),
                    h("p", { className: "dsh-tavern-about-item-desc" }, en ? clause.bodyEn : clause.bodyZh)
                );
            })
        )
    ];
    return h("div", { className: inline ? "dsh-tavern-about-content is-inline" : "dsh-tavern-about-content" },
        h("div", { className: "dsh-tavern-about-lang", role: "group", "aria-label": en ? "Language" : "语言切换" },
            h("button", {
                type: "button",
                className: "dsh-tavern-about-lang-btn" + (!en ? " is-active" : ""),
                "aria-pressed": !en,
                onClick: function () { setLang("zh"); setCopied(false); }
            }, "中文"),
            h("button", {
                type: "button",
                className: "dsh-tavern-about-lang-btn" + (en ? " is-active" : ""),
                "aria-pressed": en,
                onClick: function () { setLang("en"); setCopied(false); }
            }, "English")
        ),
        inline ? h("div", { className: "dsh-tavern-about-inline-body" }, inner)
            : h("div", { className: "dsh-tavern-about-scroll" }, inner)
    );
}

function TavernAboutSection() {
    const h = React.createElement;
    const [lang, setLang] = React.useState(defaultTavernAboutLang);
    const [copied, setCopied] = React.useState(false);
    const fetchedVersion = useTavernAboutVersion(true, "", null);
    const copyTimerRef = React.useRef(null);
    React.useEffect(function () {
        return function () { if (copyTimerRef.current) clearTimeout(copyTimerRef.current); };
    }, []);
    const en = lang === "en";
    const resolvedVersionParts = resolveTavernAboutVersionParts("", "", fetchedVersion);
    const versionSummary = resolvedVersionParts.length ? "DSH Tavern " + resolvedVersionParts.join(" · ") : "DSH Tavern";
    const copyLabel = copied ? (en ? "Copied ✓" : "已复制 ✓") : (en ? "Copy Notice" : "复制声明");
    async function handleCopy() {
        const text = formatTavernAboutPlainText(en, versionSummary);
        const ok = typeof copyTavernText === "function" ? await copyTavernText(text) : false;
        if (ok) {
            setCopied(true);
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
            copyTimerRef.current = setTimeout(function () { setCopied(false); }, 2200);
        }
    }
    return h("div", { className: "dsh-tavern-settings-section dsh-tavern-about-section" },
        renderTavernAboutBody(h, {
            en, setLang, setCopied, resolvedVersionParts,
            inline: true, copyLabel, onCopy: function () { void handleCopy(); }
        })
    );
}

function TavernAboutModal({ open, onClose, versionLabel, hostLabel, rpc: rpcFn }) {
    const h = React.createElement;
    const [lang, setLang] = React.useState(defaultTavernAboutLang);
    const [copied, setCopied] = React.useState(false);
    const fetchedVersion = useTavernAboutVersion(open, versionLabel, rpcFn);
    const copyTimerRef = React.useRef(null);

    React.useEffect(function () {
        if (!open) return;
        setLang(defaultTavernAboutLang());
        setCopied(false);
    }, [open]);

    React.useEffect(function () {
        return function () {
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        };
    }, []);

    if (!open) return null;

    const en = lang === "en";
    const resolvedVersionParts = resolveTavernAboutVersionParts(versionLabel, hostLabel, fetchedVersion);
    const versionSummary = resolvedVersionParts.length ? "DSH Tavern " + resolvedVersionParts.join(" · ") : "DSH Tavern";

    async function handleCopy() {
        const text = formatTavernAboutPlainText(en, versionSummary);
        const ok = typeof copyTavernText === "function" ? await copyTavernText(text) : false;
        if (ok) {
            setCopied(true);
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
            copyTimerRef.current = setTimeout(function () { setCopied(false); }, 2200);
        }
    }

    const title = en ? "About DSH Tavern" : "关于 DSH Tavern";
    const ModalComponent = typeof packUi === "object" && packUi && packUi.Modal ? packUi.Modal : null;
    const ButtonComponent = typeof packUi === "object" && packUi && packUi.Button ? packUi.Button : null;
    const content = renderTavernAboutBody(h, { en, setLang, setCopied, resolvedVersionParts, inline: false });

    const copyLabel = copied ? (en ? "Copied ✓" : "已复制 ✓") : (en ? "Copy Notice" : "复制声明");
    const closeLabel = en ? "Close" : "关闭";

    if (ModalComponent) {
        const foot = h("footer", { className: "dsh-tavern-about-foot" },
            ButtonComponent
                ? h(ButtonComponent, { onClick: function () { void handleCopy(); } }, copyLabel)
                : h("button", { type: "button", className: "dsh-tavern-btn", onClick: function () { void handleCopy(); } }, copyLabel),
            ButtonComponent
                ? h(ButtonComponent, { variant: "primary", onClick: onClose }, closeLabel)
                : h("button", { type: "button", className: "dsh-tavern-btn primary", onClick: onClose }, closeLabel)
        );
        return h(ModalComponent, {
            title,
            className: "dsh-tavern-about-modal",
            onClose,
            foot
        }, content);
    }

    return h("div", {
        className: "ap-modal-scrim",
        onMouseDown: function (event) { if (event.target === event.currentTarget) onClose(); }
    },
        h("section", {
            className: "ap-modal dsh-tavern-about-modal",
            role: "dialog",
            "aria-modal": true,
            "aria-label": title
        },
            h("header", null,
                h("h2", null, title),
                h("button", { type: "button", className: "dsh-tavern-btn", onClick: onClose }, closeLabel)
            ),
            content,
            h("footer", { className: "dsh-tavern-about-foot" },
                h("button", { type: "button", className: "dsh-tavern-btn", onClick: function () { void handleCopy(); } }, copyLabel),
                h("button", { type: "button", className: "dsh-tavern-btn primary", onClick: onClose }, closeLabel)
            )
        )
    );
}
