package io.github.flizzywine.dshtavern.bionic;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.text.StaticLayout;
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
        final StaticLayout layout;

        Piece(int paragraph, int y, int height, String id, StaticLayout layout, int first) {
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
    private int y;

    private void next() {
        pages.add(page = new ArrayList<>());
        y = 0;
    }

    ReaderPages(JSONArray blocks, int width, int height, float scale, int size,
                int ink, int accent, boolean waiting) throws JSONException {
        next();
        TextPaint body = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        body.setTextSize(size * scale);
        body.setColor(ink);
        TextPaint player = new TextPaint(body);
        player.setColor(accent);
        int gap = Math.round(size * scale * .72f);
        for (int i = 0; i < blocks.length(); i++) {
            JSONObject block = blocks.getJSONObject(i);
            int paragraph = block.getInt("paragraph");
            if (block.has("id")) {
                int h = Math.min(height, (int) Math.ceil(block.optDouble("height", 0) * scale));
                if (h <= 0) continue;
                if (y + h > height) next();
                page.add(new Piece(paragraph, y, h, block.getString("id"), null, 0));
                y += h + gap;
            } else {
                text(block.getString("text"), paragraph, block.optBoolean("player") ? player : body,
                        width, height, gap);
            }
        }
        if (page.isEmpty()) text(waiting ? "等待回复…" : "本楼暂无内容。", 0, body, width, height, gap);
    }

    private void text(String text, int paragraph, TextPaint paint, int width, int height, int gap) {
        StaticLayout layout = StaticLayout.Builder.obtain(text, 0, text.length(), paint, width)
                .setIncludePad(false).setLineSpacing(0, 1.48f).build();
        for (int line = 0; line < layout.getLineCount();) {
            if (y > 0 && y + layout.getLineBottom(line) - layout.getLineTop(line) > height) next();
            int first = line++, top = layout.getLineTop(first);
            while (line < layout.getLineCount() && y + layout.getLineBottom(line) - top <= height) line++;
            int h = layout.getLineBottom(line - 1) - top;
            page.add(new Piece(paragraph, y, h, null, layout, first));
            y += h + gap;
            if (line < layout.getLineCount()) next();
        }
    }

    JSONObject bookmark(int index) throws JSONException {
        Piece piece = pages.get(index).get(0);
        return new JSONObject().put("paragraph", piece.paragraph).put("offset", piece.offset())
                .put("block", piece.id).put("start", index == 0);
    }

    // Compatible with dsh.reader.position.*. Media may arrive after the text.
    int locate(JSONObject mark) {
        if (mark == null || mark.optBoolean("start")) return 0;
        if (mark.optBoolean("end")) return pages.size() - 1;
        int paragraph = mark.optInt("paragraph"), offset = mark.optInt("offset"), result = 0;
        String id = mark.optString("block");
        for (int i = 0; i < pages.size(); i++) {
            for (Piece piece : pages.get(i)) {
                if (id.equals(piece.id)) return i;
                if (piece.paragraph < paragraph || (piece.paragraph == paragraph
                        && piece.layout != null && piece.offset() <= offset)) result = i;
            }
        }
        return result;
    }
}
