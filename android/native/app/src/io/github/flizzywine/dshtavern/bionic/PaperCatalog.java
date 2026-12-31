package io.github.flizzywine.dshtavern.bionic;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.util.Base64;
import android.util.LruCache;
import android.view.View;
import android.webkit.CookieManager;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/** 与服务端 paper-theater/service.js 共用同一份按人物卡保存的配置。 */
final class PaperCatalog {
    interface Bridge {
        void save(int requestId, JSONObject payload);
    }

    static final ExecutorService IO = Executors.newSingleThreadExecutor();
    static final String[] TEMPLATE_ORDER = {
            "scene", "letter", "postcard", "ticket", "telegram", "map", "diary", "archive", "newspaper", "scroll", "watch", "tarot", "receipt", "phone", "vitals",
            "polaroid", "chapter", "aside", "note", "divider", "quote"
    };
    static final String[] EFFECT_KEYS = {"still", "mist", "dust", "curl", "rive"};
    static final String[] EFFECT_LABELS = {"静态", "水墨流光", "浮光微粒", "纸页微弯", "Rive 动画"};
    static final String[] SKIN_KEYS = {
            "vintage-cream", "kraft-archive", "midnight-foil", "modern-card", "antique-vellum"
    };
    static final String[] SKIN_LABELS = {
            "旧棉纸", "牛皮档案", "暗夜烫金", "现代白卡", "羊皮古卷"
    };
    static String[] skinLabels(String template) {
        switch (template) {
            case "archive": return new String[]{"牛皮档案", "旧棉纸夹", "深色植鞣皮+纸", "现代白卡", "暗夜烫金"};
            case "newspaper": return new String[]{"旧新闻纸", "现代白纸", "牛皮粗纤维", "宣纸水墨", "暗夜烫金"};
            case "scroll": return new String[]{"羊皮古卷", "宣纸水墨", "旧棉纸", "暗夜烫金", "现代绘图纸"};
            case "watch": return new String[]{"古旧黄铜", "拉丝冷银", "哑光黑铁", "鎏金珐琅", "温润青玉镶嵌"};
            case "tarot": return new String[]{"古典烫金棉纸", "黑夜暗金", "冷银星图", "东方宣纸水墨", "现代全息覆膜"};
            case "receipt": return new String[]{"雾瓷白", "曜石黑", "拉丝银", "冰川薄荷", "深海蓝"};
            case "phone": return new String[]{"拉丝钛", "深色磨砂", "陶瓷", "透明半哑光", "复古塑料"};
            case "vitals": return new String[]{"现代医疗白塑料", "军用哑黑", "工业拉丝灰", "复古绿 CRT", "未来冷蓝"};
            default: return SKIN_LABELS;
        }
    }
    static final String[] CATEGORIES = {"插画", "互动卡片", "排版组件"};

    private static final Map<String, String[]> TEMPLATES = new HashMap<>();
    private static final Set<String> ART_LIST = new HashSet<>(Arrays.asList("scene", "polaroid", "postcard"));
    private static final Set<String> FIXED_IMAGE = new HashSet<>(Arrays.asList(
            "letter", "chapter", "aside", "ticket", "telegram", "map", "diary",
            "archive", "newspaper", "scroll", "watch", "tarot", "receipt", "phone", "vitals"
    ));
    private static final Set<String> EFFECTS = new HashSet<>(Arrays.asList("scene", "polaroid", "chapter"));
    private static final Set<String> INTERACTIVE = new HashSet<>(Arrays.asList("letter", "postcard", "ticket", "telegram", "map", "diary", "archive", "newspaper", "scroll", "watch", "tarot", "receipt", "phone", "vitals", "polaroid", "widget"));

    static {
        TEMPLATES.put("scene", new String[]{"插画", "画面"});
        TEMPLATES.put("polaroid", new String[]{"插画", "画面", "题字", "日期或署名"});
        TEMPLATES.put("letter", new String[]{"互动卡片", "标题", "信件正文", "落款"});
        TEMPLATES.put("postcard", new String[]{"互动卡片", "画面", "留言", "署名"});
        TEMPLATES.put("ticket", new String[]{"互动卡片", "出发地", "目的地", "时间", "票根线索"});
        TEMPLATES.put("telegram", new String[]{"互动卡片", "编号", "密文正文", "发件与时间"});
        TEMPLATES.put("map", new String[]{"互动卡片", "标题", "地点手记"});
        TEMPLATES.put("archive", new String[]{"互动卡片", "标题", "编号", "正文", "批注"});
        TEMPLATES.put("newspaper", new String[]{"互动卡片", "刊名", "日期", "标题", "正文"});
        TEMPLATES.put("scroll", new String[]{"互动卡片", "标题", "正文", "落款"});
        TEMPLATES.put("watch", new String[]{"互动卡片", "名称", "时间", "铭文", "落款"});
        TEMPLATES.put("tarot", new String[]{"互动卡片", "牌名", "正逆位", "关键词", "牌义"});
        TEMPLATES.put("receipt", new String[]{"互动卡片", "标题", "时间或编号", "条目明细", "合计或备注"});
        TEMPLATES.put("phone", new String[]{"互动卡片", "联系人", "时间", "聊天记录", "备注"});
        TEMPLATES.put("vitals", new String[]{"互动卡片", "名称", "指标", "变化", "备注"});
        TEMPLATES.put("diary", new String[]{"互动卡片", "日期或标题", "手记正文", "夹藏便笺"});
        TEMPLATES.put("widget", new String[]{"互动卡片"});
        TEMPLATES.put("chapter", new String[]{"排版组件", "章次", "标题", "题注"});
        TEMPLATES.put("aside", new String[]{"排版组件", "注题", "注释"});
        TEMPLATES.put("note", new String[]{"排版组件", "正文", "署名"});
        TEMPLATES.put("quote", new String[]{"排版组件", "引文", "出处"});
        TEMPLATES.put("divider", new String[]{"排版组件", "分隔文字"});
        TEMPLATES.put("dropcap", new String[]{"排版组件"});
    }

    private static final class SaveTask {
        final int requestId;
        final JSONObject payload;
        SaveTask(int requestId, JSONObject payload) {
            this.requestId = requestId;
            this.payload = payload;
        }
    }

    final Activity activity;
    final String sessionId, cardPath, cardName, baseUrl;
    final Bridge bridge;
    final List<JSONObject> groups = new ArrayList<>();
    final List<JSONObject> art = new ArrayList<>();
    final List<JSONObject> scenes = new ArrayList<>();
    final List<String> issues = new ArrayList<>();
    final Set<String> selected = new LinkedHashSet<>();
    final Set<String> off = new LinkedHashSet<>();
    final List<JSONObject> custom = new ArrayList<>();
    JSONObject overrides = new JSONObject();
    JSONObject edits = new JSONObject();
    boolean enabled, reduced;
    int revision;
    String status = "已保存";
    String lastError = "";

    private final Queue<SaveTask> queue = new ArrayDeque<>();
    private SaveTask inflight;
    private int nextReqId = 1;
    private Consumer<String> statusListener;

    private final LruCache<String, Bitmap> cache = new LruCache<String, Bitmap>(8 * 1024 * 1024) {
        @Override protected int sizeOf(String key, Bitmap bmp) { return bmp.getAllocationByteCount(); }
    };
    private final Map<String, Set<View>> pendingImages = new HashMap<>();
    private final Set<String> missingImages = new HashSet<>();

    PaperCatalog(Activity activity, String sessionId, String cardPath, String cardName,
                 String baseUrl, JSONObject view, Bridge bridge) {
        this.activity = activity;
        this.sessionId = sessionId == null ? "" : sessionId;
        this.cardPath = cardPath == null ? "" : cardPath;
        this.cardName = cardName == null ? "" : cardName;
        this.baseUrl = baseUrl == null ? "" : baseUrl;
        this.bridge = bridge;
        applyView(view);
    }

    static PaperCatalog forTest(Activity activity, JSONObject view) {
        return new PaperCatalog(activity, "test", view.optString("card", "test.json"),
                view.optString("cardName", "测试卡"), "", view, null);
    }

    static void put(JSONObject o, String key, Object value) {
        try { o.put(key, value); } catch (JSONException impossible) { throw new IllegalArgumentException(impossible); }
    }

    static JSONObject copy(JSONObject o) {
        try { return new JSONObject(o.toString()); } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    static String categoryOf(String template) {
        String[] meta = TEMPLATES.get(template);
        return meta != null ? meta[0] : "排版组件";
    }

    static int fieldCount(String template) {
        String[] meta = TEMPLATES.get(template);
        return meta != null ? meta.length - 1 : 0;
    }

    static boolean usesArtList(String template) { return ART_LIST.contains(template); }
    static boolean usesFixedImage(String template) { return FIXED_IMAGE.contains(template); }
    static boolean supportsEffects(String template) { return EFFECTS.contains(template); }
    static boolean supportsSkin(String template) { return INTERACTIVE.contains(template); }

    private static int minRequiredFields(String template) {
        if ("ticket".equals(template)) return 3;
        if ("diary".equals(template)) return 2;
        return fieldCount(template);
    }

    static String effectLabel(String key) {
        for (int i = 0; i < EFFECT_KEYS.length; i++) {
            if (EFFECT_KEYS[i].equals(key)) return EFFECT_LABELS[i];
        }
        return "静态";
    }

    void applyView(JSONObject view) {
        if (view == null) return;
        missingImages.clear();
        groups.clear();
        art.clear();
        scenes.clear();
        issues.clear();
        selected.clear();
        off.clear();
        custom.clear();
        enabled = view.optBoolean("enabled");
        revision = view.optInt("revision");
        JSONArray gArr = view.optJSONArray("groups");
        if (gArr != null) {
            for (int i = 0; i < gArr.length(); i++) {
                JSONObject g = gArr.optJSONObject(i);
                if (g != null) groups.add(g);
            }
        }
        JSONArray aArr = view.optJSONArray("art");
        if (aArr != null) {
            for (int i = 0; i < aArr.length(); i++) {
                JSONObject a = aArr.optJSONObject(i);
                if (a != null) art.add(a);
            }
        }
        JSONArray scArr = view.optJSONArray("scenes");
        if (scArr != null) {
            for (int i = 0; i < scArr.length(); i++) {
                JSONObject s = scArr.optJSONObject(i);
                if (s != null) scenes.add(s);
            }
        }
        JSONArray isArr = view.optJSONArray("issues");
        if (isArr != null) {
            for (int i = 0; i < isArr.length(); i++) issues.add(isArr.optString(i));
        }
        JSONArray selArr = view.optJSONArray("selected");
        if (selArr != null) {
            for (int i = 0; i < selArr.length(); i++) selected.add(selArr.optString(i));
        }
        JSONArray offArr = view.optJSONArray("off");
        if (offArr != null) {
            for (int i = 0; i < offArr.length(); i++) off.add(offArr.optString(i));
        }
        JSONArray cArr = view.optJSONArray("custom");
        if (cArr != null) {
            for (int i = 0; i < cArr.length(); i++) {
                JSONObject c = cArr.optJSONObject(i);
                if (c != null) custom.add(c);
            }
        }
        JSONObject ov = view.optJSONObject("overrides");
        overrides = ov != null ? copy(ov) : new JSONObject();
        JSONObject ed = view.optJSONObject("edits");
        edits = ed != null ? copy(ed) : new JSONObject();
    }

    List<JSONObject> itemsOf(JSONObject group) {
        List<JSONObject> out = new ArrayList<>();
        JSONArray arr = group.optJSONArray("items");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item != null) out.add(item);
            }
        }
        return out;
    }

    List<JSONObject> allItems() {
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject g : groups) out.addAll(itemsOf(g));
        return out;
    }

    JSONObject findGroup(String id) {
        for (JSONObject g : groups) if (id.equals(g.optString("id"))) return g;
        return null;
    }

    JSONObject findItem(String key) {
        for (JSONObject item : allItems()) if (key.equals(item.optString("key"))) return item;
        return null;
    }

    JSONObject findArt(String id) {
        for (JSONObject a : art) if (id.equals(a.optString("id"))) return a;
        return null;
    }

    boolean active(JSONObject item) {
        if (item == null || "dropcap".equals(item.optString("template"))) return false;
        return selected.contains(item.optString("key")) && !off.contains(item.optString("group"));
    }

    int count() {
        return activeKeys().size();
    }

    private Set<String> activeKeys() {
        Set<String> keys = new LinkedHashSet<>();
        for (JSONObject g : groups) {
            if (off.contains(g.optString("id"))) continue;
            for (JSONObject item : itemsOf(g)) {
                if ("dropcap".equals(item.optString("template"))) continue;
                if (selected.contains(item.optString("key"))) keys.add(item.optString("key"));
            }
        }
        return keys;
    }

    String summary() {
        if (!enabled) return "未开启";
        int n = count();
        return n == 0 ? "选择组件" : n + " 个组件";
    }

    static String syntax(JSONObject item) {
        String tpl = item.optString("template");
        if ("dropcap".equals(tpl)) return "自动用于同组章首后的首段";
        StringBuilder b = new StringBuilder("【").append(item.optString("trigger"));
        if ("widget".equals(tpl)) {
            JSONArray fields = item.optJSONArray("fieldNames");
            if (fields != null && fields.length() > 0) {
                int req = Math.max(1, Math.min(fields.length(), item.optInt("minFields", fields.length())));
                for (int i = 0; i < fields.length(); i++) {
                    b.append('｜').append(fields.optString(i));
                    if (i >= req) b.append("(可选)");
                }
            }
            return b.append('】').toString();
        }
        String[] meta = TEMPLATES.get(tpl);
        int req = minRequiredFields(tpl);
        if (meta != null) {
            for (int i = 1; i < meta.length; i++) {
                b.append('｜').append(meta[i]);
                if (i - 1 >= req) b.append("(可选)");
            }
        }
        return b.append('】').toString();
    }

    static String sample(JSONObject item) {
        String tpl = item.optString("template");
        if ("dropcap".equals(tpl)) return "";
        StringBuilder b = new StringBuilder("【").append(item.optString("trigger"));
        JSONArray arr = item.optJSONArray("sample");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) b.append('｜').append(arr.optString(i));
        }
        return b.append('】').toString();
    }

    static boolean matchesWord(JSONObject item, String word) {
        if (word.equals(item.optString("trigger"))) return true;
        JSONArray aliases = item.optJSONArray("aliases");
        if (aliases != null) {
            for (int i = 0; i < aliases.length(); i++) {
                if (word.equals(aliases.optString(i))) return true;
            }
        }
        return false;
    }

    JSONObject lookup(String word) {
        JSONObject activeHit = null;
        for (JSONObject item : allItems()) {
            if ("dropcap".equals(item.optString("template"))) continue;
            if (matchesWord(item, word)) {
                if (active(item)) return item;
                if (activeHit == null) activeHit = item;
            }
        }
        return activeHit;
    }

    List<String> conflicts() {
        Set<String> seen = new HashSet<>();
        Set<String> dup = new LinkedHashSet<>();
        for (JSONObject g : groups) {
            if (off.contains(g.optString("id"))) continue;
            for (JSONObject item : itemsOf(g)) {
                if ("dropcap".equals(item.optString("template")) || !selected.contains(item.optString("key"))) continue;
                List<String> words = new ArrayList<>();
                words.add(item.optString("trigger"));
                JSONArray aliases = item.optJSONArray("aliases");
                if (aliases != null) {
                    for (int i = 0; i < aliases.length(); i++) words.add(aliases.optString(i));
                }
                for (String w : words) {
                    if (w.isEmpty()) continue;
                    if (!seen.add(w)) dup.add(w);
                }
            }
        }
        return new ArrayList<>(dup);
    }

    String prompt() {
        if (!enabled) return "";
        List<String> dup = conflicts();
        if (!dup.isEmpty()) return "";
        List<String> lines = new ArrayList<>();
        boolean hasBuiltinInteractive = false;
        boolean hasWidgetInteractive = false;
        for (JSONObject g : groups) {
            if (off.contains(g.optString("id"))) continue;
            for (JSONObject item : itemsOf(g)) {
                String tpl = item.optString("template");
                if ("dropcap".equals(tpl) || !selected.contains(item.optString("key"))) continue;
                if ("widget".equals(tpl)) hasWidgetInteractive = true;
                else if (supportsSkin(tpl)) hasBuiltinInteractive = true;
                StringBuilder line = new StringBuilder(syntax(item));
                String[] materials = skinLabels(tpl);
                if (materials != SKIN_LABELS) line.append("  本件风格：").append(String.join("/", materials));
                String note = item.optString("note");
                if (!note.isEmpty()) line.append("  ").append(note);
                if ("widget".equals(tpl)) {
                    JSONArray presets = item.optJSONArray("skinPresets");
                    if (presets != null && presets.length() > 0) {
                        List<String> skinLabels = new ArrayList<>();
                        for (int i = 0; i < presets.length(); i++) {
                            JSONObject p = presets.optJSONObject(i);
                            if (p == null) continue;
                            String label = p.optString("label");
                            if (label.isEmpty()) label = p.optString("key");
                            if (!label.isEmpty()) skinLabels.add(label);
                        }
                        if (!skinLabels.isEmpty()) line.append("  可选风格：").append(String.join("/", skinLabels));
                    }
                }
                JSONArray artList = item.optJSONArray("art");
                if (artList != null && artList.length() > 0) {
                    LinkedHashSet<String> names = new LinkedHashSet<>();
                    for (int i = 0; i < artList.length(); i++) {
                        JSONObject a = artList.optJSONObject(i);
                        if (a != null && !a.optString("name").isEmpty()) names.add(a.optString("name"));
                    }
                    if (!names.isEmpty()) line.append("  可选画面：").append(String.join("、", names));
                }
                lines.add(line.toString());
            }
        }
        if (lines.isEmpty()) return "";
        String head = "纸上剧场\n剧情适合时可在正文中另起一段使用以下组件，不必每轮使用。每个组件独占一行，字段写故事实际内容，字段内不写【】、竖线或换行。";
        if (hasBuiltinInteractive) {
            head += "\n互动卡片末尾可按需附可选属性（不写则用默认）：风格按本件列出的名称填写，未列出时可用风格=旧棉纸/牛皮档案/暗夜烫金/现代白卡/羊皮古卷，抬头=…，印章=…，封条=…，徽章=燕鸥/海锚/罗盘/星芒/皇冠/羽翼/花环/无。";
        } else if (hasWidgetInteractive) {
            head += "\n自定义小组件末尾可按需附可选属性（不写则用默认）：风格=…（按该组件列出的可选风格填写），抬头=…，印章=…，封条=…，徽章=…。";
        }
        return head + "\n" + String.join("\n", lines);
    }

    JSONObject toPreviewCatalog() {
        return toPreviewCatalog(Collections.emptyList());
    }

    JSONObject toPreviewCatalog(List<String> priorityKeys) {
        List<JSONObject> items = allItems();
        Map<String, JSONObject> byKey = new LinkedHashMap<>();
        for (JSONObject item : items) byKey.put(item.optString("key"), item);
        List<JSONObject> ordered = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        if (priorityKeys != null) {
            for (String key : priorityKeys) {
                JSONObject hit = byKey.get(key);
                if (hit != null && seen.add(key)) ordered.add(hit);
            }
        }
        for (JSONObject item : items) {
            String key = item.optString("key");
            if (active(item) && seen.add(key)) ordered.add(item);
        }
        for (JSONObject item : items) {
            String key = item.optString("key");
            if (seen.add(key)) ordered.add(item);
        }
        JSONArray previewSelected = new JSONArray();
        Set<String> usedWords = new HashSet<>();
        for (JSONObject item : ordered) {
            String tpl = item.optString("template");
            String key = item.optString("key");
            if ("dropcap".equals(tpl)) {
                if (selected.contains(key) && !off.contains(item.optString("group"))) previewSelected.put(key);
                continue;
            }
            List<String> words = new ArrayList<>();
            String trig = item.optString("trigger");
            if (!trig.isEmpty()) words.add(trig);
            JSONArray aliases = item.optJSONArray("aliases");
            if (aliases != null) {
                for (int i = 0; i < aliases.length(); i++) {
                    String a = aliases.optString(i);
                    if (!a.isEmpty()) words.add(a);
                }
            }
            boolean conflict = false;
            for (String w : words) {
                if (usedWords.contains(w)) { conflict = true; break; }
            }
            if (conflict) continue;
            usedWords.addAll(words);
            previewSelected.put(key);
        }
        JSONObject out = new JSONObject();
        put(out, "enabled", true);
        put(out, "selected", previewSelected);
        put(out, "off", new JSONArray());
        put(out, "overrides", copy(overrides));
        put(out, "groups", new JSONArray(groups));
        return out;
    }

    JSONObject toSingleItemPreviewCatalog(JSONObject item) {
        String key = item.optString("key");
        String groupId = item.optString("group", "preview");
        JSONObject grp = new JSONObject();
        put(grp, "id", groupId);
        put(grp, "name", "预览");
        put(grp, "items", new JSONArray().put(copy(item)));
        JSONObject itemOverrides = new JSONObject();
        if (overrides.has(key)) put(itemOverrides, key, overrides.opt(key));
        JSONObject out = new JSONObject();
        put(out, "enabled", true);
        put(out, "selected", new JSONArray().put(key));
        put(out, "off", new JSONArray());
        put(out, "overrides", itemOverrides);
        put(out, "groups", new JSONArray().put(grp));
        return out;
    }

    private JSONObject serializeMediaRef(JSONObject media) {
        if (media == null) return null;
        JSONObject out = new JSONObject();
        if (media.has("upload") && !media.optString("upload").isEmpty()) {
            put(out, "upload", media.optString("upload"));
            return out;
        }
        if (media.has("digest") && !media.optString("digest").isEmpty()) {
            put(out, "digest", media.optString("digest"));
            return out;
        }
        return null;
    }

    private JSONArray serializeCustom() {
        JSONArray arr = new JSONArray();
        for (JSONObject entry : custom) {
            JSONObject out = new JSONObject();
            put(out, "id", entry.optString("id"));
            put(out, "base", entry.optString("base"));
            put(out, "template", entry.optString("template"));
            put(out, "name", entry.optString("name"));
            put(out, "trigger", entry.optString("trigger"));
            put(out, "note", entry.optString("note"));
            put(out, "sample", entry.optJSONArray("sample") != null ? entry.optJSONArray("sample") : new JSONArray());
            put(out, "aliases", entry.optJSONArray("aliases") != null ? entry.optJSONArray("aliases") : new JSONArray());
            if (entry.has("placement")) put(out, "placement", entry.optString("placement"));
            if (entry.has("ornament")) put(out, "ornament", entry.optString("ornament"));
            if (!entry.optString("skin").isEmpty()) put(out, "skin", entry.optString("skin"));
            if (!entry.optString("emblem").isEmpty()) put(out, "emblem", entry.optString("emblem"));
            if (entry.optJSONObject("labels") != null) put(out, "labels", entry.optJSONObject("labels"));
            if (entry.optJSONArray("pins") != null) put(out, "pins", entry.optJSONArray("pins"));
            JSONObject cover = serializeMediaRef(entry.optJSONObject("cover"));
            if (cover != null) put(out, "cover", cover);
            else if (entry.optJSONArray("artIds") != null && entry.optJSONArray("artIds").length() > 0)
                put(out, "artIds", entry.optJSONArray("artIds"));
            else if (entry.has("imageId")) put(out, "imageId", entry.optString("imageId"));
            JSONObject anim = serializeMediaRef(entry.optJSONObject("animation"));
            if (anim != null) put(out, "animation", anim);
            if (!entry.optString("stateMachine").isEmpty()) put(out, "stateMachine", entry.optString("stateMachine"));
            if (!entry.optString("effect").isEmpty()) put(out, "effect", entry.optString("effect"));
            arr.put(out);
        }
        return arr;
    }

    private JSONObject serializeEdits() {
        JSONObject out = new JSONObject();
        JSONArray keys = edits.names();
        if (keys == null) return out;
        for (int i = 0; i < keys.length(); i++) {
            String key = keys.optString(i);
            JSONObject entry = edits.optJSONObject(key);
            if (entry == null) continue;
            JSONObject next = new JSONObject();
            put(next, "name", entry.optString("name"));
            put(next, "trigger", entry.optString("trigger"));
            put(next, "note", entry.optString("note"));
            put(next, "sample", entry.optJSONArray("sample") != null ? entry.optJSONArray("sample") : new JSONArray());
            put(next, "aliases", entry.optJSONArray("aliases") != null ? entry.optJSONArray("aliases") : new JSONArray());
            if (!entry.optString("skin").isEmpty()) put(next, "skin", entry.optString("skin"));
            if (!entry.optString("emblem").isEmpty()) put(next, "emblem", entry.optString("emblem"));
            if (entry.optJSONObject("labels") != null) put(next, "labels", entry.optJSONObject("labels"));
            if (entry.optJSONArray("pins") != null) put(next, "pins", entry.optJSONArray("pins"));
            JSONObject cover = serializeMediaRef(entry.optJSONObject("cover"));
            if (cover != null) put(next, "cover", cover);
            else if (entry.optJSONArray("artIds") != null && entry.optJSONArray("artIds").length() > 0)
                put(next, "artIds", entry.optJSONArray("artIds"));
            else if (entry.has("imageId")) put(next, "imageId", entry.optString("imageId"));
            JSONObject anim = serializeMediaRef(entry.optJSONObject("animation"));
            if (anim != null) put(next, "animation", anim);
            if (!entry.optString("stateMachine").isEmpty()) put(next, "stateMachine", entry.optString("stateMachine"));
            if (!entry.optString("effect").isEmpty()) put(next, "effect", entry.optString("effect"));
            put(out, key, next);
        }
        return out;
    }

    void setStatusListener(Consumer<String> listener) {
        statusListener = listener;
    }

    private void notifyStatus(String text) {
        status = text;
        if (statusListener != null) statusListener.accept(text);
    }

    void save(Consumer<String> listener) {
        if (listener != null) statusListener = listener;
        JSONObject payload = new JSONObject();
        put(payload, "card", cardPath);
        put(payload, "revision", revision);
        put(payload, "enabled", enabled);
        put(payload, "selected", new JSONArray(selected));
        put(payload, "off", new JSONArray(off));
        put(payload, "overrides", copy(overrides));
        put(payload, "custom", serializeCustom());
        put(payload, "edits", serializeEdits());
        if (bridge == null) {
            revision++;
            rebuildLocalGroups();
            lastError = "";
            notifyStatus("已保存");
            return;
        }
        queue.add(new SaveTask(nextReqId++, payload));
        notifyStatus("保存中…");
        drainQueue();
    }

    private void drainQueue() {
        if (inflight != null || queue.isEmpty() || bridge == null) return;
        inflight = queue.poll();
        put(inflight.payload, "revision", revision);
        bridge.save(inflight.requestId, inflight.payload);
    }

    void onSaved(int requestId, boolean ok, JSONObject freshView, String error) {
        if (inflight == null || inflight.requestId != requestId) return;
        inflight = null;
        if (ok) {
            if (freshView != null) {
                if (queue.isEmpty()) applyView(freshView);
                else revision = freshView.optInt("revision", revision + 1);
            } else {
                revision++;
            }
            lastError = "";
            if (queue.isEmpty()) {
                notifyStatus("已保存");
            } else {
                notifyStatus("保存中…");
                drainQueue();
            }
        } else {
            queue.clear();
            lastError = error == null || error.isEmpty() ? "保存失败，请重试" : error;
            notifyStatus("保存失败");
            Toast.makeText(activity, lastError, Toast.LENGTH_LONG).show();
        }
    }

    /** 供离线仪器测试或本地草稿即时回显使用。 */
    void rebuildLocalGroups() {
        JSONObject customGroup = findGroup("custom");
        if (customGroup == null) {
            customGroup = new JSONObject();
            put(customGroup, "id", "custom");
            put(customGroup, "name", "本卡自建");
            put(customGroup, "desc", "在本卡内新建的图片或互动组件。");
            put(customGroup, "custom", true);
            groups.add(customGroup);
        }
        JSONArray customItems = new JSONArray();
        for (JSONObject entry : custom) {
            JSONObject item = copy(entry);
            put(item, "group", "custom");
            put(item, "key", "custom/" + entry.optString("id"));
            put(item, "custom", true);
            customItems.put(item);
        }
        put(customGroup, "items", customItems);
        JSONArray editKeys = edits.names();
        if (editKeys != null) {
            for (int i = 0; i < editKeys.length(); i++) {
                String k = editKeys.optString(i);
                JSONObject e = edits.optJSONObject(k);
                JSONObject target = findItem(k);
                if (e == null || target == null) continue;
                if (e.has("name")) put(target, "name", e.optString("name"));
                if (e.has("trigger")) put(target, "trigger", e.optString("trigger"));
                if (e.has("note")) put(target, "note", e.optString("note"));
                if (e.optJSONArray("aliases") != null) put(target, "aliases", e.optJSONArray("aliases"));
                if (e.optJSONArray("sample") != null) put(target, "sample", e.optJSONArray("sample"));
                if (!e.optString("skin").isEmpty()) put(target, "skin", e.optString("skin"));
                if (!e.optString("emblem").isEmpty()) put(target, "emblem", e.optString("emblem"));
                put(target, "edited", true);
            }
        }
    }

    static String thumbUrlOf(JSONObject item) {
        if (item == null) return "";
        JSONObject img = item.optJSONObject("image");
        if (img != null && !img.optString("src").isEmpty()) return img.optString("src");
        JSONArray arr = item.optJSONArray("art");
        if (arr != null && arr.length() > 0) {
            JSONObject first = arr.optJSONObject(0);
            if (first != null) return first.optString("src");
        }
        return "";
    }

    private static Bitmap decodeThumb(byte[] bytes) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = Math.max(1, Math.max(bounds.outWidth, bounds.outHeight) / 240);
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
    }

    Bitmap thumb(String src, View target) {
        if (src == null || src.isEmpty()) return null;
        Bitmap hit = cache.get(src);
        if (hit != null || missingImages.contains(src)) return hit;
        Set<View> waiting = pendingImages.get(src);
        if (waiting != null) {
            if (target != null) waiting.add(target);
            return null;
        }
        Set<View> set = new HashSet<>();
        if (target != null) set.add(target);
        pendingImages.put(src, set);
        IO.execute(() -> {
            Bitmap loaded = null;
            try {
                if (src.startsWith("/api/") && !baseUrl.isEmpty()) {
                    URL url = new URL(baseUrl + src);
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(8000);
                    String cookie = CookieManager.getInstance().getCookie(baseUrl);
                    if (cookie != null && !cookie.isEmpty()) conn.setRequestProperty("Cookie", cookie);
                    try (InputStream in = conn.getInputStream()) {
                        byte[] bytes = readAll(in, 4 * 1024 * 1024);
                        loaded = decodeThumb(bytes);
                    } finally {
                        conn.disconnect();
                    }
                } else if (src.startsWith("data:")) {
                    int comma = src.indexOf(',');
                    if (comma >= 0) {
                        byte[] bytes = Base64.decode(src.substring(comma + 1), Base64.DEFAULT);
                        loaded = decodeThumb(bytes);
                    }
                }
            } catch (IOException | RuntimeException ignored) {}
            final Bitmap finalLoaded = loaded;
            activity.runOnUiThread(() -> {
                Set<View> targets = pendingImages.remove(src);
                if (finalLoaded != null) {
                    cache.put(src, finalLoaded);
                    if (targets != null) for (View v : targets) v.invalidate();
                } else {
                    missingImages.add(src);
                }
            });
        });
        return null;
    }

    private static byte[] readAll(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) >= 0) {
            if (out.size() + n > maxBytes) throw new IOException("文件过大");
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    void importImage(Uri uri, Consumer<JSONObject> ready) {
        IO.execute(() -> {
            try {
                Bitmap image = ImageDecoder.decodeBitmap(ImageDecoder.createSource(activity.getContentResolver(), uri),
                        (decoder, info, src) -> {
                            int w = info.getSize().getWidth(), h = info.getSize().getHeight();
                            float ratio = Math.min(1f, 1440f / Math.max(w, h));
                            decoder.setTargetSize(Math.max(1, Math.round(w * ratio)), Math.max(1, Math.round(h * ratio)));
                            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                        });
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                if (!image.compress(Bitmap.CompressFormat.WEBP_LOSSY, 92, out)) throw new IOException();
                byte[] bytes = out.toByteArray();
                if (bytes.length > 8 * 1024 * 1024) throw new IOException("图片超过 8 MiB");
                JSONObject res = new JSONObject();
                put(res, "upload", Base64.encodeToString(bytes, Base64.NO_WRAP));
                put(res, "mime", "image/webp");
                put(res, "width", image.getWidth());
                put(res, "height", image.getHeight());
                image.recycle();
                activity.runOnUiThread(() -> ready.accept(res));
            } catch (IOException | RuntimeException error) {
                activity.runOnUiThread(() -> Toast.makeText(activity, "无法读取图片，请换一张试试", Toast.LENGTH_SHORT).show());
            }
        });
    }

    void importRive(Uri uri, Consumer<JSONObject> ready) {
        IO.execute(() -> {
            try (InputStream in = activity.getContentResolver().openInputStream(uri)) {
                if (in == null) throw new IOException();
                byte[] bytes = readAll(in, 8 * 1024 * 1024);
                if (bytes.length <= 8 || bytes[0] != 'R' || bytes[1] != 'I' || bytes[2] != 'V' || bytes[3] != 'E') {
                    throw new IOException("请选择有效的 Rive 动画文件 (.riv)");
                }
                JSONObject res = new JSONObject();
                put(res, "upload", Base64.encodeToString(bytes, Base64.NO_WRAP));
                put(res, "mime", "application/octet-stream");
                activity.runOnUiThread(() -> ready.accept(res));
            } catch (IOException | RuntimeException error) {
                String msg = error.getMessage() != null && !error.getMessage().isEmpty()
                        ? error.getMessage() : "无法读取 Rive 动画文件";
                activity.runOnUiThread(() -> Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show());
            }
        });
    }

    static List<String> stringList(JSONArray arr) {
        if (arr == null) return Collections.emptyList();
        List<String> out = new ArrayList<>(arr.length());
        for (int i = 0; i < arr.length(); i++) out.add(arr.optString(i));
        return out;
    }

    static String[] stringArray(JSONArray arr) {
        if (arr == null) return new String[0];
        String[] out = new String[arr.length()];
        for (int i = 0; i < arr.length(); i++) out[i] = arr.optString(i);
        return out;
    }

    static JSONObject emptyEditCopy(JSONObject source) {
        JSONObject out = new JSONObject();
        put(out, "key", source.optString("key"));
        put(out, "id", source.optString("id"));
        put(out, "group", source.optString("group"));
        put(out, "base", source.optBoolean("custom") ? source.optString("base") : source.optString("id"));
        put(out, "template", source.optString("template"));
        put(out, "name", source.optString("name"));
        put(out, "trigger", source.optString("trigger"));
        put(out, "note", source.optString("note"));
        put(out, "sample", source.optJSONArray("sample") != null ? new JSONArray(stringList(source.optJSONArray("sample"))) : new JSONArray());
        put(out, "aliases", source.optJSONArray("aliases") != null ? new JSONArray(stringList(source.optJSONArray("aliases"))) : new JSONArray());
        if (source.optJSONArray("artIds") != null) put(out, "artIds", new JSONArray(stringList(source.optJSONArray("artIds"))));
        if (source.has("imageId")) put(out, "imageId", source.optString("imageId"));
        if (source.has("effect")) put(out, "effect", source.optString("effect"));
        if (!source.optString("skin").isEmpty()) put(out, "skin", source.optString("skin"));
        if (!source.optString("emblem").isEmpty()) put(out, "emblem", source.optString("emblem"));
        if (source.optJSONObject("labels") != null) put(out, "labels", copy(source.optJSONObject("labels")));
        if (source.optJSONArray("pins") != null) put(out, "pins", source.optJSONArray("pins"));
        if (source.has("stateMachine")) put(out, "stateMachine", source.optString("stateMachine"));
        if (source.has("coverDigest")) put(out, "coverDigest", source.optString("coverDigest"));
        if (source.has("animationDigest")) put(out, "animationDigest", source.optString("animationDigest"));
        if (source.has("rive")) put(out, "hasRive", true);
        if (source.optJSONObject("image") != null) put(out, "coverSrc", source.optJSONObject("image").optString("src"));
        return out;
    }
}
