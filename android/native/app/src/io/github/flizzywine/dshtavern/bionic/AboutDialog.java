package io.github.flizzywine.dshtavern.bionic;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.Uri;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.Locale;

/** 启动页「关于 · About」弹窗：中/英文项目引用说明、开源协议与免责法律义务声明。 */
final class AboutDialog {
    static final String REPO_URL = "https://github.com/flizzywine/dsh-tavern";
    static final String LICENSE_URL = REPO_URL + "/blob/main/LICENSE";
    static final String NOTICES_URL = REPO_URL + "/blob/main/THIRD_PARTY_NOTICES.md";

    static final class Palette {
        final boolean darkMode;
        final int bg, card, track, segmentTrack, segmentCard, hairline, ink, muted, accent;

        Palette(boolean darkMode, int bg, int card, int track, int segmentTrack, int segmentCard,
                int hairline, int ink, int muted, int accent) {
            this.darkMode = darkMode;
            this.bg = bg;
            this.card = card;
            this.track = track;
            this.segmentTrack = segmentTrack;
            this.segmentCard = segmentCard;
            this.hairline = hairline;
            this.ink = ink;
            this.muted = muted;
            this.accent = accent;
        }
    }

    interface UrlOpener {
        void open(Uri uri);
    }

    interface TextCopier {
        void copy(String label, String text, String toast);
    }

    static final class Credit {
        final String name;
        final String license;
        final String url;
        final String descZh;
        final String descEn;

        Credit(String name, String license, String url, String descZh, String descEn) {
            this.name = name;
            this.license = license;
            this.url = url;
            this.descZh = descZh;
            this.descEn = descEn;
        }
    }

    static final class Clause {
        final String titleZh;
        final String bodyZh;
        final String titleEn;
        final String bodyEn;

        Clause(String titleZh, String bodyZh, String titleEn, String bodyEn) {
            this.titleZh = titleZh;
            this.bodyZh = bodyZh;
            this.titleEn = titleEn;
            this.bodyEn = bodyEn;
        }
    }

    static final Credit[] CREDITS = new Credit[]{
            new Credit(
                    "DeepSeek Harness (DSH)",
                    "Upstream Runtime",
                    null,
                    "底层 Agent 与插件运行框架；本应用集成其运行时环境，Android 早期封装架构亦参考 DSHA 方案。",
                    "Core agent and plugin runtime framework; this app bundles its runtime environment, and early Android packaging also drew on DSHA concepts."
            ),
            new Credit(
                    "dsh-better-sidebar",
                    "MIT · © 2026 dsh-external",
                    "https://github.com/omdsh-dev/DSH-better-sidebar",
                    "DSH 侧边栏增强与文件树/标签页扩展服务插件，为酒馆及角色工作台提供侧边栏扩展位与文件浏览能力。",
                    "Enhanced sidebar, file tree, and tab service plugin for DSH, providing sidebar extension slots and file viewing for DSH Tavern."
            ),
            new Credit(
                    "dsh-pocket",
                    "GPL-2.0",
                    "https://github.com/shaobeichen/dsh-pocket",
                    "可选移动端局域网/公网扫码同屏访问插件，支持手机直连电脑端 DSH Tavern 同步游玩。",
                    "Optional mobile companion plugin for LAN/remote QR-code access to desktop DSH Tavern."
            ),
            new Credit(
                    "dsh-web-mobile",
                    "MIT · © 2026 mexiaosqwq",
                    "https://github.com/mexiaosqwq/dsh-web-mobile",
                    "移动端竖屏布局与触控体验适配插件（由 mexiaosqwq 开发，随本应用一并集成与分发）。",
                    "Mobile portrait layout and touch-friendly UI adapter plugin for DSH (authored by mexiaosqwq, bundled with this app)."
            ),
            new Credit(
                    "dsh-agy-link",
                    "MIT",
                    "https://github.com/bigmalove/dsh-agy-link",
                    "可选 Antigravity (agy) 接入插件，支持多账号池化、配额监控与浏览器 OAuth 登录。",
                    "Optional Antigravity (agy) integration plugin supporting multi-account pooling, quota monitoring, and browser OAuth login."
            ),
            new Credit(
                    "dsh-mnemon",
                    "MIT",
                    "https://github.com/omdsh-dev/dsh-mnemon",
                    "DSH 生态记忆与检索侧插件依赖（含 dsh-mnemon-source-runtime 与 dsh-mnemon-source-documents）。",
                    "Memory and retrieval plugin dependencies in the DSH ecosystem (including dsh-mnemon-source-runtime and dsh-mnemon-source-documents)."
            ),
            new Credit(
                    "SillyTavern (Macros)",
                    "AGPL-3.0",
                    "https://github.com/SillyTavern/SillyTavern",
                    "酒馆宏引擎（Macros）语法与行为兼容改编来源。",
                    "Source of adapted macro engine syntax and behavior compatibility."
            ),
            new Credit(
                    "ST-Prompt-Template",
                    "AGPL-3.0",
                    "https://github.com/zonde306/ST-Prompt-Template",
                    "EJS / 提示词模板引擎兼容改编来源（由 zonde306 开发）。",
                    "Source of adapted EJS / prompt template engine compatibility (authored by zonde306)."
            ),
            new Credit(
                    "MagVarUpdate",
                    "MIT · © 2025 MagicalAstrogy & StageDog",
                    "https://github.com/MagicalAstrogy/MagVarUpdate",
                    "状态变量更新机制与 JSON Patch 兼容参考来源。",
                    "Reference source for state variable update mechanics and JSON Patch compatibility."
            ),
            new Credit(
                    "Node.js & Termux Packages",
                    "MIT / Upstream Licenses",
                    "https://packages.termux.dev",
                    "内置于 APK 的 Android Bionic nodejs-lts 运行时及底层动态库构建来源。",
                    "Embedded Android Bionic nodejs-lts runtime and native shared libraries sourced from Termux package builds."
            ),
            new Credit(
                    "Google Antigravity CLI (agy)",
                    "Third-Party Terms",
                    null,
                    "可选内置命令行组件，仅在用户主动启用 dsh-agy-link 时调用，独立受对应服务条款约束。",
                    "Optional bundled CLI component invoked only when the user explicitly enables dsh-agy-link; governed by its own third-party terms."
            ),
            new Credit(
                    "外观配色方案 / Appearance Color Palettes",
                    "MIT",
                    NOTICES_URL,
                    "包含 Flexoki（浅色预设）、Obsidian Minimal、Nord 与 Everforest（深色预设）配色体系，随附许可文本位于 dsh-dream-skin。",
                    "Includes Flexoki (light preset), Obsidian Minimal, Nord, and Everforest (dark preset) color palettes; bundled license notices reside in dsh-dream-skin."
            ),
            new Credit(
                    "服务端与解析依赖 / Server, Image & Parsing Libraries",
                    "MIT / Apache-2.0 / ISC",
                    NOTICES_URL,
                    "包含 sharp (Apache-2.0)、@jsquash/jpeg·png·webp (Apache-2.0)、jsdom (MIT)、parse5 (MIT)、acorn (MIT)、chevrotain (Apache-2.0)、ws (MIT)、undici (MIT)、schemastery (MIT) 与 yaml (ISC)。",
                    "Includes sharp (Apache-2.0), @jsquash/jpeg·png·webp (Apache-2.0), jsdom (MIT), parse5 (MIT), acorn (MIT), chevrotain (Apache-2.0), ws (MIT), undici (MIT), schemastery (MIT), and yaml (ISC)."
            ),
            new Credit(
                    "基础开源库与前端资源 / Foundation Libraries & Assets",
                    "BSD-3 / Apache-2.0 / MIT / CC-BY / CC0",
                    NOTICES_URL,
                    "包含 zip.js (BSD-3-Clause)、OpenCC (Apache-2.0)、mathjs (Apache-2.0)、PixiJS 与 pixi-filters、Three.js、Vue、Vue Router、Tailwind CSS、jQuery、jQuery UI / Touch Punch、Marked、Lodash、Font Awesome、Zod、@chenglou/pretext 及 CC0-1.0 / AI 生成 UI 音效（Live2D / Spine 运行时仅按需由用户自行下载或导入）。完整清单请见仓库 THIRD_PARTY_NOTICES.md。",
                    "Includes zip.js (BSD-3-Clause), OpenCC (Apache-2.0), mathjs (Apache-2.0), PixiJS & pixi-filters, Three.js, Vue, Vue Router, Tailwind CSS, jQuery, jQuery UI / Touch Punch, Marked, Lodash, Font Awesome, Zod, @chenglou/pretext, and CC0-1.0 / AI-generated UI audio assets (optional Live2D / Spine runtimes are user-installed on demand). See THIRD_PARTY_NOTICES.md for the full list."
            )
    };

    static final Clause[] CLAUSES = new Clause[]{
            new Clause(
                    "1. 按“现状”提供与无担保",
                    "本项目依据 GNU AGPL-3.0（第 15–16 条）按“现状”（AS IS）提供，不作任何明示或默示担保（包括适销性、特定用途适用性及无故障运行）。对因使用、版本热更新、系统查杀后台进程或设备异常导致的数据损坏、丢失或其他损失，开发者不承担赔偿责任；重要存档请定期通过「高级 → 救援存档」备份。",
                    "1. Provided \"AS IS\" Without Warranty",
                    "In accordance with GNU AGPL-3.0 (Sections 15–16), this software is provided \"AS IS\" without warranty of any kind, express or implied, including merchantability, fitness for a particular purpose, or uninterrupted operation. The developers are not liable for data loss, corruption, or any damages arising from usage, hot updates, OS background kills, or device issues. Back up important saves regularly via Advanced → Rescue Export."
            ),
            new Clause(
                    "2. 本地工具定位与用户/AI 内容免责",
                    "DSH Tavern 仅提供本地运行环境与通用酒馆格式兼容能力，不内置、不托管、不审查第三方角色卡、世界书、预设、插件或对话记录。所有 AI 生成内容均由用户自行配置的外部模型/API 产出，不代表开发者立场；用户须对其导入、生成、存储、展示及传播的全部内容（含知识产权及所在法域合规义务）自行承担全部法律责任。",
                    "2. Local Tool Only; User & AI-Generated Content Responsibility",
                    "DSH Tavern provides a local runtime and format-compatibility tooling only. It does not bundle, host, or moderate third-party character cards, lorebooks, presets, plugins, or chats. All AI outputs are produced by external models/APIs configured by the user and do not reflect the developers' views. Users bear sole legal responsibility for all content they import, generate, store, or distribute, including copyright and local law compliance."
            ),
            new Clause(
                    "3. 第三方服务、API 与账号风险",
                    "用户自行接入的模型 API、网络代理及可选启用的第三方组件（包括但不限于 dsh-agy-link / Antigravity CLI）均独立受对应服务提供商的条款与政策约束。因使用第三方接口产生的费用、配额消耗、限流、封禁或违约风险均由用户自行承担。",
                    "3. Third-Party Services, APIs & Account Risk",
                    "Any model APIs, proxies, or optional third-party integrations configured or enabled by the user (including dsh-agy-link / Antigravity CLI) are governed solely by their respective providers' terms and policies. Users assume all responsibility for API billing, quota usage, rate limits, account restrictions, or terms-of-service compliance."
            ),
            new Clause(
                    "4. 本地隐私与局域网访问安全义务",
                    "本应用默认仅在本机回环地址（127.0.0.1）运行，开发者不收集、不上传用户的聊天内容、角色卡与 API Key。当用户主动开启「局域网访问」功能时，须自行确保所处网络环境可信，并妥善保管含登录令牌的访问链接，避免泄露给无关人员。",
                    "4. Local Privacy & LAN Access Security",
                    "By default, this app listens strictly on localhost (127.0.0.1); the developers do not collect or transmit user chats, character cards, or API keys. If you enable LAN Access, you are responsible for ensuring the network is trusted and safeguarding the login-tokenized URL against unauthorized access."
            ),
            new Clause(
                    "5. 非官方关联与商标声明",
                    "DSH Tavern 为独立开源社区项目，与 DeepSeek、SillyTavern、Google、Termux 及其他上游项目或商标持有人均无隶属、赞助、代理或官方合作关系。文中提及的各方名称与商标仅用于技术兼容说明与开源来源署名。",
                    "5. No Affiliation & Trademarks",
                    "DSH Tavern is an independent open-source community project and is not affiliated with, endorsed by, or sponsored by DeepSeek, SillyTavern, Google, Termux, or any other upstream project or trademark holder. All third-party names and trademarks are referenced solely for compatibility and open-source attribution."
            ),
            new Clause(
                    "6. 开源许可证与再分发义务（AGPL-3.0）",
                    "本项目整体按 GNU AGPL-3.0 许可发布，所含各独立子模块与第三方组件分别保留其原有开源许可证（MIT / BSD-3-Clause / Apache-2.0 / AGPL-3.0 等）。任何对本项目进行修改、二次打包分发或面向网络用户部署的衍生方，均须遵守 GNU AGPL-3.0（含第 4–6 条与第 13 条）及各上游协议的署名、许可证保留和完整对应源码公开义务。",
                    "6. Open-Source License & Redistribution Obligations (AGPL-3.0)",
                    "This project as a whole is licensed under GNU AGPL-3.0, while bundled modules and third-party components retain their respective original licenses (MIT, BSD-3-Clause, Apache-2.0, AGPL-3.0, etc.). Anyone modifying, redistributing, or deploying this software over a network must comply with GNU AGPL-3.0 (including Sections 4–6 and 13) and all upstream license terms, including attribution, license notice preservation, and providing Corresponding Source."
            ),
            new Clause(
                    "7. 官方免费渠道、防倒卖与二次打包广告免责",
                    "DSH Tavern 官方版本永久免费、完全开源，绝不包含开屏广告、插屏广告、引流弹窗或付费解锁功能，仅通过官方 GitHub 仓库（github.com/flizzywine/dsh-tavern）免费发布。开发者从未授权任何第三方商业倒卖、付费代装或二次打包植入广告；如用户因购买第三方倒卖包或使用被二次打包/加广告的非官方版本而产生费用纠纷、广告打扰、隐私泄露或任何直接与间接损失，均由第三方自行负责，原项目及开发者不承担任何责任。",
                    "7. Official Free Distribution, Anti-Reselling & Repackaging Disclaimer",
                    "Official DSH Tavern releases are permanently free, open source, and ad-free (no splash ads, pop-up ads, promotional redirects, or paid unlocks), distributed exclusively via the official GitHub repository (github.com/flizzywine/dsh-tavern). The developers never authorize commercial reselling, paid installation services, or ad-injected repackaging. Any fees, disputes, ads, privacy risks, or damages resulting from third-party reselling or unofficial repackaged builds are solely the responsibility of those third parties."
            )
    };

    private AboutDialog() {
    }

    static boolean defaultEnglish(Locale locale) {
        if (locale == null) return false;
        String lang = locale.getLanguage();
        if (lang == null || lang.isEmpty()) return false;
        return !"zh".equalsIgnoreCase(lang);
    }

    static String formatVersionLine(boolean english, String versionName, String sourceInfo) {
        String ver = versionName != null ? versionName.trim() : "";
        String src = sourceInfo != null ? sourceInfo.trim() : "";
        String prefix = ver.isEmpty() ? "" : (english ? "APK " + ver : "安装包 " + ver);
        if (prefix.isEmpty()) return src;
        if (src.isEmpty()) return prefix;
        return prefix + " · " + src;
    }

    static String plainTextNotice(boolean english, String versionName, String sourceInfo) {
        StringBuilder sb = new StringBuilder();
        sb.append(english ? "DSH Tavern — Project References, Open-Source Notices & Legal Disclaimer"
                : "DSH Tavern — 项目引用说明、开源致谢与免责法律义务声明").append('\n');
        String verLine = formatVersionLine(english, versionName, sourceInfo);
        if (!verLine.isEmpty()) sb.append(verLine).append('\n');
        sb.append(english ? "Repository & Corresponding Source: " : "项目仓库与对应源码：").append(REPO_URL).append('\n');
        sb.append(english ? "License: GNU AGPL-3.0 (" : "开源协议：GNU AGPL-3.0（").append(LICENSE_URL).append(english ? ")" : "）").append('\n');
        sb.append('\n');
        sb.append(english ? "== Project References & Open-Source Attributions ==" : "== 项目引用与开源致谢 ==").append('\n');
        for (Credit c : CREDITS) {
            sb.append("- ").append(c.name).append(" [").append(c.license).append("]");
            if (c.url != null) sb.append(" — ").append(c.url);
            sb.append('\n');
            sb.append("  ").append(english ? c.descEn : c.descZh).append('\n');
        }
        sb.append('\n');
        sb.append(english ? "== Disclaimer & Legal Obligations ==" : "== 免责声明与法律义务 ==").append('\n');
        for (Clause cl : CLAUSES) {
            sb.append(english ? cl.titleEn : cl.titleZh).append('\n');
            sb.append(english ? cl.bodyEn : cl.bodyZh).append("\n\n");
        }
        return sb.toString().trim();
    }

    static void show(Activity activity, AlertDialog.Builder builder, Palette palette,
                     String versionName, String sourceInfo, UrlOpener opener, TextCopier copier) {
        boolean[] english = {defaultEnglish(Locale.getDefault())};
        float density = activity.getResources().getDisplayMetrics().density;

        LinearLayout container = new LinearLayout(activity);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(dp(density, 16), dp(density, 10), dp(density, 16), dp(density, 4));

        // 顶部中/英文分段切换器（固定在滚动区之上）
        LinearLayout switcher = new LinearLayout(activity);
        switcher.setOrientation(LinearLayout.HORIZONTAL);
        switcher.setBackground(shape(density, palette.segmentTrack, palette.darkMode ? palette.hairline : 0, 12));
        Button zhBtn = segButton(activity, density, "中文");
        Button enBtn = segButton(activity, density, "English");
        LinearLayout.LayoutParams segLp = new LinearLayout.LayoutParams(0, dp(density, 36), 1);
        segLp.setMargins(dp(density, 3), dp(density, 3), dp(density, 3), dp(density, 3));
        switcher.addView(zhBtn, segLp);
        switcher.addView(enBtn, new LinearLayout.LayoutParams(segLp));
        container.addView(switcher, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        ScrollView scroll = new ScrollView(activity);
        scroll.setClipToPadding(false);
        LinearLayout.LayoutParams scrollLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        scrollLp.topMargin = dp(density, 10);
        container.addView(scroll, scrollLp);

        LinearLayout body = new LinearLayout(activity);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(0, dp(density, 2), 0, dp(density, 8));
        scroll.addView(body);

        AlertDialog dialog = builder
                .setTitle(english[0] ? "About DSH Tavern" : "关于 DSH Tavern")
                .setView(container)
                .setNeutralButton(english[0] ? "Copy Notice" : "复制声明", null)
                .setPositiveButton(english[0] ? "Close" : "关闭", null)
                .create();

        Runnable[] render = new Runnable[1];
        render[0] = () -> {
            boolean en = english[0];
            dialog.setTitle(en ? "About DSH Tavern" : "关于 DSH Tavern");
            styleSegment(zhBtn, density, palette, !en);
            styleSegment(enBtn, density, palette, en);

            Button neutral = dialog.getButton(AlertDialog.BUTTON_NEUTRAL);
            if (neutral != null) neutral.setText(en ? "Copy Notice" : "复制声明");
            Button positive = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            if (positive != null) positive.setText(en ? "Close" : "关闭");

            body.removeAllViews();
            populateBody(activity, density, palette, body, en, versionName, sourceInfo, opener, copier);
            scroll.post(() -> scroll.scrollTo(0, 0));
        };

        zhBtn.setOnClickListener(v -> {
            if (english[0]) {
                english[0] = false;
                render[0].run();
            }
        });
        enBtn.setOnClickListener(v -> {
            if (!english[0]) {
                english[0] = true;
                render[0].run();
            }
        });

        dialog.setOnShowListener(d -> {
            render[0].run();
            Button neutral = dialog.getButton(AlertDialog.BUTTON_NEUTRAL);
            if (neutral != null) {
                neutral.setOnClickListener(v -> {
                    boolean en = english[0];
                    copier.copy(
                            en ? "DSH Tavern Notice" : "DSH Tavern 项目与法律声明",
                            plainTextNotice(en, versionName, sourceInfo),
                            en ? "Copied project & legal notice" : "已复制项目与法律声明"
                    );
                });
            }
            Button positive = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            if (positive != null) positive.setOnClickListener(v -> dialog.dismiss());
        });

        dialog.show();
    }

    private static void populateBody(Activity activity, float density, Palette palette, LinearLayout body,
                                     boolean en, String versionName, String sourceInfo,
                                     UrlOpener opener, TextCopier copier) {
        // 1. 项目概览与开源协议卡片
        LinearLayout overview = card(activity, density, palette, body, 0);
        TextView appTitle = label(activity, density, overview, 16, palette.ink, true);
        appTitle.setText("DSH Tavern");
        String verLine = formatVersionLine(en, versionName, sourceInfo);
        if (!verLine.isEmpty()) {
            TextView ver = label(activity, density, overview, 12, palette.muted, false);
            ver.setText(verLine);
            ver.setPadding(0, dp(density, 2), 0, 0);
        }
        TextView licenseDesc = label(activity, density, overview, 12.5f, palette.ink, false);
        licenseDesc.setText(en
                ? "Licensed as a whole under GNU AGPL-3.0. Bundled modules and third-party components retain their original licenses. Complete Corresponding Source is available in the repository below."
                : "本项目整体按 GNU AGPL-3.0 许可发布，所含各独立子模块与第三方组件分别保留其原有开源许可证。完整对应源码（Corresponding Source）可在下方开源仓库获取。");
        licenseDesc.setPadding(0, dp(density, 8), 0, 0);

        LinearLayout linksRow = new LinearLayout(activity);
        linksRow.setOrientation(LinearLayout.HORIZONTAL);
        linksRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams linksLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        linksLp.topMargin = dp(density, 10);
        overview.addView(linksRow, linksLp);
        linksRow.addView(pillLink(activity, density, palette, en ? "GitHub Repo" : "项目仓库", REPO_URL, opener, copier));
        View spacer = new View(activity);
        linksRow.addView(spacer, new LinearLayout.LayoutParams(dp(density, 8), 1));
        linksRow.addView(pillLink(activity, density, palette, en ? "AGPL-3.0 License" : "AGPL-3.0 协议", LICENSE_URL, opener, copier));

        // 2. 项目引用与开源致谢
        sectionHeading(activity, density, palette, body,
                en ? "Project References & Open-Source Attributions" : "项目引用与开源致谢");
        LinearLayout creditsCard = card(activity, density, palette, body, 0);
        for (int i = 0; i < CREDITS.length; i++) {
            Credit c = CREDITS[i];
            if (i > 0) divider(activity, density, palette, creditsCard);
            LinearLayout item = new LinearLayout(activity);
            item.setOrientation(LinearLayout.VERTICAL);
            item.setPadding(0, i == 0 ? 0 : dp(density, 10), 0, i == CREDITS.length - 1 ? 0 : dp(density, 10));
            creditsCard.addView(item, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

            TextView nameView = label(activity, density, item, 13.5f, palette.ink, true);
            nameView.setText(c.name);
            TextView licView = label(activity, density, item, 11.5f, palette.accent, false);
            licView.setText(c.license);
            licView.setPadding(0, dp(density, 1), 0, 0);
            TextView descView = label(activity, density, item, 12.5f, palette.muted, false);
            descView.setText(en ? c.descEn : c.descZh);
            descView.setPadding(0, dp(density, 3), 0, 0);

            if (c.url != null) {
                TextView urlView = label(activity, density, item, 11.5f, palette.accent, false);
                urlView.setTypeface(Typeface.MONOSPACE);
                urlView.setText(c.url + (en ? "  ↗" : "  ↗"));
                urlView.setPadding(0, dp(density, 4), 0, dp(density, 2));
                urlView.setOnClickListener(v -> opener.open(Uri.parse(c.url)));
                urlView.setOnLongClickListener(v -> {
                    copier.copy(c.name, c.url, en ? "Copied link" : "已复制链接");
                    return true;
                });
            }
        }

        // 3. 免责声明与法律义务
        sectionHeading(activity, density, palette, body,
                en ? "Disclaimer & Legal Obligations" : "免责声明与法律义务");
        LinearLayout legalCard = card(activity, density, palette, body, 0);
        for (int i = 0; i < CLAUSES.length; i++) {
            Clause cl = CLAUSES[i];
            if (i > 0) divider(activity, density, palette, legalCard);
            LinearLayout item = new LinearLayout(activity);
            item.setOrientation(LinearLayout.VERTICAL);
            item.setPadding(0, i == 0 ? 0 : dp(density, 10), 0, i == CLAUSES.length - 1 ? 0 : dp(density, 10));
            legalCard.addView(item, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

            TextView titleView = label(activity, density, item, 13.5f, palette.ink, true);
            titleView.setText(en ? cl.titleEn : cl.titleZh);
            TextView bodyView = label(activity, density, item, 12.5f, palette.muted, false);
            bodyView.setText(en ? cl.bodyEn : cl.bodyZh);
            bodyView.setPadding(0, dp(density, 4), 0, 0);
        }
    }

    private static Button segButton(Activity activity, float density, String text) {
        Button b = new Button(activity);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(13.5f);
        b.setStateListAnimator(null);
        b.setElevation(0);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setPadding(dp(density, 8), 0, dp(density, 8), 0);
        return b;
    }

    private static void styleSegment(Button b, float density, Palette palette, boolean active) {
        if (active) {
            b.setTextColor(palette.accent);
            b.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
            b.setBackground(shape(density, palette.segmentCard, 0, 9));
        } else {
            b.setTextColor(palette.muted);
            b.setTypeface(Typeface.DEFAULT, Typeface.NORMAL);
            b.setBackgroundColor(Color.TRANSPARENT);
        }
    }

    private static Button pillLink(Activity activity, float density, Palette palette,
                                   String text, String url, UrlOpener opener, TextCopier copier) {
        Button b = new Button(activity);
        b.setText(text + " ↗");
        b.setAllCaps(false);
        b.setTextSize(12);
        b.setTextColor(palette.accent);
        b.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        b.setStateListAnimator(null);
        b.setElevation(0);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setPadding(dp(density, 12), 0, dp(density, 12), 0);
        b.setBackground(pressable(density, palette.track, palette.hairline, palette.ink, 10));
        b.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(density, 34)));
        b.setOnClickListener(v -> opener.open(Uri.parse(url)));
        b.setOnLongClickListener(v -> {
            copier.copy(text, url, "已复制链接 / Link copied");
            return true;
        });
        return b;
    }

    private static void sectionHeading(Activity activity, float density, Palette palette, LinearLayout parent, String text) {
        TextView t = label(activity, density, parent, 13, palette.muted, true);
        t.setText(text);
        t.setPadding(dp(density, 4), dp(density, 14), 0, dp(density, 6));
    }

    private static LinearLayout card(Activity activity, float density, Palette palette, LinearLayout parent, int topDp) {
        LinearLayout c = new LinearLayout(activity);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setBackground(shape(density, palette.card, palette.hairline, 14));
        c.setPadding(dp(density, 14), dp(density, 12), dp(density, 14), dp(density, 12));
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        p.topMargin = dp(density, topDp);
        parent.addView(c, p);
        return c;
    }

    private static void divider(Activity activity, float density, Palette palette, LinearLayout parent) {
        View v = new View(activity);
        v.setBackgroundColor(palette.hairline);
        parent.addView(v, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(density, 1)));
    }

    private static TextView label(Activity activity, float density, ViewGroup parent, float sizeSp, int color, boolean bold) {
        TextView t = new TextView(activity);
        t.setTextSize(sizeSp);
        t.setTextColor(color);
        t.setLineSpacing(dp(density, 2), 1f);
        if (bold) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        parent.addView(t);
        return t;
    }

    private static int dp(float density, float v) {
        return Math.round(v * density);
    }

    private static GradientDrawable shape(float density, int fill, int stroke, float radiusDp) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(fill);
        g.setCornerRadius(dp(density, radiusDp));
        if (stroke != 0) g.setStroke(dp(density, 1), stroke);
        return g;
    }

    private static Drawable pressable(float density, int fill, int stroke, int ink, float radiusDp) {
        StateListDrawable s = new StateListDrawable();
        s.addState(new int[]{android.R.attr.state_pressed}, shape(density, blend(fill, ink, 0.08f), stroke, radiusDp));
        s.addState(new int[]{}, shape(density, fill, stroke, radiusDp));
        return s;
    }

    private static int blend(int a, int b, float t) {
        int r = Math.round(Color.red(a) + (Color.red(b) - Color.red(a)) * t);
        int g = Math.round(Color.green(a) + (Color.green(b) - Color.green(a)) * t);
        int bl = Math.round(Color.blue(a) + (Color.blue(b) - Color.blue(a)) * t);
        return Color.rgb(r, g, bl);
    }
}
