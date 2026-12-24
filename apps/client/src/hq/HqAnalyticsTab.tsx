import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Building2,
  Calendar,
  Coins,
  Download,
  FileSpreadsheet,
  Filter,
  MapPin,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import { downloadHqFile, hqRequest } from './hq-api';
import type { HqAnalyticsOrgQueryResp, HqAnalyticsSummaryResp } from './hq-types';

interface HqAnalyticsTabProps {
  active: boolean;
  onNotify: (text: string, tone?: 'ok' | 'warn' | 'info') => void;
  onAuthErr?: (err: unknown) => boolean;
}

const DEFAULT_FILTERS = {
  dateFrom: '',
  dateTo: '',
  granularity: 'day' as 'day' | 'month',
  orgType: 'all',
  sku: 'all',
  status: 'all',
  networkStatus: 'all',
  deviceAuthMode: 'all',
  regionKeyword: '',
  keyword: '',
  sortBy: 'student_seats',
  sortDir: 'desc' as 'asc' | 'desc',
};

export const HqAnalyticsTab: React.FC<HqAnalyticsTabProps> = ({ active, onNotify, onAuthErr }) => {
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<HqAnalyticsSummaryResp | null>(null);
  const [orgTable, setOrgTable] = useState<HqAnalyticsOrgQueryResp | null>(null);

  const buildPayload = useCallback(
    (f: typeof DEFAULT_FILTERS) => ({
      date_from: f.dateFrom || null,
      date_to: f.dateTo || null,
      granularity: f.granularity,
      org_types: f.orgType !== 'all' ? [f.orgType] : [],
      skus: f.sku !== 'all' ? [f.sku] : [],
      statuses: f.status !== 'all' ? [f.status] : [],
      network_status: f.networkStatus !== 'all' ? f.networkStatus : null,
      device_auth_mode: f.deviceAuthMode !== 'all' ? f.deviceAuthMode : null,
      region_keyword: f.regionKeyword.trim() || null,
      keyword: f.keyword.trim() || null,
    }),
    [],
  );

  const fetchAll = useCallback(
    async (f: typeof DEFAULT_FILTERS, targetPage: number) => {
      setLoading(true);
      try {
        const base = buildPayload(f);
        const [sumRes, tableRes] = await Promise.all([
          hqRequest<HqAnalyticsSummaryResp>('/analytics/summary', { method: 'POST', body: base }),
          hqRequest<HqAnalyticsOrgQueryResp>('/analytics/orgs/query', {
            method: 'POST',
            body: {
              ...base,
              sort_by: f.sortBy,
              sort_dir: f.sortDir,
              page: targetPage,
              size: 12,
            },
          }),
        ]);
        setSummary(sumRes);
        setOrgTable(tableRes);
      } catch (err) {
        if (!onAuthErr?.(err)) {
          onNotify(err instanceof Error ? err.message : '加载运营统计报表失败', 'warn');
        }
      } finally {
        setLoading(false);
      }
    },
    [buildPayload, onNotify, onAuthErr],
  );

  useEffect(() => {
    if (active) {
      void fetchAll(filters, page);
    }
  }, [active, fetchAll, filters, page]);

  const exportQueryString = useMemo(() => {
    const p = new URLSearchParams();
    if (filters.dateFrom) p.set('dateFrom', filters.dateFrom);
    if (filters.dateTo) p.set('dateTo', filters.dateTo);
    p.set('granularity', filters.granularity);
    if (filters.orgType !== 'all') p.set('orgTypes', filters.orgType);
    if (filters.sku !== 'all') p.set('skus', filters.sku);
    if (filters.status !== 'all') p.set('statuses', filters.status);
    if (filters.networkStatus !== 'all') p.set('networkStatus', filters.networkStatus);
    if (filters.deviceAuthMode !== 'all') p.set('deviceAuthMode', filters.deviceAuthMode);
    if (filters.regionKeyword.trim()) p.set('regionKeyword', filters.regionKeyword.trim());
    if (filters.keyword.trim()) p.set('keyword', filters.keyword.trim());
    return p.toString();
  }, [filters]);

  if (!active) return null;

  const kpis = summary?.kpis;
  const maxSkuSeats = Math.max(1, ...(summary?.by_sku.map((x) => x.student_seats) ?? [1]));
  const maxRegionOrgs = Math.max(1, ...(summary?.by_region.map((x) => x.org_count) ?? [1]));
  const maxActivity = Math.max(
    1,
    ...(summary?.trends.activity.map((x) => x.audit_events + x.cloud_commands) ?? [1]),
  );

  return (
    <div className="space-y-5">
      {/* 标题与导出操作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-[#0F172A]">多维统计与运营报表</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">
            支持多维度组合筛选、区域与授权模式分布分析、续期预警及多表 Excel / CSV 报表导出
          </p>
        </div>
        <div className="yq-btn-group">
          <button
            type="button"
            onClick={() => void fetchAll(filters, page)}
            disabled={loading}
            className="yq-btn-secondary"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            刷新统计
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadHqFile(`/analytics/export?${exportQueryString}`, 'yq_arena_analytics.csv').catch((err) => {
                if (!onAuthErr?.(err)) onNotify(err instanceof Error ? err.message : '导出失败', 'warn');
              })
            }
            className="yq-btn-secondary"
          >
            <Download className="h-4 w-4" />
            导出 CSV
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadHqFile(`/analytics/export-xlsx?${exportQueryString}`, 'yq_arena_analytics.xlsx').catch((err) => {
                if (!onAuthErr?.(err)) onNotify(err instanceof Error ? err.message : '导出失败', 'warn');
              })
            }
            className="yq-btn-primary"
          >
            <FileSpreadsheet className="h-4 w-4" />
            导出 Excel (.xlsx)
          </button>
        </div>
      </div>

      {/* 多条件组合筛选面板 */}
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#0F172A]">
            <Filter className="h-3.5 w-3.5 text-[#0E3386]" />
            组合筛选条件
          </span>
          <button
            type="button"
            onClick={() => {
              setFilters(DEFAULT_FILTERS);
              setPage(0);
            }}
            className="inline-flex items-center gap-1 text-xs font-bold text-[#64748B] hover:text-[#0E3386] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置条件
          </button>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <select
            value={filters.orgType}
            onChange={(e) => { setFilters((s) => ({ ...s, orgType: e.target.value })); setPage(0); }}
            className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A] outline-none"
          >
            <option value="all">全部单位类型</option>
            <option value="primary_school">小学</option>
            <option value="secondary_school">初高中</option>
            <option value="vocational">职教 / 技校</option>
            <option value="study_center">研学 / 科创中心</option>
            <option value="bureau">区县教育局</option>
          </select>

          <select
            value={filters.sku}
            onChange={(e) => { setFilters((s) => ({ ...s, sku: e.target.value })); setPage(0); }}
            className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A] outline-none"
          >
            <option value="all">全部授权模式 (SKU)</option>
            <option value="EDU-H1">买断版 (EDU-H1)</option>
            <option value="EDU-S1">年度订阅 (EDU-S1)</option>
            <option value="EDU-Y1">点卡计次 (EDU-Y1)</option>
            <option value="DEMO-KIT">试点评估 (DEMO-KIT)</option>
          </select>

          <select
            value={filters.status}
            onChange={(e) => { setFilters((s) => ({ ...s, status: e.target.value })); setPage(0); }}
            className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A] outline-none"
          >
            <option value="all">全部服务状态</option>
            <option value="active">正常服务中</option>
            <option value="suspended">已暂停服务</option>
            <option value="archived">已归档</option>
          </select>

          <select
            value={filters.networkStatus}
            onChange={(e) => { setFilters((s) => ({ ...s, networkStatus: e.target.value })); setPage(0); }}
            className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A] outline-none"
          >
            <option value="all">全部联网状态</option>
            <option value="online">当前在线</option>
            <option value="offline">当前离线</option>
          </select>

          <select
            value={filters.deviceAuthMode}
            onChange={(e) => { setFilters((s) => ({ ...s, deviceAuthMode: e.target.value })); setPage(0); }}
            className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A] outline-none"
          >
            <option value="all">全部设备认证模式</option>
            <option value="strict_hmac">严格双向 HMAC</option>
            <option value="hybrid">兼容混合模式</option>
          </select>

          <div className="relative">
            <MapPin className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
            <input
              value={filters.regionKeyword}
              onChange={(e) => { setFilters((s) => ({ ...s, regionKeyword: e.target.value })); setPage(0); }}
              placeholder="按省 / 市 / 区筛选…"
              className="h-9 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-8 pr-3 text-xs outline-none focus:border-[#0E3386] focus:bg-white"
            />
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
            <input
              value={filters.keyword}
              onChange={(e) => { setFilters((s) => ({ ...s, keyword: e.target.value })); setPage(0); }}
              placeholder="学校名称 / 编号 / 序列号…"
              className="h-9 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-8 pr-3 text-xs outline-none focus:border-[#0E3386] focus:bg-white"
            />
          </div>

          <input
            type="date"
            value={filters.dateFrom}
            onChange={(e) => { setFilters((s) => ({ ...s, dateFrom: e.target.value })); setPage(0); }}
            className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-medium text-[#0F172A] outline-none"
            title="统计起始日期"
          />

          <input
            type="date"
            value={filters.dateTo}
            onChange={(e) => { setFilters((s) => ({ ...s, dateTo: e.target.value })); setPage(0); }}
            className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-medium text-[#0F172A] outline-none"
            title="统计截止日期"
          />

          <div className="flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-1">
            {(['day', 'month'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setFilters((s) => ({ ...s, granularity: g }))}
                className={`flex-1 rounded-lg py-1 text-xs font-bold transition cursor-pointer ${
                  filters.granularity === g
                    ? 'bg-[#0E3386] text-white shadow-2xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {g === 'day' ? '按日统计' : '按月统计'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 核心运营 KPI 汇总卡片 */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {[
          {
            label: '筛选匹配单位',
            value: String(kpis?.total_orgs ?? 0),
            sub: `活跃 ${kpis?.active_orgs ?? 0} · 在线 ${kpis?.online_orgs ?? 0}`,
            Icon: Building2,
            accent: 'text-[#0E3386] bg-[#EAEFFA]',
          },
          {
            label: '授权总席位',
            value: String(kpis?.total_authorized_seats ?? 0),
            sub: `在线 ${kpis?.total_online_seats ?? 0}（利用率 ${kpis?.seat_utilization_pct ?? 0}%）`,
            Icon: BarChart3,
            accent: 'text-[#EA5B18] bg-[#FFF3EC]',
          },
          {
            label: '教师账号配额',
            value: `${kpis?.active_teachers ?? 0} / ${kpis?.total_teacher_quota ?? 0}`,
            sub: `激活率 ${kpis?.teacher_utilization_pct ?? 0}%`,
            Icon: Users,
            accent: 'text-[#1D5C3B] bg-[#E9F5EE]',
          },
          {
            label: '计次点数结余',
            value: String(kpis?.total_point_balance ?? 0),
            sub: `充值 ${kpis?.total_recharged_points ?? 0} · 消耗 ${kpis?.total_consumed_points ?? 0}`,
            Icon: Coins,
            accent: 'text-[#9A5B13] bg-[#FEF6E7]',
          },
          {
            label: '90天内续期预警',
            value: String(kpis?.expiring_in_90d ?? 0),
            sub: `30天紧急 ${kpis?.expiring_in_30d ?? 0} · 过期 ${kpis?.expired_or_revoked ?? 0}`,
            Icon: Calendar,
            accent: 'text-[#B91C1C] bg-[#FEECEB]',
          },
          {
            label: '严格双向验签校',
            value: String(kpis?.strict_hmac_orgs ?? 0),
            sub: `锁机管控 ${kpis?.locked_orgs ?? 0} 所`,
            Icon: ShieldCheck,
            accent: 'text-[#0E3386] bg-[#EAEFFA]',
          },
        ].map((card) => (
          <div key={card.label} className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#64748B]">{card.label}</span>
              <span className={`inline-flex h-7 w-7 items-center justify-center rounded-xl ${card.accent}`}>
                <card.Icon className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mt-2 font-mono text-2xl font-black text-[#0F172A]">{card.value}</div>
            <div className="mt-1 text-[11px] font-medium text-[#64748B]">{card.sub}</div>
          </div>
        ))}
      </div>

      {/* 多维分布 + 续期漏斗 + 运营活跃趋势 */}
      <div className="grid gap-4 lg:grid-cols-3">
        {/* 1. SKU 与授权模式分布 */}
        <div className="yq-panel p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-[#0F172A]">授权模式（SKU）与席位分布</h2>
            <span className="text-[11px] font-bold text-[#64748B]">{summary?.by_sku.length ?? 0} 类</span>
          </div>
          <div className="mt-3 space-y-3">
            {(summary?.by_sku ?? []).map((item) => {
              const pct = Math.max(8, Math.round((item.student_seats / maxSkuSeats) * 100));
              return (
                <div key={`${item.sku}-${item.license_type}`}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#0F172A]">{item.label}</span>
                    <span className="font-mono text-[#475569]">
                      {item.license_count} 所 · {item.student_seats} 席
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#EFF3F8]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0E3386] to-[#3B82F6]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {(!summary || summary.by_sku.length === 0) && (
              <div className="py-8 text-center text-xs text-[#94A3B8]">当前筛选下暂无授权分布数据</div>
            )}
          </div>
        </div>

        {/* 2. 省市区域分布（密文解密后分面汇总） */}
        <div className="yq-panel p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-[#0F172A]">区域覆盖与席位汇总</h2>
            <span className="text-[11px] font-bold text-[#64748B]">{summary?.by_region.length ?? 0} 个区域</span>
          </div>
          <div className="mt-3 space-y-3">
            {(summary?.by_region ?? []).slice(0, 6).map((reg) => {
              const pct = Math.max(10, Math.round((reg.org_count / maxRegionOrgs) * 100));
              return (
                <div key={reg.region_group}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#0F172A]">{reg.region_group}</span>
                    <span className="font-mono text-[#475569]">
                      {reg.org_count} 所（在线 {reg.online_count}）· {reg.authorized_seats} 席
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#EFF3F8]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#EA5B18] to-[#FB923C]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {(!summary || summary.by_region.length === 0) && (
              <div className="py-8 text-center text-xs text-[#94A3B8]">暂无区域汇总数据</div>
            )}
          </div>
        </div>

        {/* 3. 续期预警漏斗 */}
        <div className="yq-panel p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-[#0F172A]">授权续期预警漏斗</h2>
            <span className="text-[11px] font-bold text-[#64748B]">
              预警清单 {summary?.renewal_pipeline.watchlist.length ?? 0} 所
            </span>
          </div>
          <div className="mt-3 space-y-2">
            {(summary?.renewal_pipeline.buckets ?? []).map((b) => (
              <div
                key={b.key}
                className="flex items-center justify-between rounded-xl border border-[#E2E8F0]/80 bg-[#F8FAFC] px-3 py-2 text-xs"
              >
                <span className="font-bold text-[#334155]">{b.label}</span>
                <span
                  className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-black ${
                    b.tone === 'danger'
                      ? 'bg-[#FEECEB] text-[#B91C1C]'
                      : b.tone === 'warn'
                        ? 'bg-[#FEF6E7] text-[#9A5B13]'
                        : b.tone === 'info'
                          ? 'bg-[#EAEFFA] text-[#0E3386]'
                          : 'bg-[#E9F5EE] text-[#1D5C3B]'
                  }`}
                >
                  {b.count} 所
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 运营活跃度趋势与云控指令执行统计 */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="yq-panel p-4">
          <div className="flex items-center justify-between">
            <h2 className="inline-flex items-center gap-1.5 text-sm font-black text-[#0F172A]">
              <TrendingUp className="h-4 w-4 text-[#0E3386]" />
              平台运营活跃趋势（{filters.granularity === 'day' ? '按日' : '按月'}）
            </h2>
            <span className="text-[11px] text-[#64748B]">蓝色：审计事件 · 橙色：云控指令</span>
          </div>
          <div className="mt-4 flex h-36 items-end gap-2 overflow-x-auto pb-1">
            {(summary?.trends.activity ?? []).slice(-14).map((pt) => {
              const total = pt.audit_events + pt.cloud_commands;
              const hAudit = Math.max(4, Math.round((pt.audit_events / maxActivity) * 100));
              const hCmd = pt.cloud_commands > 0 ? Math.max(4, Math.round((pt.cloud_commands / maxActivity) * 100)) : 0;
              return (
                <div key={pt.bucket} className="flex min-w-[44px] flex-1 flex-col items-center gap-1">
                  <span className="font-mono text-[10px] font-bold text-[#475569]">{total}</span>
                  <div className="flex h-24 w-full max-w-[28px] flex-col justify-end overflow-hidden rounded-t-lg bg-[#EFF3F8]">
                    {hCmd > 0 && <div className="w-full bg-[#EA5B18]" style={{ height: `${hCmd}%` }} />}
                    <div className="w-full bg-[#0E3386]" style={{ height: `${hAudit}%` }} />
                  </div>
                  <span className="font-mono text-[10px] text-[#64748B]">{pt.bucket.slice(5)}</span>
                </div>
              );
            })}
            {(!summary || summary.trends.activity.length === 0) && (
              <div className="flex h-full w-full items-center justify-center text-xs text-[#94A3B8]">
                选定时间窗口内暂无运营活跃记录
              </div>
            )}
          </div>
        </div>

        <div className="yq-panel p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-[#0F172A]">云控指令回执率统计</h2>
            <span className="text-[11px] text-[#64748B]">按指令类型汇总</span>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#EFF3F8] font-bold text-[#475569]">
                <tr>
                  <th scope="col" className="px-3 py-2">指令类型</th>
                  <th scope="col" className="px-3 py-2 text-right">下发总数</th>
                  <th scope="col" className="px-3 py-2 text-right">已回执</th>
                  <th scope="col" className="px-3 py-2 text-right">待执行</th>
                  <th scope="col" className="px-3 py-2 text-right">回执率</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {(summary?.by_command_type ?? []).map((c) => (
                  <tr key={c.command_type}>
                    <td className="px-3 py-2 font-mono font-bold text-[#0F172A]">{c.command_type}</td>
                    <td className="px-3 py-2 text-right font-mono">{c.total_count}</td>
                    <td className="px-3 py-2 text-right font-mono text-[#1D5C3B]">{c.acked_count}</td>
                    <td className="px-3 py-2 text-right font-mono text-[#9A5B13]">{c.pending_count}</td>
                    <td className="px-3 py-2 text-right font-mono font-black text-[#0E3386]">{c.ack_rate_pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(!summary || summary.by_command_type.length === 0) && (
              <div className="py-8 text-center text-xs text-[#94A3B8]">暂无云控指令记录</div>
            )}
          </div>
        </div>
      </div>

      {/* 多条件动态组合查询明细表（含动态小计与排序） */}
      <div className="yq-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-4 py-3">
          <div>
            <h2 className="text-sm font-black text-[#0F172A]">单位授权与运营明细表</h2>
            <p className="text-[11px] text-[#64748B]">
              共匹配 {orgTable?.subtotal.matched_orgs ?? 0} 所单位 · 汇总席位 {orgTable?.subtotal.student_seats ?? 0} 席 · 点数结余 {orgTable?.subtotal.point_balance ?? 0} 点
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={filters.sortBy}
              onChange={(e) => { setFilters((s) => ({ ...s, sortBy: e.target.value })); setPage(0); }}
              className="h-8 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs font-bold text-[#0F172A] outline-none"
            >
              <option value="student_seats">按授权席位排序</option>
              <option value="online_seats">按在线席位排序</option>
              <option value="utilization_pct">按席位利用率排序</option>
              <option value="point_balance">按点数结余排序</option>
              <option value="total_consumed_points">按累计消耗排序</option>
              <option value="created_at">按创建时间排序</option>
            </select>
            <button
              type="button"
              onClick={() => setFilters((s) => ({ ...s, sortDir: s.sortDir === 'desc' ? 'asc' : 'desc' }))}
              className="h-8 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs font-bold text-[#334155] hover:bg-white cursor-pointer"
            >
              {filters.sortDir === 'desc' ? '降序 ↓' : '升序 ↑'}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#EFF3F8] font-bold text-[#475569]">
              <tr>
                <th scope="col" className="px-4 py-2.5">学校 / 单位</th>
                <th scope="col" className="px-3 py-2.5">类型与区域</th>
                <th scope="col" className="px-3 py-2.5">授权 SKU</th>
                <th scope="col" className="px-3 py-2.5 text-right">在线 / 授权席位</th>
                <th scope="col" className="px-3 py-2.5 text-right">教师启用</th>
                <th scope="col" className="px-3 py-2.5 text-right">点数结余 / 消耗</th>
                <th scope="col" className="px-3 py-2.5">到期日</th>
                <th scope="col" className="px-3 py-2.5 text-right">指令回执</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {(orgTable?.items ?? []).map((row) => (
                <tr key={row.org_id} className="hover:bg-[#F8FAFC]">
                  <td className="px-4 py-2.5">
                    <div className="font-bold text-[#0F172A]">{row.school_name}</div>
                    <div className="font-mono text-[11px] text-[#64748B]">
                      {row.org_code} · {row.network_status === 'online' ? '在线' : '离线'}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-[#334155]">{row.org_type_label}</div>
                    <div className="text-[11px] text-[#64748B]">{row.region_group}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="rounded-md bg-[#EAEFFA] px-2 py-0.5 font-mono text-[11px] font-bold text-[#0E3386]">
                      {row.sku}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono">
                    <span className="font-bold text-[#0F172A]">{row.online_seats}</span> / {row.student_seats}
                    <div className="text-[10px] text-[#64748B]">{row.seat_utilization_pct}%</div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono">
                    {row.active_teachers} / {row.teacher_accounts}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono">
                    <span className="font-bold text-[#0F172A]">{row.point_balance}</span>
                    <span className="text-[#64748B]"> / -{row.total_consumed_points}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[#475569]">{row.expire_at}</td>
                  <td className="px-3 py-2.5 text-right font-mono">
                    {row.command_total > 0 ? `${row.command_acked}/${row.command_total} (${row.command_ack_rate_pct}%)` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            {orgTable && orgTable.items.length > 0 && (
              <tfoot className="border-t-2 border-[#CBD5E1] bg-[#F8FAFC] font-bold text-[#0F172A]">
                <tr>
                  <td className="px-4 py-2.5" colSpan={3}>
                    当前筛选全部合计（{orgTable.subtotal.matched_orgs} 所单位）
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono">
                    {orgTable.subtotal.online_seats} / {orgTable.subtotal.student_seats} ({orgTable.subtotal.seat_utilization_pct}%)
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono">{orgTable.subtotal.active_teachers}</td>
                  <td className="px-3 py-2.5 text-right font-mono">
                    {orgTable.subtotal.point_balance} / -{orgTable.subtotal.total_consumed_points}
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            )}
          </table>
          {(!orgTable || orgTable.items.length === 0) && (
            <div className="p-10 text-center text-sm text-[#64748B]">当前筛选条件下无匹配单位数据</div>
          )}
        </div>

        {orgTable && orgTable.pagination.total_pages > 1 && (
          <div className="flex items-center justify-between border-t border-[#E2E8F0] px-4 py-2.5 text-xs text-[#64748B]">
            <span>
              第 {orgTable.pagination.page + 1} / {orgTable.pagination.total_pages} 页（共 {orgTable.pagination.total} 条）
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="yq-btn-secondary yq-btn-sm disabled:opacity-40"
              >
                上一页
              </button>
              <button
                type="button"
                disabled={page + 1 >= orgTable.pagination.total_pages}
                onClick={() => setPage((p) => p + 1)}
                className="yq-btn-secondary yq-btn-sm disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
