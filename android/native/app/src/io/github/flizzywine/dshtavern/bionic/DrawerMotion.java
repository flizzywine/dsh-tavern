package io.github.flizzywine.dshtavern.bionic;

/** Positions are fractions of the sheet width. Velocity is in dp/s. */
final class DrawerMotion {
    static boolean matches(String title, String subtitle, boolean favorite, String query, boolean favorites) {
        if (favorites && !favorite) return false;
        String needle = query.toLowerCase(java.util.Locale.ROOT);
        return needle.isEmpty() || title.toLowerCase(java.util.Locale.ROOT).contains(needle)
                || subtitle.toLowerCase(java.util.Locale.ROOT).contains(needle);
    }

    // A selected conversation is allowed to appear only after the target's
    // matching drawable frame, not after a timer or a drawer gesture.
    static boolean canCloseSession(int pending, boolean targetFrameReady) {
        return pending == 0 || targetFrameReady;
    }

    static float position(float start, float dx, int width) {
        return Math.max(0f, Math.min(1f, start + dx / Math.max(1, width)));
    }

    // Keep short releases controllable and preserve the exact finger position during drags.
    static int durationMs(boolean opening, float distance) {
        float remaining = Math.min(1f, Math.abs(distance));
        return Math.max(90, Math.round((opening ? 285 : 245) * (float) Math.sqrt(remaining)));
    }

    // Critically damped spring position for momentum-preserving drawer/sheet settling.
    static float springPosition(float start, float target, float velocityFractionPerSec, float elapsedSec) {
        if (elapsedSec <= 0f) return Math.max(0f, Math.min(1f, start));
        float x0 = start - target;
        float v0 = Math.max(-12f, Math.min(12f, velocityFractionPerSec));
        float omega = 14f;
        float decay = (float) Math.exp(-omega * elapsedSec);
        float value = target + (x0 + (v0 + omega * x0) * elapsedSec) * decay;
        return Math.max(0f, Math.min(1f, value));
    }

    // Shorten settle duration slightly when finger velocity already points toward target.
    static int springDurationMs(boolean opening, float distance, float velocityFractionPerSec) {
        int base = durationMs(opening, distance);
        float toward = distance >= 0f ? velocityFractionPerSec : -velocityFractionPerSec;
        float speedBoost = Math.max(0f, Math.min(6f, toward)) * 18f;
        return Math.max(110, Math.min(340, Math.round(base * 1.15f - speedBoost)));
    }

    static float contentOffset(float progress, int width, int limit) {
        return progress * Math.min(width * .1f, limit);
    }

    static boolean settle(float position, float velocity, boolean wasOpen, boolean cancelled) {
        if (cancelled) return wasOpen;
        if (Math.abs(velocity) >= 650) return velocity > 0;
        return wasOpen ? position > 0.65f : position >= 0.35f;
    }
}
