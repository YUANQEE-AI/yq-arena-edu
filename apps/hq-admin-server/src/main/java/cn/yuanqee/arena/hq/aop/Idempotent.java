package cn.yuanqee.arena.hq.aop;

import java.lang.annotation.*;

/**
 * Prevents duplicate form submissions / double-clicks on state-changing endpoints using Redis SETNX.
 * Supports explicit client `Idempotency-Key` header or automatic payload fingerprint.
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface Idempotent {
    String prefix() default "op";
    long ttlSeconds() default 8;
    String message() default "请求正在处理或已提交，请勿重复操作";
}
