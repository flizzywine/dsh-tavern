package io.github.flizzywine.dshtavern.bionic;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.Locale;

/**
 * 安装包来源提醒、防倒卖与二次打包免责声明弹窗（全版本均展示）：
 * - 官方签名通过：首次启动（及升级新版后首次启动）展示免费开源、无广告与防倒卖声明；
 * - 非官方签名/被修改/多 DEX/注入组件/调试构建：升级展示高警示安全提醒、双端校验详情、救援存档入口与二次打包免责声明。
 */
final class TamperWarningDialog {
    static final int UNLOCK_DELAY_SECONDS = 3;

    static final class Palette {
        final boolean darkMode;
        final int bg, card, track, segmentTrack, segmentCard, hairline, ink, muted, accent, danger, ok;

        Palette(boolean darkMode, int bg, int card, int track, int segmentTrack, int segmentCard,
                int hairline, int ink, int muted, int accent, int danger, int ok) {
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
            this.danger = danger;
            this.ok = ok;
        }
    }

    interface Callbacks {
        void openUrl(Uri uri);
        void copyText(String label, String text, String toast);
        void startRescueExport();
        void onAcknowledged(ApkIntegrity.Report report);
    }

    private TamperWarningDialog() {
    }

    static String titleText(boolean english, boolean unofficial) {
        if (unofficial) {
            return english ? "Unofficial Build Warning & Disclaimer" : "非官方版本警告与免责声明";
        }
        return english ? "Free & Open-Source Notice" : "免费开源声明与防倒卖提醒";
    }

    static String confirmLabel(boolean english, boolean unofficial, int secondsLeft) {
        String base = unofficial
                ? (english ? "I Understand the Risks" : "我已知晓风险，继续使用")
                : (english ? "I Understand, Continue" : "我已知晓，进入使用");
        return secondsLeft > 0 ? base + " (" + secondsLeft + "s)" : base;
    }

    static String plainTextReport(boolean english, ApkIntegrity.Report report, String versionName) {
        boolean unofficial = report != null && report.isUnofficial();
        StringBuilder sb = new StringBuilder();
        sb.append(titleText(english, unofficial)).append('\n');
        if (versionName != null && !versionName.isEmpty()) {
            sb.append(english ? "Version: " : "当前版本：").append(versionName).append('\n');
        }
        sb.append('\n');
        if (unofficial) {
            sb.append(english
                    ? "WARNING: This APK did not pass dual-side (Java + Node) integrity verification. It may have been modified, repackaged with ads, or compiled with a non-official signing key.\n\n"
                    : "警告：当前安装包未通过 Java + Node 双端完整性校验，其签名证书、文件结构或组件与官方发布版本不一致，可能被第三方二次打包、植入广告或修改了代码。\n\n");
        } else {
            sb.append(english
                    ? "Official Signature Verified: This APK matches the official DSH Tavern release signature.\n\n"
                    : "官方签名校验通过：当前安装包与 DSH Tavern 官方发布签名一致。\n\n");
        }
        sb.append(english
                ? "1. Free & Ad-Free Policy: DSH Tavern is completely free and open source (GNU AGPL-3.0). Official builds NEVER contain splash ads, pop-up ads, promotional redirects, or paid unlocks.\n"
                : "1. 永久免费与无广告声明：DSH Tavern 为完全开源、永久免费的社区项目（GNU AGPL-3.0）。官方版本绝不包含任何开屏广告、插屏广告、推广弹窗或付费解锁功能。\n");
        sb.append(english
                ? "2. Anti-Reselling Alert: If you paid money for this installer (via resellers, paid download links, paid groups, or paid installation services), request a refund immediately.\n"
                : "2. 防倒卖提醒：如果您通过电商平台、二手交易、付费网盘、付费群或第三方代装付费购买了本软件，请立即申请退款并谨防受骗！\n");
        sb.append(english
                ? "3. Disclaimer: The original developers are NOT affiliated with and do NOT authorize any third-party reselling, repackaging, or ad injection. Any ads, fees, privacy/account risks, disputes, or losses caused by third-party distribution or modification are solely the responsibility of that third party.\n"
                : "3. 免责声明：原项目与开发者从未授权任何第三方进行商业倒卖、二次打包或广告植入。因第三方售卖、代装、修改或植入广告所引发的费用纠纷、异常权限、隐私/账号风险或任何直接与间接损失，均与原项目及开发者无关，原项目不承担任何责任。\n");
        sb.append('\n');
        sb.append(english ? "Official Releases: " : "官方免费发布页：").append(ApkIntegrity.OFFICIAL_RELEASES_URL).append('\n');
        sb.append(english ? "Official Repository: " : "官方开源仓库：").append(AboutDialog.REPO_URL).append('\n');
        if (report != null) {
            sb.append('\n').append(report.detailText(english));
        }
        return sb.toString().trim();
    }

    static AlertDialog show(Activity activity, AlertDialog.Builder builder, Palette palette,
                            ApkIntegrity.Report report, String versionName, boolean requireCountdown,
                            Callbacks callbacks) {
        final ApkIntegrity.Report snapshot = report != null ? report : ApkIntegrity.currentReport();
        final boolean unofficial = snapshot.isUnofficial();
        final boolean[] english = {AboutDialog.defaultEnglish(Locale.getDefault())};
        final int[] remaining = {requireCountdown ? UNLOCK_DELAY_SECONDS : 0};
        final float density = activity.getResources().getDisplayMetrics().density;
        final Handler timerHandler = new Handler(Looper.getMainLooper());

        LinearLayout container = new LinearLayout(activity);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(dp(density, 16), dp(density, 10), dp(density, 16), dp(density, 4));

        // 顶部中/英文分段切换器
        LinearLayout switcher = new LinearLayout(activity);
        switcher.setOrientation(LinearLayout.HORIZONTAL);
        switcher.setBackground(shape(density, palette.segmentTrack, palette.darkMode ? palette.hairline : 0, 12));
        Button zhBtn = segButton(activity, density, "中文");
        Button enBtn = segButton(activity, density, "English");
        LinearLayout.LayoutParams segLp = new LinearLayout.LayoutParams(0, dp(density, 34), 1);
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
                .setTitle(titleText(english[0], unofficial))
                .setView(container)
                .setCancelable(false)
                .setNeutralButton(english[0] ? "Copy Details" : "复制声明", null)
                .setPositiveButton(confirmLabel(english[0], unofficial, remaining[0]), null)
                .create();
        dialog.setCanceledOnTouchOutside(false);

        Runnable[] updatePositive = new Runnable[1];
        updatePositive[0] = () -> {
            Button pos = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            if (pos == null) return;
            pos.setText(confirmLabel(english[0], unofficial, remaining[0]));
            pos.setEnabled(remaining[0] <= 0);
        };

        Runnable[] tick = new Runnable[1];
        tick[0] = () -> {
            if (!dialog.isShowing()) return;
            if (remaining[0] > 0) {
                remaining[0]--;
                updatePositive[0].run();
                if (remaining[0] > 0) {
                    timerHandler.postDelayed(tick[0], 1000L);
                }
            }
        };

        Runnable[] render = new Runnable[1];
        render[0] = () -> {
            boolean en = english[0];
            dialog.setTitle(titleText(en, unofficial));
            styleSegment(zhBtn, density, palette, !en);
            styleSegment(enBtn, density, palette, en);

            Button neutral = dialog.getButton(AlertDialog.BUTTON_NEUTRAL);
            if (neutral != null) {
                neutral.setText(unofficial
                        ? (en ? "Copy Details" : "复制校验详情")
                        : (en ? "Copy Notice" : "复制声明"));
            }
            updatePositive[0].run();

            body.removeAllViews();
            populateBody(activity, density, palette, body, en, snapshot, versionName, dialog, callbacks);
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
                    if (callbacks != null) {
                        callbacks.copyText(
                                titleText(en, unofficial),
                                plainTextReport(en, snapshot, versionName),
                                en ? "Copied notice & verification details" : "已复制免责声明与校验详情"
                        );
                    }
                });
            }
            Button positive = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            if (positive != null) {
                positive.setOnClickListener(v -> {
                    if (remaining[0] > 0) return;
                    timerHandler.removeCallbacks(tick[0]);
                    dialog.dismiss();
                    if (callbacks != null) callbacks.onAcknowledged(snapshot);
                });
            }
            if (remaining[0] > 0) {
                timerHandler.postDelayed(tick[0], 1000L);
            }
        });
        dialog.setOnDismissListener(d -> timerHandler.removeCallbacks(tick[0]));

        dialog.show();
        return dialog;
    }

    private static void populateBody(Activity activity, float density, Palette palette, LinearLayout body,
                                     boolean en, ApkIntegrity.Report report, String versionName,
                                     AlertDialog dialog, Callbacks callbacks) {
        boolean unofficial = report.isUnofficial();
        int badgeColor = unofficial ? palette.danger : palette.ok;
        int bannerFill = blend(palette.card, badgeColor, palette.darkMode ? 0.18f : 0.08f);

        // 1. 顶部核心警示/声明卡片
        LinearLayout banner = new LinearLayout(activity);
        banner.setOrientation(LinearLayout.VERTICAL);
        banner.setBackground(shape(density, bannerFill, badgeColor, 14));
        banner.setPadding(dp(density, 14), dp(density, 12), dp(density, 14), dp(density, 12));
        body.addView(banner, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        TextView headline = label(activity, density, banner, 15, badgeColor, true);
        if (unofficial) {
            headline.setText(en
                    ? "⚠ Unofficial or Modified APK Detected"
                    : "⚠ 检测到非官方签名或被修改的安装包");
        } else {
            headline.setText(en
                    ? "✓ Official Build · 100% Free & Ad-Free"
                    : "✓ 官方正版校验通过 · 永久免费无广告");
        }

        TextView lead = label(activity, density, banner, 13, palette.ink, false);
        lead.setPadding(0, dp(density, 6), 0, 0);
        if (unofficial) {
            lead.setText(en
                    ? "This APK failed dual-side (Java + Node) integrity checks. It may have been repackaged by a third party with ads, pop-ups, trackers, or modified code.\n\nOfficial DSH Tavern builds are 100% free, open source, and NEVER contain ads or paid unlocks."
                    : "当前安装包未通过 Java + Node 双端完整性校验，其签名、结构或组件与官方发布版不一致，可能已被第三方二次打包、植入广告 SDK 或修改代码。\n\nDSH Tavern 官方版完全开源、永久免费，绝不包含任何开屏广告、插屏广告、引流弹窗或付费解锁功能。");
        } else {
            lead.setText(en
                    ? "DSH Tavern is a free, open-source community project (GNU AGPL-3.0). Official releases NEVER contain splash ads, pop-up ads, promotional redirects, or paid unlocks.\n\nIf you paid to buy or download this APK (from resellers, paid links, or paid groups), request a refund immediately!"
                    : "DSH Tavern 为完全开源、永久免费的社区项目（GNU AGPL-3.0）。官方版本绝不包含任何开屏广告、插屏广告、推广弹窗或付费解锁功能。\n\n如果您是通过电商、二手平台、付费网盘、付费群或第三方代装花钱购买的本安装包，请立即申请退款并谨防受骗！");
        }

        // 2. 免责声明卡片
        sectionHeading(activity, density, palette, body, en ? "Disclaimer" : "免责声明");
        LinearLayout disclaimerCard = card(activity, density, palette, body, 0);
        TextView d1 = label(activity, density, disclaimerCard, 12.5f, palette.ink, false);
        if (unofficial) {
            d1.setText(en
                    ? "• Any ads, forced redirects, paywalls, extra permissions, account/API key exposure, or data loss in this build are caused solely by third-party modification or repackaging, and have NO affiliation with the DSH Tavern authors.\n\n"
                    + "• If you paid for this APK, request a refund immediately. The original project does not authorize any commercial reselling or ad-supported redistribution and assumes no liability for any direct or indirect damages.\n\n"
                    + "• Under GNU AGPL-3.0, any party modifying or redistributing this software independently bears full legal and source-disclosure obligations."
                    : "• 如您在使用中遇到开屏广告、插屏广告、强制跳转、推广弹窗、收费解锁、异常权限索取、账号/API Key 风险或数据损坏，均系第三方二次打包或修改行为所致，与 DSH Tavern 原项目及开发者毫无关联。\n\n"
                    + "• 如您系付费购买本安装包，请立即申请退款。原项目从未授权任何商业倒卖、代装收费或含广告分发，不对非官方版本的安全性、合规性及任何直接或间接损失承担责任。\n\n"
                    + "• 依据 GNU AGPL-3.0 协议，任何二次修改与再分发方须独立承担全部法律责任及完整对应源码公开义务。");
        } else {
            d1.setText(en
                    ? "• The developers have NEVER authorized any third party to sell this software, charge download/installation fees, or bundle ads.\n\n"
                    + "• The original project is provided \"AS IS\" under GNU AGPL-3.0 and bears no responsibility for purchase disputes, reseller promises, third-party services, or damages arising from unofficial distribution channels.\n\n"
                    + "• Always obtain updates exclusively from the official GitHub repository below."
                    : "• 原项目与开发者从未授权任何个人或商家倒卖本软件、收取下载/代装费用或捆绑推广广告。\n\n"
                    + "• 本软件依据 GNU AGPL-3.0 按“现状”提供，开发者不对第三方倒卖交易纠纷、虚假售后承诺、第三方服务风险或非官方渠道带来的任何损失承担责任。\n\n"
                    + "• 请认准下方官方开源仓库免费获取与更新。");
        }

        // 3. 官方渠道与救援操作
        sectionHeading(activity, density, palette, body,
                unofficial ? (en ? "Recommended Actions" : "建议操作与官方渠道")
                        : (en ? "Official Free Channels" : "官方免费获取渠道"));
        LinearLayout actionsCard = card(activity, density, palette, body, 0);
        if (unofficial) {
            TextView rescueTip = label(activity, density, actionsCard, 12.5f, palette.muted, false);
            rescueTip.setText(en
                    ? "If you already have chats or character cards here, export a rescue backup first, then uninstall this APK and install the official free release (different signatures cannot overwrite each other)."
                    : "如本机已有重要角色卡或对话存档，请先点击下方「导出救援存档」完成备份，再卸载当前版本并前往官方发布页重新安装正版（签名不同无法直接覆盖安装）。");
            rescueTip.setPadding(0, 0, 0, dp(density, 8));
        }

        LinearLayout row1 = new LinearLayout(activity);
        row1.setOrientation(LinearLayout.HORIZONTAL);
        row1.setGravity(Gravity.CENTER_VERTICAL);
        actionsCard.addView(row1, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        row1.addView(actionButton(activity, density, palette,
                unofficial ? (en ? "Official Releases" : "前往官方下载正版") : (en ? "Official Releases" : "官方免费发布页"),
                true, v -> {
                    if (callbacks != null) callbacks.openUrl(Uri.parse(ApkIntegrity.OFFICIAL_RELEASES_URL));
                }));
        row1.addView(spacer(activity, density, 8));
        row1.addView(actionButton(activity, density, palette,
                en ? "Copy Official URL" : "复制官网地址",
                false, v -> {
                    if (callbacks != null) {
                        callbacks.copyText(
                                "DSH Tavern Official Releases",
                                ApkIntegrity.OFFICIAL_RELEASES_URL,
                                en ? "Copied official release URL" : "已复制官方发布页地址"
                        );
                    }
                }));

        if (unofficial) {
            LinearLayout row2 = new LinearLayout(activity);
            row2.setOrientation(LinearLayout.HORIZONTAL);
            row2.setGravity(Gravity.CENTER_VERTICAL);
            LinearLayout.LayoutParams row2Lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            row2Lp.topMargin = dp(density, 8);
            actionsCard.addView(row2, row2Lp);
            row2.addView(actionButton(activity, density, palette,
                    en ? "Export Rescue Backup" : "导出救援存档（先备份再换正版）",
                    false, v -> {
                        if (callbacks != null) {
                            dialog.dismiss();
                            callbacks.onAcknowledged(report);
                            callbacks.startRescueExport();
                        }
                    }));
        }

        TextView urlLine = label(activity, density, actionsCard, 11.5f, palette.accent, false);
        urlLine.setTypeface(Typeface.MONOSPACE);
        urlLine.setTextIsSelectable(true);
        urlLine.setText(ApkIntegrity.OFFICIAL_RELEASES_URL);
        urlLine.setPadding(0, dp(density, 8), 0, 0);

        // 4. 双端校验详情
        sectionHeading(activity, density, palette, body,
                en ? "Dual-Side Verification Details" : "双端签名与完整性核验");
        LinearLayout detailCard = card(activity, density, palette, body, 0);
        TextView detailView = label(activity, density, detailCard, 11.5f, palette.muted, false);
        detailView.setTypeface(Typeface.MONOSPACE);
        detailView.setTextIsSelectable(true);
        detailView.setText(report.detailText(en));
    }

    private static View spacer(Activity activity, float density, int dpWidth) {
        View v = new View(activity);
        v.setLayoutParams(new LinearLayout.LayoutParams(dp(density, dpWidth), 1));
        return v;
    }

    private static Button segButton(Activity activity, float density, String text) {
        Button b = new Button(activity);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(13f);
        b.setStateListAnimator(null);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setPadding(dp(density, 10), 0, dp(density, 10), 0);
        return b;
    }

    private static void styleSegment(Button b, float density, Palette palette, boolean active) {
        if (active) {
            b.setBackground(shape(density, palette.segmentCard, palette.hairline, 9));
            b.setTextColor(palette.accent);
            b.setTypeface(Typeface.DEFAULT_BOLD);
        } else {
            b.setBackground(shape(density, Color.TRANSPARENT, 0, 9));
            b.setTextColor(palette.muted);
            b.setTypeface(Typeface.DEFAULT);
        }
    }

    private static Button actionButton(Activity activity, float density, Palette palette,
                                       String text, boolean primary, View.OnClickListener click) {
        Button b = new Button(activity);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(12.5f);
        b.setTypeface(primary ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        b.setTextColor(primary ? palette.accent : palette.ink);
        b.setBackground(pressable(density, primary ? palette.card : palette.track, primary ? palette.accent : palette.hairline, palette.ink, 10));
        b.setStateListAnimator(null);
        b.setMinHeight(0);
        b.setMinimumHeight(dp(density, 34));
        b.setPadding(dp(density, 12), dp(density, 6), dp(density, 12), dp(density, 6));
        b.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        b.setOnClickListener(click);
        return b;
    }

    private static void sectionHeading(Activity activity, float density, Palette palette, LinearLayout parent, String text) {
        TextView t = label(activity, density, parent, 12, palette.muted, true);
        t.setText(text);
        t.setPadding(dp(density, 4), dp(density, 14), 0, dp(density, 6));
    }

    private static LinearLayout card(Activity activity, float density, Palette palette, LinearLayout parent, int topDp) {
        LinearLayout c = new LinearLayout(activity);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setBackground(shape(density, palette.card, palette.hairline, 14));
        c.setPadding(dp(density, 14), dp(density, 12), dp(density, 14), dp(density, 12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(density, topDp);
        parent.addView(c, lp);
        return c;
    }

    private static TextView label(Activity activity, float density, ViewGroup parent, float sizeSp, int color, boolean bold) {
        TextView t = new TextView(activity);
        t.setTextSize(sizeSp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLineSpacing(0, 1.32f);
        parent.addView(t, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        return t;
    }

    private static int dp(float density, float v) {
        return Math.round(v * density);
    }

    private static GradientDrawable shape(float density, int fill, int stroke, float radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(dp(density, radiusDp));
        if (stroke != 0) d.setStroke(Math.max(1, dp(density, 1)), stroke);
        return d;
    }

    private static Drawable pressable(float density, int fill, int stroke, int ink, float radiusDp) {
        StateListDrawable s = new StateListDrawable();
        s.addState(new int[]{android.R.attr.state_pressed}, shape(density, blend(fill, ink, 0.08f), stroke, radiusDp));
        s.addState(new int[0], shape(density, fill, stroke, radiusDp));
        return s;
    }

    private static int blend(int a, int b, float t) {
        int r = Math.round(Color.red(a) * (1 - t) + Color.red(b) * t);
        int g = Math.round(Color.green(a) * (1 - t) + Color.green(b) * t);
        int bl = Math.round(Color.blue(a) * (1 - t) + Color.blue(b) * t);
        return Color.rgb(r, g, bl);
    }
}
