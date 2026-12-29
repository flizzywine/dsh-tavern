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
    private int y;

    int header(int index) { return index == 0 ? heading : running; }

    private void next() {
        y = header(pages.size());
        pages.add(page = new ArrayList<>());
    }

    ReaderPages(JSONArray blocks, int width, int height, float scale, int size,
                BookPaper theme, boolean serif, int spacing, boolean waiting) throws JSONException {
        this.width = width;
        this.height = height;
        // Reserve the heading before line breaking, including on a card-only floor.
        heading = Math.min(Math.round(scale * 65), height / 3);
        running = Math.min(Math.round(scale * 41), height / 4);
        gap = Math.round(size * scale * .71f);
        quill = Math.min(width / 3, Math.round(23 * scale));
        dividerGap = Math.round(scale * 39);
        next();
        TextPaint body = new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        body.setTypeface(serif ? theme.song : Typeface.DEFAULT);
        body.setTextSize(size * scale);
        body.setColor(theme.ink);
        body.setLetterSpacing(.028f);
        TextPaint player = new TextPaint(body);
        player.setTextSize(body.getTextSize() * .91f);
        player.setColor(theme.accent);
        float leading = spacing == 0 ? 1.64f : spacing == 1 ? 1.86f : 2.02f;
        for (int i = 0; i < blocks.length(); i++) {
            JSONObject block = blocks.getJSONObject(i);
            int paragraph = block.getInt("paragraph");
            if (block.has("id")) {
                int h = (int) Math.ceil(block.optDouble("height", 0) * scale);
                if (h <= 0) continue;
                if (!page.isEmpty() && y + h > height) next();
                h = Math.min(h, height - y);
                page.add(new Piece(paragraph, y, h, block.getString("id"), null, 0, false, false));
                y += h + gap;
            } else {
                boolean input = block.optBoolean("player");
                text(block.getString("text"), paragraph, input ? player : body, input, input ? 1.8f : leading);
            }
        }
        if (page.isEmpty()) text(waiting ? "等待回复…" : "本楼暂无内容。", 0, body, false, leading);
    }

    private void text(String text, int paragraph, TextPaint paint, boolean input, float leading) {
        float extra = Math.max(0, paint.getTextSize() * leading - (paint.descent() - paint.ascent()));
        StaticLayout.Builder builder = StaticLayout.Builder.obtain(text, 0, text.length(), paint, input ? width - quill : width)
                .setIncludePad(false).setLineSpacing(extra, 1f);
        if (input) builder.setAlignment(Layout.Alignment.ALIGN_CENTER);
        else builder.setIndents(new int[]{Math.min(width / 3, Math.round(paint.getTextSize() * 2)), 0}, null);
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
