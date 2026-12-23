package cn.yuanqee.arena.hq.analytics;

import cn.yuanqee.arena.hq.analytics.AnalyticsDtos.AnalyticsFilterRequest;
import cn.yuanqee.arena.hq.util.StringSupport;
import com.alibaba.excel.EasyExcel;
import com.alibaba.excel.ExcelWriter;
import com.alibaba.excel.write.metadata.WriteSheet;
import org.springframework.stereotype.Service;

import java.io.BufferedWriter;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Streaming multi-sheet Excel (.xlsx via Alibaba EasyExcel) and UTF-8 BOM CSV export service
 * backed by AnalyticsReportService.
 * Intentionally NOT @Transactional so slow HTTP client downloads never pin HikariCP JDBC connections;
 * DB data is loaded in a single short read-only transaction before streaming begins, and all text cells
 * are neutralized against spreadsheet formula injection.
 */
@Service
public class AnalyticsExportService {

    private final AnalyticsReportService analyticsReportService;

    public AnalyticsExportService(AnalyticsReportService analyticsReportService) {
        this.analyticsReportService = analyticsReportService;
    }

    public void writeAnalyticsCsv(AnalyticsFilterRequest req, OutputStream out) throws IOException {
        List<Map<String, Object>> rows = analyticsReportService.loadEnrichedRowsForFilter(req);
        BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(out, StandardCharsets.UTF_8), 8192);
        writer.write("\uFEFF单位编号,学校名称,单位类型,所属地区,服务状态,联网状态,设备认证模式,授权SKU,授权模式,授权席位,在线席位,席位利用率(%),已启用教师,教师配额,点数余额,累计充值点数,累计消耗点数,到期日期,云控指令总数,指令回执率(%)\r\n");
        for (Map<String, Object> r : rows) {
            writer.write(StringSupport.csvCell(r.get("org_code")));
            writer.write(',');
            writer.write(StringSupport.csvCell(r.get("school_name")));
            writer.write(',');
            writer.write(StringSupport.csvCell(r.get("org_type_label")));
            writer.write(',');
            writer.write(StringSupport.csvCell(r.get("region")));
            writer.write(',');
            writer.write(StringSupport.csvCell(r.get("status")));
            writer.write(',');
            writer.write(StringSupport.csvCell(r.get("network_status")));
            writer.write(',');
            writer.write(StringSupport.csvCell(r.get("device_auth_mode")));
            writer.write(',');
            writer.write(StringSupport.csvCell(r.get("sku")));
            writer.write(',');
            writer.write(StringSupport.csvCell(r.get("license_type_label")));
            writer.write(',');
            writer.write(strVal(r.get("student_seats")));
            writer.write(',');
            writer.write(strVal(r.get("online_seats")));
            writer.write(',');
            writer.write(strVal(r.get("seat_utilization_pct")));
            writer.write(',');
            writer.write(strVal(r.get("active_teachers")));
            writer.write(',');
            writer.write(strVal(r.get("teacher_accounts")));
            writer.write(',');
            writer.write(strVal(r.get("point_balance")));
            writer.write(',');
            writer.write(strVal(r.get("total_recharged_points")));
            writer.write(',');
            writer.write(strVal(r.get("total_consumed_points")));
            writer.write(',');
            writer.write(StringSupport.csvCell(r.get("expire_at")));
            writer.write(',');
            writer.write(strVal(r.get("command_total")));
            writer.write(',');
            writer.write(strVal(r.get("command_ack_rate_pct")));
            writer.write("\r\n");
        }
        writer.flush();
    }

    public byte[] exportAnalyticsCsv(AnalyticsFilterRequest req) {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try {
            writeAnalyticsCsv(req, baos);
        } catch (IOException e) {
            throw new IllegalStateException("Failed to export analytics CSV", e);
        }
        return baos.toByteArray();
    }

    /**
     * Streams a genuine multi-sheet Excel (.xlsx) workbook directly to the HTTP OutputStream
     * using Alibaba EasyExcel (autoCloseStream=false so the servlet container manages stream closure).
     * Loads report + detail rows in a single read-only query/transaction before releasing the DB connection.
     */
    @SuppressWarnings("unchecked")
    public void writeAnalyticsExcel(AnalyticsFilterRequest req, OutputStream out) {
        AnalyticsReportService.AnalyticsExportBundle bundle = analyticsReportService.buildExportBundle(req);
        Map<String, Object> report = bundle.summaryReport();
        List<Map<String, Object>> allRows = bundle.allRows();

        try (ExcelWriter writer = EasyExcel.write(out).autoCloseStream(false).build()) {
            // Sheet 1: Executive KPIs & SKU / Region Breakdown
            Map<String, Object> kpis = (Map<String, Object>) report.get("kpis");
            List<List<String>> s1Head = List.of(List.of("统计板块"), List.of("维度 / 指标名称"), List.of("数值"), List.of("补充说明"));
            List<List<Object>> s1Data = new ArrayList<>();
            s1Data.add(List.of("核心指标", "纳管单位总数", kpis.get("total_orgs"), "活跃单位 " + kpis.get("active_orgs") + " 所 / 在线 " + kpis.get("online_orgs") + " 所"));
            s1Data.add(List.of("核心指标", "严格 HMAC 验签单位", kpis.get("strict_hmac_orgs"), "已锁机单位 " + kpis.get("locked_orgs") + " 所"));
            s1Data.add(List.of("核心指标", "授权学生总席位", kpis.get("total_authorized_seats"), "实时在线 " + kpis.get("total_online_seats") + " 席（利用率 " + kpis.get("seat_utilization_pct") + "%）"));
            s1Data.add(List.of("核心指标", "教师授权配额", kpis.get("total_teacher_quota"), "已启用 " + kpis.get("active_teachers") + " 人（使用率 " + kpis.get("teacher_utilization_pct") + "%）"));
            s1Data.add(List.of("核心指标", "计次点数总结余", kpis.get("total_point_balance"), "累计充值 " + kpis.get("total_recharged_points") + " / 消耗 " + kpis.get("total_consumed_points")));
            s1Data.add(List.of("核心指标", "90天内到期预警", kpis.get("expiring_in_90d"), "其中 30 天内紧急 " + kpis.get("expiring_in_30d") + " 所，已过期/吊销 " + kpis.get("expired_or_revoked") + " 所"));

            for (Map<String, Object> sku : (List<Map<String, Object>>) report.get("by_sku")) {
                s1Data.add(List.of("SKU分布",
                        StringSupport.excelSafeText(sku.get("sku") + " · " + sku.get("label")),
                        sku.get("license_count") + " 所",
                        "席位 " + sku.get("student_seats") + " / 教师配额 " + sku.get("teacher_accounts")));
            }
            for (Map<String, Object> reg : (List<Map<String, Object>>) report.get("by_region")) {
                s1Data.add(List.of("区域分布",
                        StringSupport.excelSafeText(reg.get("region_group")),
                        reg.get("org_count") + " 所",
                        "在线 " + reg.get("online_count") + " 所 / 席位 " + reg.get("authorized_seats")));
            }
            WriteSheet sheet1 = EasyExcel.writerSheet(0, "运营总览与维度汇总").head(s1Head).build();
            writer.write(s1Data, sheet1);

            // Sheet 2: Detailed School Operations & License Table (chunked writes, formula-safe)
            List<List<String>> s2Head = List.of(
                    List.of("单位编号"), List.of("学校/单位名称"), List.of("单位类型"), List.of("所属地区"),
                    List.of("服务状态"), List.of("联网状态"), List.of("设备认证"), List.of("授权SKU"),
                    List.of("授权席位"), List.of("在线席位"), List.of("利用率(%)"), List.of("启用教师/配额"),
                    List.of("点数余额"), List.of("累计消耗"), List.of("到期日期"), List.of("指令回执率(%)")
            );
            WriteSheet sheet2 = EasyExcel.writerSheet(1, "合作单位授权与点数明细").head(s2Head).build();
            final int chunkSize = 200;
            for (int i = 0; i < allRows.size(); i += chunkSize) {
                int end = Math.min(i + chunkSize, allRows.size());
                List<List<Object>> s2Chunk = new ArrayList<>(end - i);
                for (int j = i; j < end; j++) {
                    Map<String, Object> r = allRows.get(j);
                    s2Chunk.add(List.of(
                            StringSupport.excelSafeText(r.get("org_code")),
                            StringSupport.excelSafeText(r.get("school_name")),
                            StringSupport.excelSafeText(r.get("org_type_label")),
                            StringSupport.excelSafeText(r.get("region")),
                            StringSupport.excelSafeText(r.get("status")),
                            StringSupport.excelSafeText(r.get("network_status")),
                            StringSupport.excelSafeText(r.get("device_auth_mode")),
                            StringSupport.excelSafeText(r.get("sku")),
                            r.get("student_seats"), r.get("online_seats"), r.get("seat_utilization_pct"),
                            StringSupport.excelSafeText(r.get("active_teachers") + "/" + r.get("teacher_accounts")),
                            r.get("point_balance"), r.get("total_consumed_points"),
                            StringSupport.excelSafeText(r.get("expire_at")),
                            r.get("command_ack_rate_pct")
                    ));
                }
                writer.write(s2Chunk, sheet2);
            }
            if (allRows.isEmpty()) {
                writer.write(List.of(), sheet2);
            }

            // Sheet 3: Renewal Watchlist & Point Flow Trend
            Map<String, Object> renewal = (Map<String, Object>) report.get("renewal_pipeline");
            Map<String, Object> trends = (Map<String, Object>) report.get("trends");
            List<List<String>> s3Head = List.of(List.of("分类"), List.of("对象 / 时间段"), List.of("核心指标1"), List.of("核心指标2"), List.of("状态说明"));
            List<List<Object>> s3Data = new ArrayList<>();
            for (Map<String, Object> w : (List<Map<String, Object>>) renewal.get("watchlist")) {
                s3Data.add(List.of("续期预警",
                        StringSupport.excelSafeText(w.get("school_name")),
                        StringSupport.excelSafeText("SKU: " + w.get("sku")),
                        StringSupport.excelSafeText("到期日: " + strVal(w.get("expire_at"))),
                        StringSupport.excelSafeText("剩余 " + w.get("days_until_expiry") + " 天（" + w.get("bucket") + "）")));
            }
            for (Map<String, Object> pt : (List<Map<String, Object>>) trends.get("points")) {
                s3Data.add(List.of("点数趋势",
                        StringSupport.excelSafeText(pt.get("bucket")),
                        "充值 +" + pt.get("recharged"),
                        "消耗 -" + pt.get("consumed"),
                        "净变动 " + pt.get("net_delta")));
            }
            for (Map<String, Object> lt : (List<Map<String, Object>>) trends.get("licenses")) {
                s3Data.add(List.of("签发趋势",
                        StringSupport.excelSafeText(lt.get("bucket")),
                        "签发 " + lt.get("issued_count") + " 份",
                        "新增席位 " + lt.get("seats_granted"),
                        "有效统计窗口"));
            }
            WriteSheet sheet3 = EasyExcel.writerSheet(2, "续期预警与趋势统计").head(s3Head).build();
            writer.write(s3Data, sheet3);
        }
    }

    public byte[] exportAnalyticsExcel(AnalyticsFilterRequest req) {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        writeAnalyticsExcel(req, baos);
        return baos.toByteArray();
    }

    private static String strVal(Object o) {
        return o == null ? "" : String.valueOf(o);
    }
}
