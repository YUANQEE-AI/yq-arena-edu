package cn.yuanqee.arena.hq.billing.payment.service;

import cn.yuanqee.arena.hq.billing.payment.dto.PaymentDtos.RunReconciliationRequest;
import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import net.javacrumbs.shedlock.spring.annotation.SchedulerLock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.LocalDate;

/**
 * Distributed ShedLock-guarded background jobs for payment gateway resilience:
 *  1. Active payment status query & expired trade closure (compensating missed webhooks)
 *  2. Daily T+1 payment channel reconciliation
 */
@Component
public class PaymentScheduledTasks {

    private static final Logger log = LoggerFactory.getLogger(PaymentScheduledTasks.class);

    private final PaymentGatewayService paymentService;

    public PaymentScheduledTasks(PaymentGatewayService paymentService) {
        this.paymentService = paymentService;
    }

    @Scheduled(fixedDelayString = "${yq.hq.payment.sync-poll-fixed-delay-ms:120000}", initialDelay = 45000)
    @SchedulerLock(
            name = "hq_payment_pending_sync_compensation",
            lockAtMostFor = "PT2M",
            lockAtLeastFor = "PT15S"
    )
    public void pollPendingPayments() {
        int changed = DataSourceRoutingContext.executeOnPrimary(paymentService::pollPendingPaymentsForCompensation);
        if (changed > 0) {
            log.info("Payment compensation scheduler synced/closed {} pending payment transaction(s)", changed);
        }
    }

    @Scheduled(cron = "${yq.hq.payment.daily-reconcile-cron:0 30 2 * * *}")
    @SchedulerLock(
            name = "hq_payment_daily_reconciliation",
            lockAtMostFor = "PT15M",
            lockAtLeastFor = "PT30S"
    )
    public void runDailyReconciliation() {
        String yesterday = LocalDate.now().minusDays(1).toString();
        DataSourceRoutingContext.runOnPrimary(() ->
                paymentService.runDailyReconciliation(new RunReconciliationRequest(yesterday, "all"), null)
        );
        log.info("Payment daily reconciliation completed for bill_date={}", yesterday);
    }
}
