package cn.yuanqee.arena.hq.config;

import java.util.function.Supplier;

/**
 * Thread-local routing override for forcing strongly consistent PRIMARY reads
 * inside a read-only transaction when read-replica lag cannot be tolerated.
 */
public final class DataSourceRoutingContext {

    public enum Role {
        PRIMARY,
        REPLICA
    }

    private static final ThreadLocal<Boolean> FORCE_PRIMARY = new ThreadLocal<>();

    private DataSourceRoutingContext() {}

    public static boolean isForcePrimary() {
        return Boolean.TRUE.equals(FORCE_PRIMARY.get());
    }

    public static <T> T executeOnPrimary(Supplier<T> action) {
        Boolean previous = FORCE_PRIMARY.get();
        FORCE_PRIMARY.set(Boolean.TRUE);
        try {
            return action.get();
        } finally {
            if (previous == null) {
                FORCE_PRIMARY.remove();
            } else {
                FORCE_PRIMARY.set(previous);
            }
        }
    }

    public static void runOnPrimary(Runnable action) {
        Boolean previous = FORCE_PRIMARY.get();
        FORCE_PRIMARY.set(Boolean.TRUE);
        try {
            action.run();
        } finally {
            if (previous == null) {
                FORCE_PRIMARY.remove();
            } else {
                FORCE_PRIMARY.set(previous);
            }
        }
    }
}
