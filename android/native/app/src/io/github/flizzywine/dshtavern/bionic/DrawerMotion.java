package io.github.flizzywine.dshtavern.bionic;

/** Positions are fractions of the sheet width. Velocity is in dp/s. */
final class DrawerMotion {
    static boolean matches(String title, String subtitle, boolean favorite, String query, boolean favorites) {
        if (favorites && !favorite) return false;
        String needle = query.toLowerCase(java.util.Locale.ROOT);
        return needle.isEmpty() || title.toLowerCase(java.util.Locale.ROOT).contains(needle)
                || subtitle.toLowerCase(java.util.Locale.ROOT).contains(needle);
    }

    static float position(float start, float dx, int width) {
        return Math.max(0f, Math.min(1f, start + dx / Math.max(1, width)));
    }

    static boolean settle(float position, float velocity, boolean wasOpen, boolean cancelled) {
        if (cancelled) return wasOpen;
        if (Math.abs(velocity) >= 650) return velocity > 0;
        return wasOpen ? position > 0.65f : position >= 0.35f;
    }
}
