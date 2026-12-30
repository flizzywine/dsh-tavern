package io.github.flizzywine.dshtavern.bionic;

import android.app.Activity;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.graphics.Typeface;
import android.net.Uri;
import android.util.AtomicFile;
import android.util.LruCache;
import android.view.View;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/** One card's editable catalog. Only the generated instructions are consumed by Node.
 * Files are published in edit order, so a slow earlier write cannot win. */
final class PaperTheater {
    static final ExecutorService IO = Executors.newSingleThreadExecutor();
    final Activity activity;
    final Typeface letterFace;
    private WaxEnvelope envelope;

    final String path;
    final File dir;
    final AtomicFile file;
    final JSONObject data;
    final List<JSONObject> items, packs, scenes, art;
    final Set<String> selected = new HashSet<>();
    final SharedPreferences progress;
    private final LruCache<String, Bitmap> cache = new LruCache<String, Bitmap>(12 * 1024 * 1024) {
        @Override protected int sizeOf(String name, Bitmap image) { return image.getAllocationByteCount(); }
    };
    private final Map<String, Set<View>> pending = new HashMap<>();
    private final Set<String> missing = new HashSet<>();
    boolean enabled, reduced;
    int revision;
    String status = "已保存";

    WaxEnvelope envelope() {
        if (envelope == null) envelope = new WaxEnvelope(letterFace);
        return envelope;
    }

    static String digest(String input) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder key = new StringBuilder();
            for (byte b : bytes) key.append(Integer.toHexString((b & 255) + 256).substring(1));
            return key.toString();
        } catch (java.security.NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
    }

    static List<JSONObject> objects(JSONArray a) throws JSONException {
        List<JSONObject> values = new ArrayList<>();
        for (int i = 0; i < a.length(); i++) values.add(a.getJSONObject(i));
        return values;
    }

    PaperTheater(Activity activity, String path) throws IOException, JSONException {
        this.activity = activity;
        letterFace = BookPaper.songTypeface(activity);
        this.path = path;
        dir = new File(activity.getFilesDir(), "t/home/.dsh-tavern/paper-theater");
        file = new AtomicFile(new File(dir, digest(path) + ".json"));
        try (InputStream stream = file.getBaseFile().exists() ? file.openRead() :
                activity.getAssets().open("paper-theater.json")) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = stream.read(buf)) >= 0;) bytes.write(buf, 0, n);
            data = new JSONObject(bytes.toString("UTF-8"));
        }
        if (data.getInt("version") != 1) throw new JSONException("组件版本不兼容");
        items = objects(data.getJSONArray("items"));
        packs = objects(data.getJSONArray("packs"));
        scenes = objects(data.getJSONArray("scenes"));
        art = objects(data.getJSONArray("art"));
        enabled = data.getBoolean("enabled");
        JSONArray ids = data.getJSONArray("selected");
        for (int i = 0; i < ids.length(); i++) selected.add(ids.getString(i));
        progress = activity.getSharedPreferences("paper-" + digest(path), 0);
    }

    static void put(JSONObject o, String key, Object value) {
        try { o.put(key, value); } catch (JSONException impossible) { throw new IllegalArgumentException(impossible); }
    }

    JSONObject pack(JSONObject p) {
        for (JSONObject group : packs) if (group.optString("id").equals(p.optString("packId"))) return group;
        throw new IllegalArgumentException("未知组件包");
    }

    boolean active(JSONObject item) {
        return selected.contains(item.optString("id")) && pack(item).optBoolean("enabled");
    }

    int count() {
        int n = 0;
        for (JSONObject p : items) if (active(p)) n++;
        return n;
    }

    String summary() { return !enabled ? "未开启" : count() == 0 ? "选择组件" : count() + " 个组件"; }

    static boolean matches(JSONObject p, String field, String name) {
        if (name.equals(p.optString(field))) return true;
        JSONArray aliases = p.optJSONArray("aliases");
        for (int i = 0; aliases != null && i < aliases.length(); i++)
            if (name.equals(aliases.optString(i))) return true;
        return false;
    }

    JSONObject lookup(String trigger) {
        for (JSONObject p : items) if (matches(p, "trigger", trigger)) return p;
        return null;
    }

    static String sample(JSONObject p) {
        StringBuilder b = new StringBuilder("【").append(p.optString("trigger"));
        JSONArray defaults = p.optJSONArray("defaults");
        for (int i = 0; i < defaults.length(); i++) b.append('｜').append(defaults.optString(i));
        return b.append('】').toString();
    }

    String prompt() {
        if (!enabled || count() == 0) return "";
        StringBuilder text = new StringBuilder("纸上剧场\n剧情适合时可在正文中另起一段使用下列组件，不必每轮使用。将字段替换为故事里的实际内容，每个组件独占一行，字段内不要使用【】或竖线。\n");
        boolean landscapes = false;
        for (JSONObject p : items) if (active(p)) {
            text.append(p.optString("syntax"));
            if (!p.optString("note").isEmpty()) text.append("  ").append(p.optString("note"));
            text.append('\n');
            landscapes |= p.optBoolean("reusableArt") && !p.has("image");
        }
        if (landscapes) {
            text.append("可选画面");
            for (JSONObject image : art) text.append("  ").append(image.optString("name"));
        }
        return text.toString().trim();
    }

    void save(Consumer<String> result) {
        put(data, "items", new JSONArray(items));
        put(data, "enabled", enabled);
        put(data, "selected", new JSONArray(selected));
        put(data, "prompt", prompt());
        byte[] snapshot = data.toString().getBytes(StandardCharsets.UTF_8);
        int writeRevision = ++revision;
        status = "保存中…";
        IO.execute(() -> {
            FileOutputStream out = null;
            try {
                out = file.startWrite();
                out.write(snapshot);
                file.finishWrite(out);
                activity.runOnUiThread(() -> {
                    if (writeRevision == revision) result.accept(status = "已保存");
                });
            } catch (IOException error) {
                file.failWrite(out);
                activity.runOnUiThread(() -> {
                    if (writeRevision == revision) {
                        result.accept(status = "保存失败");
                        Toast.makeText(activity, "纸上剧场保存失败，请重试", Toast.LENGTH_LONG).show();
                    }
                });
            }
        });
    }

    String imageKey(JSONObject p, String location) {
        if (p.has("image")) return p.optString("image");
        String id = p.optString("artId");
        for (JSONObject image : art) if (matches(image, "name", location)) id = image.optString("id");
        return "paper-" + id + ("rain".equals(id) ? 0 : p.optInt("mode")) + ".webp";
    }

    Bitmap image(String key, boolean thumbnail, View target) {
        String cacheKey = thumbnail ? "thumb:" + key : key;
        Bitmap value = cache.get(cacheKey);
        if (value != null || missing.contains(cacheKey)) return value;
        Set<View> waiting = pending.get(cacheKey);
        if (waiting != null) {
            waiting.add(target);
            return null;
        }
        pending.computeIfAbsent(cacheKey, k -> new HashSet<>()).add(target);
        IO.execute(() -> {
            try (InputStream stream = key.startsWith("paper-") ? activity.getAssets().open(key)
                    : new java.io.FileInputStream(new File(dir, key))) {
                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inSampleSize = thumbnail ? 4 : 1;
                Bitmap loaded = BitmapFactory.decodeStream(stream, null, options);
                if (loaded != null) cache.put(cacheKey, loaded);
            } catch (IOException ignored) { /* The location label remains readable. */ }
            activity.runOnUiThread(() -> {
                // Missing artwork keeps its readable caption without retrying on every frame.
                Set<View> targets = pending.remove(cacheKey);
                if (cache.get(cacheKey) == null) missing.add(cacheKey);
                else for (View view : targets) view.invalidate();
            });
        });
        return null;
    }

    void importImage(Uri uri, Consumer<String> ready) {
        IO.execute(() -> {
            try {
                Bitmap image = ImageDecoder.decodeBitmap(ImageDecoder.createSource(activity.getContentResolver(), uri),
                        (decoder, info, src) -> {
                            int w = info.getSize().getWidth(), h = info.getSize().getHeight();
                            float ratio = Math.min(1f, 1440f / Math.max(w, h));
                            decoder.setTargetSize(Math.max(1, Math.round(w * ratio)), Math.max(1, Math.round(h * ratio)));
                            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                        });
                String name = UUID.randomUUID() + ".webp";
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
                try (FileOutputStream out = new FileOutputStream(new File(dir, name))) {
                    if (!image.compress(Bitmap.CompressFormat.WEBP_LOSSY, 92, out)) throw new IOException();
                }
                activity.runOnUiThread(() -> ready.accept(name));
            } catch (IOException | RuntimeException error) {
                activity.runOnUiThread(() -> Toast.makeText(activity, "无法读取图片，请换一张试试", Toast.LENGTH_SHORT).show());
            }
        });
    }

    PaperProp parse(String value, String floor, int paragraph, View target) {
        String raw = value.trim();
        if (!raw.startsWith("【") || !raw.endsWith("】")) return null;
        String inside = raw.substring(1, raw.length() - 1);
        if (inside.contains("【") || inside.contains("】")) return null;
        String[] fields = inside.split("[｜|]", -1);
        JSONObject item = lookup(fields[0].trim());
        if (item == null || fields.length != item.optJSONArray("defaults").length() + 1) return null;
        String[] args = Arrays.copyOfRange(fields, 1, fields.length);
        for (int i = 0; i < args.length; i++) args[i] = args[i].trim();
        String key = floor == null ? null : digest(floor + "\n" + paragraph + "\n" + raw);
        return new PaperProp(this, item, args, key, target);
    }
}
