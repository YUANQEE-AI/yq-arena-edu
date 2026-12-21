package cn.yuanqee.arena.hq.aop;

import java.lang.annotation.*;

/**
 * Declarative AOP structured operation audit annotation.
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface AuditAction {
    String action();
    String summary() default "";
    boolean persistToDb() default false;
}
