package cn.yuanqee.arena.hq.billing.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.*;
import cn.yuanqee.arena.hq.billing.service.BillingOrderService;
import cn.yuanqee.arena.hq.billing.service.ChannelPartnerService;
import cn.yuanqee.arena.hq.billing.service.SchoolRegistrationService;
import cn.yuanqee.arena.hq.security.AuthRequestContext;
import cn.yuanqee.arena.hq.util.StringSupport;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/billing")
@Tag(name = "V2.1 年度计费与渠道结算", description = "小学版 V2.1 年度教学服务定价（29,800/校/年）、普通伙伴（7.5折）与城市独家代理（4折+35,760预付）、单校报备保护（30/90天）与结算考核闭环")
public class BillingController {

    private final ChannelPartnerService partnerService;
    private final SchoolRegistrationService registrationService;
    private final BillingOrderService orderService;

    public BillingController(
            ChannelPartnerService partnerService,
            SchoolRegistrationService registrationService,
            BillingOrderService orderService
    ) {
        this.partnerService = partnerService;
        this.registrationService = registrationService;
        this.orderService = orderService;
    }

    // ===== Policy & Executive Summary =====

    @GetMapping("/policy")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询 V2.1 年度服务定价、渠道折率、预付款及考核政策配置")
    public Map<String, Object> getPolicy() {
        return orderService.getPolicy();
    }

    @GetMapping("/summary")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询 V2.1 渠道计费总览、预付款池余额、30天待续费提醒与城市代理考核进度")
    public Map<String, Object> getSummary() {
        return orderService.getBillingSummary();
    }

    // ===== Channel Partners & City Exclusive Agents =====

    @GetMapping("/partners")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询渠道伙伴与城市独家代理列表")
    public Map<String, Object> listPartners(
            @RequestParam(required = false) String partnerType,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String city,
            @RequestParam(required = false) String q
    ) {
        return partnerService.listPartners(partnerType, status, city, q);
    }

    @PostMapping("/partners")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "billing_create_partner", ttlSeconds = 10, message = "渠道伙伴创建请求已提交，请勿重复操作")
    @AuditAction(action = "create_channel_partner")
    @Operation(summary = "新建普通合作伙伴（7.5折）或城市独家代理（4折 + 首批35,760预付款 + 自动留存既有权益快照）")
    public Map<String, Object> createPartner(
            HttpServletRequest req,
            @Valid @RequestBody CreatePartnerRequest body
    ) {
        return partnerService.createPartner(body, AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/partners/{partnerId}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询渠道伙伴详情、预付款不可变流水账本及考核快照")
    public Map<String, Object> getPartnerDetail(@PathVariable String partnerId) {
        return partnerService.getPartnerDetail(partnerId);
    }

    @PutMapping("/partners/{partnerId}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @AuditAction(action = "update_channel_partner")
    @Operation(summary = "更新渠道伙伴档案、考核指标或状态")
    public Map<String, Object> updatePartner(
            HttpServletRequest req,
            @PathVariable String partnerId,
            @Valid @RequestBody UpdatePartnerRequest body
    ) {
        return partnerService.updatePartner(partnerId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/partners/{partnerId}/prepayment/topup")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "billing_topup_prepay", ttlSeconds = 10, message = "预付款充值请求已提交，请勿重复入账")
    @AuditAction(action = "topup_partner_prepayment")
    @Operation(summary = "追加合作伙伴预付款并写入不可变预付款账本")
    public Map<String, Object> topUpPrepayment(
            HttpServletRequest req,
            @PathVariable String partnerId,
            @Valid @RequestBody TopUpPrepaymentRequest body
    ) {
        return partnerService.topUpPrepayment(partnerId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/partners/{partnerId}/downgrade")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "billing_downgrade_agent", ttlSeconds = 10, message = "降级请求已提交，请勿重复操作")
    @AuditAction(action = "downgrade_city_agent")
    @Operation(summary = "将未达标城市独家代理降级为普通合作伙伴（释放城市独家，保留剩余预付款可继续抵扣）")
    public Map<String, Object> downgradeCityAgent(
            HttpServletRequest req,
            @PathVariable String partnerId,
            @Valid @RequestBody DowngradePartnerRequest body
    ) {
        return partnerService.downgradeCityAgent(partnerId, body, AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/partners/{partnerId}/assessment")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询城市独家代理 90天/180天/年度任务考核与毛利汇总报表")
    public Map<String, Object> getPartnerAssessment(
            @PathVariable String partnerId,
            @RequestParam(required = false) String assessmentYear
    ) {
        return partnerService.getPartnerAssessment(partnerId, assessmentYear);
    }

    // ===== Single-School Deal Registrations & 30d/90d Protection =====

    @GetMapping("/registrations")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询单校报备与保护期台账")
    public Map<String, Object> listRegistrations(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String city,
            @RequestParam(required = false) String partnerId,
            @RequestParam(required = false) String q
    ) {
        return registrationService.listRegistrations(status, city, partnerId, q);
    }

    @PostMapping("/registrations")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "billing_submit_reg", ttlSeconds = 8, message = "单校报备请求已提交，请勿重复提交")
    @AuditAction(action = "submit_school_registration")
    @Operation(summary = "提交单校项目报备（按城市+标准化校名自动防撞单，分配唯一 school_code）")
    public Map<String, Object> submitRegistration(
            HttpServletRequest req,
            @Valid @RequestBody CreateRegistrationRequest body
    ) {
        return registrationService.submitRegistration(body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/registrations/{registrationId}/approve")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @AuditAction(action = "approve_school_registration")
    @Operation(summary = "审核通过单校报备并开启保护期（默认 30 天，最长累计上限 90 天）")
    public Map<String, Object> approveRegistration(
            HttpServletRequest req,
            @PathVariable String registrationId,
            @Valid @RequestBody(required = false) ReviewRegistrationRequest body
    ) {
        return registrationService.approveRegistration(registrationId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/registrations/{registrationId}/reject")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @AuditAction(action = "reject_school_registration")
    @Operation(summary = "驳回待审单校报备并释放学校占用")
    public Map<String, Object> rejectRegistration(
            HttpServletRequest req,
            @PathVariable String registrationId,
            @Valid @RequestBody(required = false) ReleaseRegistrationRequest body
    ) {
        return registrationService.rejectRegistration(registrationId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/registrations/{registrationId}/extend")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @AuditAction(action = "extend_school_registration")
    @Operation(summary = "在保护期届满前凭推进凭证申请延期（严格受 90 天累计上限约束）")
    public Map<String, Object> extendRegistration(
            HttpServletRequest req,
            @PathVariable String registrationId,
            @Valid @RequestBody ExtendRegistrationRequest body
    ) {
        return registrationService.extendRegistration(registrationId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/registrations/{registrationId}/release")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @AuditAction(action = "release_school_registration")
    @Operation(summary = "手动释放单校报备保护期")
    public Map<String, Object> releaseRegistration(
            HttpServletRequest req,
            @PathVariable String registrationId,
            @Valid @RequestBody(required = false) ReleaseRegistrationRequest body
    ) {
        return registrationService.releaseRegistration(registrationId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/registrations/{registrationId}/demo-license")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "billing_reg_demo", ttlSeconds = 8, message = "演示授权签发已提交，请勿重复操作")
    @AuditAction(action = "issue_registration_demo")
    @Operation(summary = "为处于保护期内的报备学校申请 DEMO-KIT 演示评估授权（不计入年度考核）")
    public Map<String, Object> issueDemoForRegistration(
            HttpServletRequest req,
            @PathVariable String registrationId,
            @Valid @RequestBody(required = false) IssueDemoForRegistrationRequest body
    ) {
        return registrationService.issueDemoLicenseForRegistration(registrationId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/registrations/expire-overdue")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @AuditAction(action = "expire_overdue_registrations")
    @Operation(summary = "立即扫描并自动释放所有已超过保护期截止日的报备记录")
    public Map<String, Object> expireOverdueRegistrations() {
        int released = registrationService.expireOverdueRegistrations();
        return Map.of("ok", true, "released_count", released);
    }

    // ===== Single-School Billing Orders, Prepayment Deduction & Activation =====

    @PostMapping("/orders/quote")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "V2.1 结算试算器（按成交模式自动计算元企结算价、预付款抵扣、另付金额及各级毛利）")
    public Map<String, Object> quoteOrder(@Valid @RequestBody QuoteOrderRequest body) {
        return orderService.quoteOrder(body);
    }

    @GetMapping("/orders")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询单校年度计费与结算订单台账")
    public Map<String, Object> listOrders(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String city,
            @RequestParam(required = false) String partnerId,
            @RequestParam(required = false) String schoolCode,
            @RequestParam(required = false) String assessmentYear
    ) {
        return orderService.listOrders(status, city, partnerId, schoolCode, assessmentYear);
    }

    @PostMapping("/orders")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "billing_create_order", ttlSeconds = 8, message = "计费订单创建请求已提交，请勿重复下单")
    @AuditAction(action = "create_billing_order")
    @Operation(summary = "创建 V2.1 单校年度服务结算订单（强制校验保护期防跳单与续费归属延续）")
    public Map<String, Object> createOrder(
            HttpServletRequest req,
            @Valid @RequestBody CreateOrderRequest body
    ) {
        return orderService.createOrder(body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/orders/{orderId}/confirm-payment")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "billing_confirm_payment", ttlSeconds = 10, message = "收款核销请求已提交，请勿重复抵扣预付款")
    @AuditAction(action = "confirm_billing_payment")
    @Operation(summary = "确认订单到账结算并原子抵扣渠道预付款（写入不可变预付款账本）")
    public Map<String, Object> confirmPayment(
            HttpServletRequest req,
            @PathVariable String orderId,
            @Valid @RequestBody ConfirmOrderPaymentRequest body
    ) {
        return orderService.confirmPayment(orderId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/orders/{orderId}/review")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @AuditAction(action = "review_billing_order")
    @Operation(summary = "完成订单商务复核（business）或财务复核（finance）双签记录")
    public Map<String, Object> reviewOrder(
            HttpServletRequest req,
            @PathVariable String orderId,
            @Valid @RequestBody ReviewOrderRequest body
    ) {
        return orderService.reviewOrder(orderId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/orders/{orderId}/activate")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "billing_activate_order", ttlSeconds = 10, message = "订单开通请求已提交，请勿重复签发授权")
    @AuditAction(action = "activate_billing_order")
    @Operation(summary = "正式开通已结算订单：自动建校/绑校、签发 1 年期 EDU-S1 45 席授权并按同校每年仅计 1 次核定考核")
    public Map<String, Object> activateOrder(
            HttpServletRequest req,
            @PathVariable String orderId,
            @Valid @RequestBody(required = false) ActivateOrderRequest body
    ) {
        return orderService.activateOrder(orderId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/orders/{orderId}/accept")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @AuditAction(action = "accept_billing_order")
    @Operation(summary = "登记学校首课上线交付验收记录")
    public Map<String, Object> recordAcceptance(
            HttpServletRequest req,
            @PathVariable String orderId,
            @Valid @RequestBody RecordAcceptanceRequest body
    ) {
        return orderService.recordAcceptance(orderId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/orders/{orderId}/void-refund")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "billing_void_refund", ttlSeconds = 10, message = "退款作废请求已提交，请勿重复回冲")
    @AuditAction(action = "void_refund_billing_order")
    @Operation(summary = "订单退款或作废（自动回冲已抵扣预付款、释放考核计数并可选吊销授权）")
    public Map<String, Object> voidOrRefundOrder(
            HttpServletRequest req,
            @PathVariable String orderId,
            @Valid @RequestBody VoidRefundOrderRequest body
    ) {
        return orderService.voidOrRefundOrder(orderId, body, AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/orders/{orderId}/settlement-sheet")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "获取 V2.1 附表《单校报备与结算记录表》结构化详情")
    public Map<String, Object> getSettlementSheet(@PathVariable String orderId) {
        return orderService.getSettlementSheet(orderId);
    }

    @GetMapping("/orders/export")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "导出 V2.1 单校报备与结算记录台账（UTF-8 CSV，含公式注入中和）")
    public ResponseEntity<byte[]> exportOrdersCsv(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String city,
            @RequestParam(required = false) String assessmentYear
    ) {
        byte[] csv = orderService.exportOrdersCsv(status, city, assessmentYear);
        String filename = "yq-arena-v21-billing-settlement-" + LocalDate.now() + ".csv";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, StringSupport.attachmentDisposition(filename))
                .contentType(MediaType.parseMediaType("text/csv;charset=UTF-8"))
                .body(csv);
    }
}
