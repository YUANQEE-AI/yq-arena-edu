package cn.yuanqee.arena.hq.billing.finance.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_finance_invoices")
@EntityListeners(TenantEntityListener.class)
public class FinanceInvoice implements TenantScopedEntity {

    @Id
    @Column(name = "invoice_id", length = 64)
    private String invoiceId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "order_id", length = 64)
    private String orderId;

    @Column(name = "payment_id", length = 64)
    private String paymentId;

    @Column(name = "partner_id", length = 64)
    private String partnerId;

    @Column(name = "school_code", length = 64)
    private String schoolCode;

    @Column(name = "invoice_type", nullable = false, length = 32)
    private String invoiceType = "vat_normal"; // vat_normal | vat_special

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "buyer_title", nullable = false, columnDefinition = "TEXT")
    private String buyerTitle;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "buyer_tax_no", columnDefinition = "TEXT")
    private String buyerTaxNo;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "buyer_bank_info", columnDefinition = "TEXT")
    private String buyerBankInfo;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "buyer_address_phone", columnDefinition = "TEXT")
    private String buyerAddressPhone;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "buyer_email", columnDefinition = "TEXT")
    private String buyerEmail;

    @Column(name = "amount_fen", nullable = false)
    private long amountFen;

    @Column(name = "tax_rate_bps", nullable = false)
    private int taxRateBps = 600; // 600 bps = 6.00%

    @Column(name = "tax_amount_fen", nullable = false)
    private long taxAmountFen = 0L;

    @Column(name = "net_amount_fen", nullable = false)
    private long netAmountFen = 0L;

    @Column(name = "status", nullable = false, length = 24)
    private String status = "requested"; // requested | issued | red_reversed | rejected

    @Column(name = "invoice_code", length = 64)
    private String invoiceCode;

    @Column(name = "invoice_no", length = 80)
    private String invoiceNo;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "pdf_url", columnDefinition = "TEXT")
    private String pdfUrl;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "issued_by", columnDefinition = "TEXT")
    private String issuedBy;

    @Column(name = "issued_at", length = 40)
    private String issuedAt;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "red_reason", columnDefinition = "TEXT")
    private String redReason;

    @Column(name = "red_at", length = 40)
    private String redAt;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "notes", columnDefinition = "TEXT")
    private String notes;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "created_by", nullable = false, columnDefinition = "TEXT")
    private String createdBy;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private long version = 0L;

    public String getInvoiceId() { return invoiceId; }
    public void setInvoiceId(String invoiceId) { this.invoiceId = invoiceId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getOrderId() { return orderId; }
    public void setOrderId(String orderId) { this.orderId = orderId; }
    public String getPaymentId() { return paymentId; }
    public void setPaymentId(String paymentId) { this.paymentId = paymentId; }
    public String getPartnerId() { return partnerId; }
    public void setPartnerId(String partnerId) { this.partnerId = partnerId; }
    public String getSchoolCode() { return schoolCode; }
    public void setSchoolCode(String schoolCode) { this.schoolCode = schoolCode; }
    public String getInvoiceType() { return invoiceType; }
    public void setInvoiceType(String invoiceType) { this.invoiceType = invoiceType; }
    public String getBuyerTitle() { return buyerTitle; }
    public void setBuyerTitle(String buyerTitle) { this.buyerTitle = buyerTitle; }
    public String getBuyerTaxNo() { return buyerTaxNo; }
    public void setBuyerTaxNo(String buyerTaxNo) { this.buyerTaxNo = buyerTaxNo; }
    public String getBuyerBankInfo() { return buyerBankInfo; }
    public void setBuyerBankInfo(String buyerBankInfo) { this.buyerBankInfo = buyerBankInfo; }
    public String getBuyerAddressPhone() { return buyerAddressPhone; }
    public void setBuyerAddressPhone(String buyerAddressPhone) { this.buyerAddressPhone = buyerAddressPhone; }
    public String getBuyerEmail() { return buyerEmail; }
    public void setBuyerEmail(String buyerEmail) { this.buyerEmail = buyerEmail; }
    public long getAmountFen() { return amountFen; }
    public void setAmountFen(long amountFen) { this.amountFen = amountFen; }
    public int getTaxRateBps() { return taxRateBps; }
    public void setTaxRateBps(int taxRateBps) { this.taxRateBps = taxRateBps; }
    public long getTaxAmountFen() { return taxAmountFen; }
    public void setTaxAmountFen(long taxAmountFen) { this.taxAmountFen = taxAmountFen; }
    public long getNetAmountFen() { return netAmountFen; }
    public void setNetAmountFen(long netAmountFen) { this.netAmountFen = netAmountFen; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getInvoiceCode() { return invoiceCode; }
    public void setInvoiceCode(String invoiceCode) { this.invoiceCode = invoiceCode; }
    public String getInvoiceNo() { return invoiceNo; }
    public void setInvoiceNo(String invoiceNo) { this.invoiceNo = invoiceNo; }
    public String getPdfUrl() { return pdfUrl; }
    public void setPdfUrl(String pdfUrl) { this.pdfUrl = pdfUrl; }
    public String getIssuedBy() { return issuedBy; }
    public void setIssuedBy(String issuedBy) { this.issuedBy = issuedBy; }
    public String getIssuedAt() { return issuedAt; }
    public void setIssuedAt(String issuedAt) { this.issuedAt = issuedAt; }
    public String getRedReason() { return redReason; }
    public void setRedReason(String redReason) { this.redReason = redReason; }
    public String getRedAt() { return redAt; }
    public void setRedAt(String redAt) { this.redAt = redAt; }
    public String getNotes() { return notes; }
    public void setNotes(String notes) { this.notes = notes; }
    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
    public long getVersion() { return version; }
    public void setVersion(long version) { this.version = version; }
}
