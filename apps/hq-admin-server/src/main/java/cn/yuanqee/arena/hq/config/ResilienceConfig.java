package cn.yuanqee.arena.hq.config;

import io.github.resilience4j.bulkhead.Bulkhead;
import io.github.resilience4j.bulkhead.BulkheadConfig;
import io.github.resilience4j.bulkhead.BulkheadRegistry;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerConfig;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.github.resilience4j.micrometer.tagged.TaggedBulkheadMetrics;
import io.github.resilience4j.micrometer.tagged.TaggedCircuitBreakerMetrics;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Lightweight Resilience4j CircuitBreaker and semaphore Bulkhead registries bound to Micrometer/Prometheus.
 * Isolates Redis failures and slow external alert webhooks/SMTP from starving Java 21 virtual threads or HikariCP.
 */
@Configuration
public class ResilienceConfig {

    @Bean
    public CircuitBreakerRegistry circuitBreakerRegistry(MeterRegistry meterRegistry) {
        CircuitBreakerConfig redisCfg = CircuitBreakerConfig.custom()
                .failureRateThreshold(50f)
                .slidingWindowSize(20)
                .minimumNumberOfCalls(5)
                .waitDurationInOpenState(Duration.ofSeconds(15))
                .permittedNumberOfCallsInHalfOpenState(3)
                .build();

        CircuitBreakerConfig externalChannelCfg = CircuitBreakerConfig.custom()
                .failureRateThreshold(50f)
                .slidingWindowSize(10)
                .minimumNumberOfCalls(4)
                .waitDurationInOpenState(Duration.ofSeconds(30))
                .permittedNumberOfCallsInHalfOpenState(2)
                .build();

        CircuitBreakerConfig s3VaultCfg = CircuitBreakerConfig.custom()
                .failureRateThreshold(50f)
                .slidingWindowSize(10)
                .minimumNumberOfCalls(4)
                .waitDurationInOpenState(Duration.ofSeconds(20))
                .permittedNumberOfCallsInHalfOpenState(2)
                .build();

        CircuitBreakerRegistry registry = CircuitBreakerRegistry.ofDefaults();
        registry.circuitBreaker("redis", redisCfg);
        registry.circuitBreaker("alertWebhook", externalChannelCfg);
        registry.circuitBreaker("alertMail", externalChannelCfg);
        registry.circuitBreaker("s3Vault", s3VaultCfg);
        registry.circuitBreaker("paymentGateway", externalChannelCfg);
        TaggedCircuitBreakerMetrics.ofCircuitBreakerRegistry(registry).bindTo(meterRegistry);
        return registry;
    }

    @Bean
    public BulkheadRegistry bulkheadRegistry(MeterRegistry meterRegistry) {
        BulkheadConfig webhookBh = BulkheadConfig.custom()
                .maxConcurrentCalls(8)
                .maxWaitDuration(Duration.ofMillis(200))
                .build();

        BulkheadConfig mailBh = BulkheadConfig.custom()
                .maxConcurrentCalls(4)
                .maxWaitDuration(Duration.ofMillis(200))
                .build();

        BulkheadConfig s3VaultBh = BulkheadConfig.custom()
                .maxConcurrentCalls(12)
                .maxWaitDuration(Duration.ofMillis(300))
                .build();

        BulkheadConfig paymentBh = BulkheadConfig.custom()
                .maxConcurrentCalls(16)
                .maxWaitDuration(Duration.ofMillis(300))
                .build();

        BulkheadRegistry registry = BulkheadRegistry.ofDefaults();
        registry.bulkhead("alertWebhook", webhookBh);
        registry.bulkhead("alertMail", mailBh);
        registry.bulkhead("s3Vault", s3VaultBh);
        registry.bulkhead("paymentGateway", paymentBh);
        TaggedBulkheadMetrics.ofBulkheadRegistry(registry).bindTo(meterRegistry);
        return registry;
    }

    public Map<String, Object> getTelemetry(CircuitBreakerRegistry cbRegistry, BulkheadRegistry bhRegistry) {
        Map<String, Object> cbs = new LinkedHashMap<>();
        for (CircuitBreaker cb : cbRegistry.getAllCircuitBreakers()) {
            CircuitBreaker.Metrics m = cb.getMetrics();
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("state", cb.getState().name());
            item.put("failure_rate", m.getFailureRate() < 0 ? 0.0 : Math.round(m.getFailureRate() * 10.0) / 10.0);
            item.put("buffered_calls", m.getNumberOfBufferedCalls());
            item.put("failed_calls", m.getNumberOfFailedCalls());
            item.put("not_permitted_calls", m.getNumberOfNotPermittedCalls());
            cbs.put(cb.getName(), item);
        }

        Map<String, Object> bhs = new LinkedHashMap<>();
        for (Bulkhead bh : bhRegistry.getAllBulkheads()) {
            Bulkhead.Metrics m = bh.getMetrics();
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("available_concurrent_calls", m.getAvailableConcurrentCalls());
            item.put("max_allowed_concurrent_calls", m.getMaxAllowedConcurrentCalls());
            bhs.put(bh.getName(), item);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("circuit_breakers", cbs);
        out.put("bulkheads", bhs);
        return out;
    }
}
