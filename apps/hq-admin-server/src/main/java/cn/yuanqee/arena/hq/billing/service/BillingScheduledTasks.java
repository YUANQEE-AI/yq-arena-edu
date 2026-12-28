package cn.yuanqee.arena.hq.billing.service;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import net.javacrumbs.shedlock.spring.annotation.SchedulerLock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Distributed ShedLock-guarded scheduled maintenance jobs for V2.1 channel billing governance.
 */
@Component
public class BillingScheduledTasks {

    private static final Logger log = LoggerFactory.getLogger(BillingScheduledTasks.class);

    private final SchoolRegistrationService registrationService;

    public BillingScheduledTasks(SchoolRegistrationService registrationService) {
        this.registrationService = registrationService;
    }

    @Scheduled(cron = "${yq.hq.billing.release-expired-cron:0 15 1 * * *}")
    @SchedulerLock(
            name = "hq_billing_release_expired_registrations",
            lockAtMostFor = "PT10M",
            lockAtLeastFor = "PT30S"
    )
    public void releaseExpiredDealRegistrations() {
        int released = DataSourceRoutingContext.executeOnPrimary(registrationService::expireOverdueRegistrations);
        if (released > 0) {
            log.info("V2.1 Billing scheduler auto-released {} expired school deal registration(s)", released);
        }
    }
}
