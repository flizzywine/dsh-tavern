package io.github.flizzywine.dshtavern.bionic;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.text.Layout;
import android.text.StaticLayout;
import android.graphics.Typeface;
import android.text.TextPaint;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** One floor at a time. Keep the shaped paragraph and clip on line boundaries,
 * so a page break never splits a glyph or changes the paragraph's line breaks. */
final class ReaderPages {
    static final class Piece {
        final int paragraph, y, height, first;
        final String id;
        PaperProp prop;
        final StaticLayout layout;
        final boolean player, divider;

        Piece(int paragraph, int y, int height, String id, StaticLayout layout, int first, boolean player, boolean divider) {
            this.player = player;
            this.divider = divider;
            this.paragraph = paragraph;
            this.y = y;
            this.height = height;
            this.id = id;
            this.layout = layout;
            this.first = first;
        }

        int offset() { return layout == null ? 0 : layout.getLineStart(first); }

        void draw(Canvas canvas) {
            if (layout == null) return;
            canvas.save();
            canvas.clipRect(0, y, layout.getWidth(), y + height);
            canvas.translate(0, y - layout.getLineTop(first));
            layout.draw(canvas);
            canvas.restore();
        }
    }

    final List<List<Piece>> pages = new ArrayList<>();
    private List<Piece> page;
    private final int width, height, gap, quill, dividerGap;
    private final int heading, running;
    private final BookPaper theme;
    private int y;

    int header(int index) { return index == 0 ? heading : running; }

    private void next() {
        y = header(pages.size());
        pages.add(page = new ArrayList<>());
    }

    ReaderPages(JSONArray blocks, int width, int height, float scale, int size,
                BookPaper theme, boolean serif, int spacing, boolean waiting) throws JSONException {
        this(blocks, width, height, scale, size, theme, serif, spacing, waiting, null, null, null);
    }

    ReaderPages(JSONArray blocks, int width, int height, float scale, int size,
                BookPaper theme, boolean serif, int spacing, boolean waiting,
                PaperTheater catalog, String floor, android.view.View target) throws JSONException {
        this.theme = theme;
        this.width = width;
        this.height = theme.stream ? Integer.MAX_VALUE / 2 : height;
        // Reserve the heading before line breaking, including on a card-only floor.
        heading = theme.stream ? Math.round(scale * 28) : theme.quiet ? Math.round(scale * 9) : Math.min(Math.round(scale * 65), height / 3);
        running = theme.quiet ? heading : Math.min(Math.round(scale * 41), height / 4);
        gap = Math.round(size * scale * (theme.stream || theme.quiet ? .92f : .71f));
        quill = theme.stream
                ? Math.min(width - Math.max(1, width / 4), Math.round(44 * scale))
                : Math.min(width / 3, Math.round((theme.quiet ? 15 : 23) * scale));
        dividerGap = Math.round(scale * (theme.quiet ? 26 : 39));
        next();
        TextPaint body = new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        body.setTypeface(serif ? theme.song : Typeface.DEFAULT);
        body.setTextSize(size * scale);
        body.setColor(theme.ink);
        body.setLetterSpacing(theme.stream ? .01f : theme.quiet ? .018f : .028f);
        TextPaint player = new TextPaint(body);
        player.setTextSize(body.getTextSize() * .91f);
        player.setColor(theme.stream ? 0xff195c50 : theme.accent);
        TextPaint quote = new TextPaint(body);
        quote.setColor(0xffebcda4);
        float leading = spacing == 0 ? 1.64f : spacing == 1 ? 1.86f : 2.02f;
        for (int i = 0; i < blocks.length(); i++) {
            JSONObject block = blocks.getJSONObject(i);
            int paragraph = block.getInt("paragraph");
            if (block.has("id")) {
                int h = (int) Math.ceil(block.optDouble("height", 0) * scale);
                if (h <= 0) continue;
                if (!theme.stream) {
                    if (!page.isEmpty() && y + h > this.height) next();
                    h = Math.min(h, this.height - y);
                }
                page.add(new Piece(paragraph, y, h, block.getString("id"), null, 0, false, false));
                y += h + gap;
            } else {
                boolean input = block.optBoolean("player");
                String value = block.getString("text");
                String trimmed = value.trim();
                if (!input && catalog != null && trimmed.startsWith("【")) {
                    PaperProp prop = catalog.parse(trimmed, floor, paragraph, target);
                    if (prop != null) {
                        if (catalog.enabled && catalog.active(prop.item)) {
                            int h = Math.max(1, prop.height(width, scale));
                            if (!page.isEmpty() && y + h > this.height) next();
                            h = Math.min(h, this.height - y);
                            Piece piece = new Piece(paragraph, y, h, null, null, 0, false, false);
                            piece.prop = prop;
                            page.add(piece);
                            y += h + gap;
                            continue;
                        }
                        value = android.text.TextUtils.join("\n", prop.fields);
                    }
                }
                boolean dialogue = theme.quiet && (block.optBoolean("dialogue")
                        || (trimmed.startsWith("“") && trimmed.endsWith("”"))
                        || (trimmed.startsWith("「") && trimmed.endsWith("」"))
                        || (trimmed.startsWith("『") && trimmed.endsWith("』")));
                text(value, paragraph, input ? player : dialogue ? quote : body, input, input ? 1.8f : leading);
            }
        }
        if (page.isEmpty()) text(waiting ? "等待回复…" : "本楼暂无内容。", 0, body, false, leading);
    }

    private void text(String text, int paragraph, TextPaint paint, boolean input, float leading) {
        float extra = Math.max(0, paint.getTextSize() * leading - (paint.descent() - paint.ascent()));
        int lineWidth = input ? width - quill : width;
        if (theme.stream && input) {
            lineWidth = Math.max(1, Math.min(lineWidth, (int) Math.ceil(Layout.getDesiredWidth(text, paint))));
            if (!page.isEmpty()) y += Math.round(paint.getTextSize() * .6f);
        }
        StaticLayout.Builder builder = StaticLayout.Builder.obtain(text, 0, text.length(), paint, lineWidth)
                .setIncludePad(false).setLineSpacing(extra, 1f);
        if (!theme.stream && !theme.quiet) {
            if (input) builder.setAlignment(Layout.Alignment.ALIGN_CENTER);
            else builder.setIndents(new int[]{Math.min(width / 3, Math.round(paint.getTextSize() * 2)), 0}, null);
        }
        StaticLayout layout = builder.build();
        for (int line = 0; line < layout.getLineCount();) {
            if (!page.isEmpty() && y + layout.getLineBottom(line) - layout.getLineTop(line) > height) next();
            int first = line++, top = layout.getLineTop(first);
            while (line < layout.getLineCount() && y + layout.getLineBottom(line) - top <= height) line++;
            if (line < layout.getLineCount()) {
                if (line - first == 1 && !page.isEmpty()) {
                    next();
                    line = first;
                    continue;
                }
                if (line - first > 2 && line + 1 == layout.getLineCount()) line--;
            }
            int h = layout.getLineBottom(line - 1) - top;
            boolean divider = input && line == layout.getLineCount();
            page.add(new Piece(paragraph, y, h, null, layout, first, input, divider));
            y += h + (divider ? dividerGap : gap + Math.round(extra * .65f));
            if (line < layout.getLineCount()) next();
        }
    }

    static String canonicalBlockId(String id) {
        if (id == null) return null;
        int sep = id.indexOf("::");
        return sep >= 0 ? id.substring(sep + 2) : id;
    }

    static boolean sameBlock(String pieceId, String targetId) {
        if (pieceId == null || targetId == null || targetId.isEmpty()) return false;
        return targetId.equals(pieceId) || targetId.equals(canonicalBlockId(pieceId));
    }

    int contentHeight() { return Math.max(y, heading); }

    JSONObject bookmark(int index) throws JSONException {
        Piece piece = pages.get(index).get(0);
        return new JSONObject().put("paragraph", piece.paragraph).put("offset", piece.offset())
                .put("block", canonicalBlockId(piece.id)).put("start", index == 0);
    }

    JSONObject bookmarkAtY(int offsetY) throws JSONException {
        List<Piece> items = pages.get(0);
        Piece chosen = items.get(items.size() - 1);
        for (Piece piece : items) {
            if (piece.y + piece.height > offsetY) {
                chosen = piece;
                break;
            }
        }
        int offset = 0;
        if (chosen.layout != null) {
            int vertical = chosen.layout.getLineTop(chosen.first) + Math.max(0, Math.min(chosen.height - 1, offsetY - chosen.y));
            int line = chosen.layout.getLineForVertical(vertical);
            offset = chosen.layout.getLineStart(line);
        }
        return new JSONObject().put("paragraph", chosen.paragraph).put("offset", offset)
                .put("block", canonicalBlockId(chosen.id)).put("start", offsetY <= heading);
    }

    int locateY(JSONObject mark) {
        if (mark == null || mark.optBoolean("start")) return 0;
        if (mark.optBoolean("end")) return contentHeight();
        int paragraph = mark.optInt("paragraph"), offset = mark.optInt("offset");
        String id = mark.optString("block");
        int result = 0;
        for (Piece piece : pages.get(0)) {
            if (sameBlock(piece.id, id)) return piece.y;
            if (piece.paragraph < paragraph) {
                result = piece.y;
            } else if (piece.paragraph == paragraph && piece.prop != null) {
                return piece.y;
            } else if (piece.paragraph == paragraph && piece.layout != null) {
                int len = piece.layout.getText().length();
                int safe = Math.max(0, Math.min(len, offset));
                int line = piece.layout.getLineForOffset(safe);
                int endLine = piece.layout.getLineForVertical(piece.layout.getLineTop(piece.first) + piece.height - 1);
                if (line >= piece.first && line <= endLine) {
                    return piece.y + piece.layout.getLineTop(line) - piece.layout.getLineTop(piece.first);
                }
                if (piece.offset() <= offset) result = piece.y;
            }
        }
        return result;
    }

    // Compatible with dsh.reader.position.*. Media may arrive after the text.
    int locate(JSONObject mark) {
        if (mark == null || mark.optBoolean("start")) return 0;
        if (mark.optBoolean("end")) return pages.size() - 1;
        int paragraph = mark.optInt("paragraph"), offset = mark.optInt("offset"), result = 0;
        String id = mark.optString("block");
        for (int i = 0; i < pages.size(); i++) {
            for (Piece piece : pages.get(i)) {
                if (sameBlock(piece.id, id)) return i;
                if (piece.paragraph < paragraph || (piece.paragraph == paragraph
                        && (piece.layout != null || piece.prop != null) && piece.offset() <= offset)) result = i;
            }
        }
        return result;
    }
}
