import React, { useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Download,
  Key,
  Package,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
} from 'lucide-react';
import { StatusPill } from '../components/AppChrome';
import { downloadHqFile, hqRequest } from './hq-api';
import type {
  HqAuditChainVerifyResp,
  HqAuditLog,
  HqCoursePack,
  HqLedgerEntry,
  HqOrganization,
  HqSchoolTeacher,
  HqTab,
  HqVoucher,
} from './hq-types';

export interface HqSecondaryTabsProps {
  tab: HqTab;
  orgs: HqOrganization[];
  vouchers: HqVoucher[];
  ledger: HqLedgerEntry[];
  teachers: HqSchoolTeacher[];
  packs: HqCoursePack[];
  auditLogs: HqAuditLog[];
  teacherOrgFilter: string;
  setTeacherOrgFilter: (v: string) => void;
  logSearch: string;
  setLogSearch: (v: string) => void;
  logOrgFilter: string;
  setLogOrgFilter: (v: string) => void;
  onOpenIssueVoucher: (orgId?: string) => void;
  onOpenNewTeacher: (orgId?: string) => void;
  onToggleTeacher: (t: HqSchoolTeacher) => void;
  onResetTeacherPwd: (t: HqSchoolTeacher) => void;
  onDeleteTeacher: (t: HqSchoolTeacher) => void;
  onOpenGrantPack: (pack: HqCoursePack) => void;
  onOpenNewPack: () => void;
  canCreatePack?: boolean;
  onRefresh: () => void;
  onNotify: (text: string, tone?: 'ok' | 'warn' | 'info') => void;
  onAuthErr?: (err: unknown) => boolean;
}

export const HqTabsSecondary: React.FC<HqSecondaryTabsProps> = ({
  tab,
  orgs,
  vouchers,
  ledger,
  teachers,
  packs,
  auditLogs,
  teacherOrgFilter,
  setTeacherOrgFilter,
  logSearch,
  setLogSearch,
  logOrgFilter,
  setLogOrgFilter,
  onOpenIssueVoucher,
  onOpenNewTeacher,
  onToggleTeacher,
  onResetTeacherPwd,
  onDeleteTeacher,
  onOpenGrantPack,
  onOpenNewPack,
  canCreatePack = true,
  onRefresh,
  onNotify,
  onAuthErr,
}) => {
  const [chainResult, setChainResult] = useState<HqAuditChainVerifyResp | null>(null);
  const [verifyingChain, setVerifyingChain] = useState(false);

  const handleVerifyChain = async () => {
    setVerifyingChain(true);
    try {
      const res = await hqRequest<HqAuditChainVerifyResp>('/audit-logs/verify-chain');
      setChainResult(res);
    } catch (err) {
      setChainResult(null);
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '校验审计链失败', 'warn');
      }
    } finally {
      setVerifyingChain(false);
    }
  };
  if (tab === 'vouchers') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-[#0F172A]">点卡与计次</h1>
          </div>
          <button type="button" onClick={() => onOpenIssueVoucher()} className="yq-btn-primary">
            <Coins className="h-4 w-4" />
            签发 / 充值点卡
          </button>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {orgs.map((o) => (
            <div key={o.org_id} className="yq-panel flex flex-col justify-between p-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="truncate font-extrabold text-[#0F172A]">{o.school_name}</div>
                  <StatusPill tone={o.current_license?.meter_enabled ? 'orange' : 'neutral'}>
                    {o.current_license?.meter_enabled ? 'EDU-Y1 计次' : o.current_license?.sku ?? '常规'}
                  </StatusPill>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="text-2xl font-black tabular-nums text-[#0E3386]">{o.point_balance}</span>
                  <span className="text-xs font-semibold text-[#64748B]">
                    点可用（累计充值 +{o.total_recharged_points} / 核销 -{o.total_consumed_points}）
                  </span>
                </div>
              </div>
              <div className="mt-3 flex justify-end border-t border-[#E2E8F0] pt-2.5">
                <button
                  type="button"
                  onClick={() => onOpenIssueVoucher(o.org_id)}
                  className="yq-btn-secondary yq-btn-sm"
                >
                  <Plus className="h-3.5 w-3.5 text-[#EA5B18]" />
                  立即充值点卡
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <div className="yq-panel overflow-hidden">
            <div className="border-b border-[#E2E8F0] px-5 py-3.5 text-base font-black text-[#0F172A]">
              已签发点卡批次（支持下载签名凭证）
            </div>
            <div className="divide-y divide-[#E2E8F0]">
              {vouchers.map((v) => (
                <div key={v.voucherId} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-black text-[#0F172A]">{v.voucherId}</span>
                      <StatusPill tone="orange">+{v.points} 点</StatusPill>
                    </div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-[#334155]">
                      {v.schoolName} · {v.tierLabel}
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {v.issuedAt.slice(0, 19).replace('T', ' ')} · 经办人 {v.issuedBy}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadHqFile(
                        `/vouchers/${v.voucherId}/download`,
                        `${v.voucherId}_${v.serverSerial}.yqvoucher.json`,
                      ).catch((err) => {
                        if (!onAuthErr?.(err)) {
                          onNotify(err instanceof Error ? err.message : '下载点卡凭证失败', 'warn');
                        }
                      })
                    }
                    className="yq-btn-secondary yq-btn-sm shrink-0"
                  >
                    <Download className="h-3.5 w-3.5 text-[#0E3386]" />
                    下载点卡
                  </button>
                </div>
              ))}
              {vouchers.length === 0 && <div className="p-8 text-center text-sm text-[#64748B]">暂无点卡签发记录</div>}
            </div>
          </div>

          <div className="yq-panel overflow-hidden">
            <div className="border-b border-[#E2E8F0] px-5 py-3.5 text-base font-black text-[#0F172A]">
              全平台点数流水账本
            </div>
            <div className="divide-y divide-[#E2E8F0]">
              {ledger.map((e) => (
                <div key={e.entryId} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-[#0F172A]">{e.schoolName}</div>
                    <div className="mt-0.5 text-[#475569]">{e.detail}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
                      {e.createdAt.slice(0, 19).replace('T', ' ')} · {e.actor}
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono">
                    <div className={`text-sm font-black ${e.deltaPoints >= 0 ? 'text-[#1D5C3B]' : 'text-[#EA5B18]'}`}>
                      {e.deltaPoints >= 0 ? `+${e.deltaPoints}` : e.deltaPoints}
                    </div>
                    <div className="text-[11px] text-[#64748B]">余 {e.balanceAfter}</div>
                  </div>
                </div>
              ))}
              {ledger.length === 0 && <div className="p-8 text-center text-sm text-[#64748B]">暂无点数流水</div>}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (tab === 'teachers') {
    const filtered = teachers.filter((t) => teacherOrgFilter === 'all' || t.org_id === teacherOrgFilter);
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-[#0F172A]">教师账号管理</h1>
          </div>
          <div className="yq-btn-group">
            <select
              value={teacherOrgFilter}
              onChange={(e) => setTeacherOrgFilter(e.target.value)}
              className="h-[38px] rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm font-bold text-[#0F172A] outline-none"
            >
              <option value="all">全部合作学校 ({teachers.length})</option>
              {orgs.map((o) => (
                <option key={o.org_id} value={o.org_id}>
                  {o.school_name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onOpenNewTeacher(teacherOrgFilter === 'all' ? undefined : teacherOrgFilter)}
              className="yq-btn-primary"
            >
              <Plus className="h-4 w-4" />
              新建教师账号
            </button>
          </div>
        </div>

        <div className="yq-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#EFF3F8] text-xs font-bold text-[#475569]">
                <tr>
                  <th scope="col" className="px-4 py-3">所属学校</th>
                  <th scope="col" className="px-4 py-3">登录账号</th>
                  <th scope="col" className="px-4 py-3">教师姓名 / 学科</th>
                  <th scope="col" className="px-4 py-3">联系方式</th>
                  <th scope="col" className="px-4 py-3">状态</th>
                  <th scope="col" className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filtered.map((t) => (
                  <tr key={t.uid} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-3 font-bold text-[#0F172A]">{t.school_name}</td>
                    <td className="px-4 py-3 font-mono text-xs font-bold text-[#0E3386]">{t.username}</td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#0F172A]">{t.display_name}</div>
                      <div className="text-xs text-[#64748B]">{t.subject}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#475569]">{t.phone || '—'}</td>
                    <td className="px-4 py-3">
                      <StatusPill tone={t.active ? 'green' : 'neutral'}>{t.active ? '已启用' : '已停用'}</StatusPill>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => onToggleTeacher(t)}
                          className="yq-btn-secondary yq-btn-sm"
                        >
                          {t.active ? <UserX className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
                          {t.active ? '停用' : '启用'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onResetTeacherPwd(t)}
                          className="yq-btn-secondary yq-btn-sm"
                        >
                          <Key className="h-3.5 w-3.5" />
                          重置密码
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTeacher(t)}
                          className="yq-btn-danger yq-btn-sm"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filtered.length === 0 && <div className="p-10 text-center text-sm text-[#64748B]">该条件下暂无教师账号</div>}
        </div>
      </div>
    );
  }

  if (tab === 'packs') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-[#0F172A]">课程包管理</h1>
          </div>
          {canCreatePack && (
            <button type="button" onClick={onOpenNewPack} className="yq-btn-primary">
              <Plus className="h-4 w-4" />
              发布新课程包
            </button>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {packs.map((p) => (
            <div key={p.pack_id} className="yq-panel flex flex-col justify-between p-5">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAEFFA] text-[#0E3386]">
                      <Package className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-black text-[#0F172A]">{p.name}</h2>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-[#64748B]">
                        <span className="font-mono font-semibold text-[#334155]">{p.pack_id}</span>
                        <span>·</span>
                        <span className="font-mono">v{p.version}</span>
                        <span>·</span>
                        <span>{p.unit_count} 单元</span>
                      </div>
                    </div>
                  </div>
                  <StatusPill tone={p.pack_type === 'virtual_lab' ? 'orange' : p.pack_type === 'base' ? 'blue' : 'green'}>
                    {p.pack_type === 'base'
                      ? '基础包'
                      : p.pack_type === 'virtual_lab'
                        ? '中学虚拟实验'
                        : p.pack_type === 'custom'
                          ? '校本定制'
                          : '拓展包'}
                  </StatusPill>
                </div>

                <p className="mt-3 text-xs leading-relaxed text-[#475569]">{p.description}</p>
                <div className="mt-3 text-xs text-[#64748B]">
                  适用学段：<span className="font-semibold text-[#0F172A]">{p.grade_band}</span>
                </div>

                <div className="mt-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <div className="text-[11px] font-bold text-[#64748B]">
                    已授权开通单位（{p.granted_schools.length} 所）
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {p.granted_schools.length > 0 ? (
                      p.granted_schools.map((s) => (
                        <span key={s} className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-[#334155] ring-1 ring-[#E2E8F0]">
                          {s}
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-[#94A3B8]">尚未授权给任何学校</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[#E2E8F0] pt-3">
                <span className="font-mono text-[11px] text-[#64748B]">
                  发布于 {p.published_at.slice(0, 10)}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenGrantPack(p)}
                  className="yq-btn-secondary yq-btn-sm"
                >
                  <Send className="h-3.5 w-3.5 text-[#EA5B18]" />
                  批量授权给学校
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (tab === 'logs') {
    const filtered = auditLogs.filter((l) => {
      if (logOrgFilter !== 'all' && l.orgId !== logOrgFilter) return false;
      const kw = logSearch.trim().toLowerCase();
      if (!kw) return true;
      return (
        (l.schoolName ?? '').toLowerCase().includes(kw) ||
        l.actor.toLowerCase().includes(kw) ||
        l.action.toLowerCase().includes(kw) ||
        l.detail.toLowerCase().includes(kw)
      );
    });

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-[#0F172A]">审计日志</h1>
          </div>
          <div className="yq-btn-group">
            <button
              type="button"
              onClick={() => void handleVerifyChain()}
              disabled={verifyingChain}
              className="yq-btn-secondary"
            >
              <ShieldCheck className="h-4 w-4 text-[#1D5C3B]" />
              {verifyingChain ? '校验中…' : '校验防篡改哈希链'}
            </button>
            <button type="button" onClick={onRefresh} className="yq-btn-secondary">
              <RefreshCw className="h-4 w-4" />
              刷新
            </button>
            <button
              type="button"
              onClick={() =>
                void downloadHqFile('/audit-logs/export', 'yq_hq_audit_logs.csv').catch((err) => {
                  if (!onAuthErr?.(err)) {
                    onNotify(err instanceof Error ? err.message : '导出审计日志失败', 'warn');
                  }
                })
              }
              className="yq-btn-primary"
            >
              <Download className="h-4 w-4" />
              导出审计 CSV
            </button>
          </div>
        </div>

        {chainResult && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-xs ${
              chainResult.intact
                ? 'border-[#B6DFC7] bg-[#E9F5EE] text-[#1D5C3B]'
                : 'border-[#F5BDBD] bg-[#FEECEB] text-[#B91C1C]'
            }`}
          >
            <div className="flex items-center gap-2 font-bold">
              {chainResult.intact ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <ShieldAlert className="h-4 w-4 shrink-0" />}
              {chainResult.intact
                ? `审计链完整性校验通过：已核验 ${chainResult.chained_logs} 条受保护记录（总日志 ${chainResult.total_logs} 条）`
                : `检测到审计链异常（序号 #${chainResult.broken_at_seq ?? '?'} · ${chainResult.broken_reason ?? '摘要不匹配'}）`}
            </div>
            <div className="font-mono text-[11px] opacity-85">
              最新链序号 #{chainResult.latest_seq} · 摘要 {chainResult.latest_hash.slice(0, 16)}…
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-xs">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
            <input
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="检索操作人、动作类型、学校或事件详情…"
              className="h-9 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-9 pr-3 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
            />
          </div>
          <select
            value={logOrgFilter}
            onChange={(e) => setLogOrgFilter(e.target.value)}
            className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A] outline-none"
          >
            <option value="all">全部单位与总部</option>
            {orgs.map((o) => (
              <option key={o.org_id} value={o.org_id}>
                {o.school_name}
              </option>
            ))}
          </select>
        </div>

        <div className="yq-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#EFF3F8] font-bold text-[#475569]">
                <tr>
                  <th scope="col" className="px-4 py-2.5">时间</th>
                  <th scope="col" className="px-3 py-2.5">链序号</th>
                  <th scope="col" className="px-4 py-2.5">所属单位</th>
                  <th scope="col" className="px-4 py-2.5">操作人</th>
                  <th scope="col" className="px-4 py-2.5">动作</th>
                  <th scope="col" className="px-4 py-2.5">事件详情</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filtered.map((l) => (
                  <tr key={l.logId} className="hover:bg-[#F8FAFC]">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[#64748B]">
                      {l.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-[#0E3386]">
                      {l.chainSeq ? `#${l.chainSeq}` : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-bold text-[#0F172A]">
                      {l.schoolName || '总部平台'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono font-semibold text-[#0E3386]">
                      {l.actor}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <StatusPill tone={l.action.includes('revoke') || l.action.includes('failed') ? 'red' : l.action.includes('heartbeat') ? 'green' : 'blue'}>
                        {l.action}
                      </StatusPill>
                    </td>
                    <td className="px-4 py-2.5 text-[#334155]">{l.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filtered.length === 0 && <div className="p-10 text-center text-sm text-[#64748B]">暂无符合条件的审计日志</div>}
        </div>
      </div>
    );
  }

  return null;
};
