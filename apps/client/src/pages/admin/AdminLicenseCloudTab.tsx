import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Coins,
  Copy,
  Download,
  Globe,
  Headphones,
  KeyRound,
  Lock,
  Package,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Upload,
  Wifi,
} from 'lucide-react';
import { getLocaleMeta, normalizeLocale, tLicenseType } from '@yq-edu/shared';
import { StatusPill } from '../../components/AppChrome';
import { ChinaRegionSelect } from '../../components/ChinaRegionSelect';
import { apiRequest, downloadApiFile } from '../../api/client';
import type { CloudConfigSummary, LicenseStatusResp } from './admin-types';

export interface AdminLicenseCloudTabProps {
  status: LicenseStatusResp;
  demoMode: boolean;
  cloudCfg: CloudConfigSummary | null;
  cloudUrlInput: string;
  setCloudUrlInput: (v: string) => void;
  cloudSyncEnabled: boolean;
  setCloudSyncEnabled: (v: boolean) => void;
  cloudSecretInput: string;
  setCloudSecretInput: (v: string) => void;
  cloudSaving: boolean;
  setCloudSaving: (v: boolean) => void;
  cloudSyncing: boolean;
  setCloudSyncing: (v: boolean) => void;
  rosterRequiresHmacHint: boolean;
  setRosterRequiresHmacHint: (v: boolean) => void;
  licFileRef: React.RefObject<HTMLInputElement | null>;
  voucherFileRef: React.RefObject<HTMLInputElement | null>;
  packFileRef: React.RefObject<HTMLInputElement | null>;
  setWizSchool: (v: string) => void;
  setWizVenue: (v: string) => void;
  setWizardMode: (v: boolean) => void;
  refreshAll: () => Promise<void>;
  handleAuthExpired: (err: unknown) => boolean;
  handleImportLicense: (input: File | string) => Promise<void>;
  handleImportVoucher: (input: File | string) => Promise<void>;
  handleImportPackOrUpdate: (input: File | string) => Promise<void>;
  handleToggleRemoteSupport: () => Promise<void>;
  flash: (text: string, tone?: 'ok' | 'err' | 'warn') => void;
}

export const AdminLicenseCloudTab: React.FC<AdminLicenseCloudTabProps> = ({
  status,
  demoMode,
  cloudCfg,
  cloudUrlInput,
  setCloudUrlInput,
  cloudSyncEnabled,
  setCloudSyncEnabled,
  cloudSecretInput,
  setCloudSecretInput,
  cloudSaving,
  setCloudSaving,
  cloudSyncing,
  setCloudSyncing,
  rosterRequiresHmacHint,
  setRosterRequiresHmacHint,
  licFileRef,
  voucherFileRef,
  packFileRef,
  setWizSchool,
  setWizVenue,
  setWizardMode,
  refreshAll,
  handleAuthExpired,
  handleImportLicense,
  handleImportVoucher,
  handleImportPackOrUpdate,
  handleToggleRemoteSupport,
  flash,
}) => {
  const lic = status.license;
  const handleDownload = (path: string, fallbackFilename?: string, openInNewTab = false) => {
    void downloadApiFile(path, 'admin', fallbackFilename, openInNewTab ? { openInNewTab: true } : undefined).catch((err) => {
      if (!handleAuthExpired(err)) {
        flash(err instanceof Error ? err.message : '下载失败', 'err');
      }
    });
  };
  const [applyStatusLoading, setApplyStatusLoading] = useState(false);
  const [applySubmitting, setApplySubmitting] = useState(false);
  const [applyInfo, setApplyInfo] = useState<{
    status: 'none' | 'pending' | 'approved' | 'rejected' | 'unknown';
    hq_reachable?: boolean;
    application_id?: string | null;
    issued_license_id?: string | null;
    review_note?: string | null;
    updated_at?: string | null;
    message?: string | null;
  } | null>(null);
  const [applySchool, setApplySchool] = useState(() => (status.school_name && status.school_name !== '未设置学校' ? status.school_name : ''));
  const [applyVenue, setApplyVenue] = useState(() => (status.venue_name && status.venue_name !== '未设置场地' ? status.venue_name : '信息科技教室 1'));
  const [applyRegion, setApplyRegion] = useState('广东省 · 深圳市 · 南山区');
  const [applyContactName, setApplyContactName] = useState('');
  const [applyContactPhone, setApplyContactPhone] = useState('');
  const [applyLicType, setApplyLicType] = useState<'perpetual' | 'subscription' | 'metered' | 'demo'>('perpetual');
  const [applySeats, setApplySeats] = useState(45);
  const [applyTeachers, setApplyTeachers] = useState(5);
  const [applyPacks, setApplyPacks] = useState<string[]>(['base_v2', 'park_expansion', 'secondary_virtual_lab']);
  const [applyTenantCode, setApplyTenantCode] = useState('');
  const [applyNote, setApplyNote] = useState('');

  const serverRosterRequiresHmac =
    typeof cloudCfg?.cloud_policy?.roster_requires_hmac === 'boolean'
      ? cloudCfg.cloud_policy.roster_requires_hmac
      : typeof cloudCfg?.roster_requires_hmac === 'boolean'
        ? cloudCfg.roster_requires_hmac
        : undefined;

  const rosterRequiresHmac = Boolean(
    !cloudCfg?.has_device_secret &&
      (serverRosterRequiresHmac ?? rosterRequiresHmacHint),
  );

  useEffect(() => {
    if (cloudCfg?.has_device_secret) {
      setRosterRequiresHmacHint(false);
    } else if (serverRosterRequiresHmac !== undefined) {
      setRosterRequiresHmacHint(serverRosterRequiresHmac);
    }
  }, [cloudCfg?.has_device_secret, serverRosterRequiresHmac, setRosterRequiresHmacHint]);

  useEffect(() => {
    if (!applySchool && status.school_name && status.school_name !== '未设置学校') {
      setApplySchool(status.school_name);
    }
    if ((!applyVenue || applyVenue === '信息科技教室 1') && status.venue_name && status.venue_name !== '未设置场地') {
      setApplyVenue(status.venue_name);
    }
  }, [status.school_name, status.venue_name]);

  const fetchApplyStatus = useCallback(async (syncAfterIfApproved = false) => {
    setApplyStatusLoading(true);
    try {
      const r = await apiRequest<{
        status: 'none' | 'pending' | 'approved' | 'rejected' | 'unknown';
        hq_reachable?: boolean;
        application_id?: string | null;
        issued_license_id?: string | null;
        review_note?: string | null;
        updated_at?: string | null;
        message?: string | null;
      }>('/api/v1/admin/license/apply-status', { role: 'admin' });
      setApplyInfo(r);
      if (syncAfterIfApproved && (r.status === 'approved' || !lic)) {
        const syncRes = await apiRequest<{
          hq_connected: boolean;
          registered: boolean;
          license_updated?: boolean;
          roster_requires_hmac?: boolean;
          cloud_policy?: { roster_requires_hmac?: boolean };
          hq_data?: { roster_requires_hmac?: boolean } | null;
          message: string;
        }>('/api/v1/license/sync-online', { method: 'POST', role: 'admin' });
        const reqHmac = Boolean(
          syncRes.roster_requires_hmac ??
            syncRes.cloud_policy?.roster_requires_hmac ??
            syncRes.hq_data?.roster_requires_hmac,
        );
        if (reqHmac) setRosterRequiresHmacHint(true);
        await refreshAll();
        if (syncRes.license_updated) {
          window.dispatchEvent(new Event('yq:license-updated'));
        }
        flash(syncRes.message, syncRes.hq_connected ? 'ok' : 'warn');
      } else if (syncAfterIfApproved) {
        const label =
          r.status === 'pending'
            ? `申请单 ${r.application_id ?? ''} 仍在审批中`
            : r.status === 'rejected'
              ? `申请已被驳回：${r.review_note ?? ''}`
              : r.message || '尚未提交许可申请';
        flash(label, r.status === 'rejected' ? 'warn' : 'ok');
      }
    } catch (err) {
      if (!handleAuthExpired(err) && syncAfterIfApproved) {
        flash(err instanceof Error ? err.message : '查询申请状态失败', 'err');
      }
    } finally {
      setApplyStatusLoading(false);
    }
  }, [flash, handleAuthExpired, lic, refreshAll, setRosterRequiresHmacHint]);

  useEffect(() => {
    void fetchApplyStatus(false);
  }, [fetchApplyStatus]);

  const toggleApplyPack = (pid: string) => {
    setApplyPacks((prev) => (prev.includes(pid) ? (prev.length > 1 ? prev.filter((x) => x !== pid) : prev) : [...prev, pid]));
  };

  return (
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="space-y-5 lg:col-span-8">
                <div className="flex items-center justify-between">
                  <h1 className="text-2xl font-black text-[#0F172A]">授权</h1>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (status?.school_name) setWizSchool(status.school_name);
                        if (status?.venue_name) setWizVenue(status.venue_name);
                        setWizardMode(true);
                      }}
                      className="yq-btn-tertiary yq-btn-sm rounded-xl border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFF3F8] cursor-pointer"
                    >
                      重开首次设置向导
                    </button>
                    <button
                      type="button"
                      onClick={() => void refreshAll()}
                      className="yq-btn-tertiary yq-btn-sm inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFF3F8] cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      刷新
                    </button>
                  </div>
                </div>

                {/* V2.0 授权状态警示横幅（E405 到期只读 / 到期倒计时 / E408 防篡改锁定 / DEMO-KIT 水印提醒） */}
                {status.license_eval?.expired && (
                  <div className="flex items-start gap-3 rounded-2xl border border-[#F5BDBD] bg-[#FEECEB] px-4 py-3 text-sm text-[#991B1B]">
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
                    <div>
                      <div className="font-black">授权已于 {status.license_eval.expire_at} 到期（只读模式）</div>
                      <div className="mt-0.5 text-xs">
                        已暂停新开课与学生入座，历史班级、成绩与学习档案仍可查看和导出。导入新的离线授权文件即可恢复。
                      </div>
                    </div>
                  </div>
                )}
                {!status.license_eval?.expired && status.license_eval?.expiring_soon && (
                  <div className="flex items-start gap-3 rounded-2xl border border-[#F4C4AC] bg-[#FFF3EC] px-4 py-3 text-sm text-[#9A3412]">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                    <div>
                      <div className="font-black">
                        授权即将到期：剩余 {status.license_eval.days_until_expiry} 天（到期日 {status.license_eval.expire_at}）
                      </div>
                      <div className="mt-0.5 text-xs">请提前导入续期离线授权文件，避免到期后影响正常上课。</div>
                    </div>
                  </div>
                )}
                {status.license_eval?.license_type === 'demo' && (
                  <div className="flex items-start gap-3 rounded-2xl border border-[#C7D2FE] bg-[#EEF2FF] px-4 py-3 text-sm text-[#1E3A8A]">
                    <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-[#EA5B18]" />
                    <div>
                      <div className="font-black">当前为演示版授权（DEMO-KIT）</div>
                      <div className="mt-0.5 text-xs">
                        水印：{status.license_eval.watermark_text || '元启具身 · 演示专用'} · 有效期至 {status.license_eval.expire_at ?? '—'}
                      </div>
                    </div>
                  </div>
                )}
                {status.metering?.security_locked && (
                  <div className="flex items-start gap-3 rounded-2xl border border-[#F5BDBD] bg-[#FEECEB] px-4 py-3 text-sm text-[#991B1B]">
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
                    <div>
                      <div className="font-black">时间或计次账本校验异常（E408）</div>
                      <div className="mt-0.5 text-xs">{status.metering.security_reason || '请校准服务器时间后联系技术支持。'}</div>
                    </div>
                  </div>
                )}

                {/* 授权详情双列表格（V2.0 商业模式 + 硬件绑定加密授权） */}
                <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                  <table className="w-full text-left text-sm">
                    <tbody className="divide-y divide-[#EFF3F8]">
                      {[
                        ['授权编号', lic?.license_id ?? '未导入（请先导入离线授权文件）'],
                        ['学校与教学场地', `${lic?.school_name ?? status.school_name} · ${lic?.venue_name ?? status.venue_name}`],
                      ].map(([k, v]) => (
                        <tr key={k}>
                          <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">{k}</td>
                          <td className="px-5 py-3.5 font-medium text-[#0F172A]">{v}</td>
                        </tr>
                      ))}
                      <tr>
                        <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">服务器序列号</td>
                        <td className="px-5 py-3.5 font-medium text-[#0F172A]">
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono font-bold select-all">{status.server_serial}</span>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(status.server_serial);
                                flash(`已复制服务器序列号：${status.server_serial}`);
                              }}
                              className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Copy className="h-3 w-3" />
                              复制
                            </button>
                          </div>
                        </td>
                      </tr>
                      <tr>
                        <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">授权类型</td>
                        <td className="px-5 py-3.5 font-medium text-[#0F172A]">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusPill
                              tone={
                                status.license_eval?.expired
                                  ? 'red'
                                  : status.license_eval?.license_type === 'demo'
                                    ? 'orange'
                                    : status.license_eval?.license_type === 'metered'
                                      ? 'blue'
                                      : 'green'
                              }
                            >
                              {tLicenseType(status.license_eval?.license_type ?? 'perpetual')} · {status.license_eval?.sku ?? 'EDU-H1'}
                            </StatusPill>
                            <span className="text-xs text-[#475569]">硬件绑定加密授权 · {lic?.tier_label ?? '—'}</span>
                          </div>
                        </td>
                      </tr>
                      <tr>
                        <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">使用有效期</td>
                        <td className="px-5 py-3.5 font-medium text-[#0F172A]">
                          {status.license_eval?.expire_at ? (
                            <span className={status.license_eval.expired ? 'font-bold text-[#B91C1C]' : ''}>
                              至 {status.license_eval.expire_at}（
                              {status.license_eval.expired
                                ? '已到期 · 仅保留历史档案只读导出'
                                : `剩余 ${status.license_eval.days_until_expiry ?? 0} 天`}
                              ）
                            </span>
                          ) : (
                            <span className="font-semibold text-[#1D5C3B]">永久有效（不限授课时长）</span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">学生席位</td>
                        <td className="px-5 py-3.5">
                          {lic ? (
                            <div className="flex items-center gap-3">
                              <span className="font-semibold text-[#0F172A]">
                                {lic.student_seats} 席（当前在线 {status.online_seats}）
                              </span>
                              <div className="h-2 w-28 overflow-hidden rounded-full bg-[#EFF3F8]">
                                <div
                                  className="h-full rounded-full bg-[#0E3386] transition-[width]"
                                  style={{ width: `${Math.min(100, (status.online_seats / Math.max(1, lic.student_seats)) * 100)}%` }}
                                />
                              </div>
                            </div>
                          ) : '—'}
                        </td>
                      </tr>
                      <tr>
                        <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">教师账号</td>
                        <td className="px-5 py-3.5">
                          {lic ? (
                            <div className="flex items-center gap-3">
                              <span className="font-semibold text-[#0F172A]">
                                {lic.teacher_accounts} 个（已启用 {status.active_teacher_accounts}）
                              </span>
                              <div className="h-2 w-28 overflow-hidden rounded-full bg-[#EFF3F8]">
                                <div
                                  className={`h-full rounded-full transition-[width] ${status.active_teacher_accounts >= lic.teacher_accounts ? 'bg-[#EA5B18]' : 'bg-[#236B46]'}`}
                                  style={{ width: `${Math.min(100, (status.active_teacher_accounts / Math.max(1, lic.teacher_accounts)) * 100)}%` }}
                                />
                              </div>
                            </div>
                          ) : '—'}
                        </td>
                      </tr>
                      {[
                        [
                          '年度维保与更新期',
                          lic
                            ? `${lic.service_start_date} 至 ${lic.service_end_date}${status.service_expired ? '（已到期：现有课程照常使用，拒绝新更新包）' : '（有效期内）'}`
                            : '—',
                        ],
                        [
                          '区域与默认语言',
                          (() => {
                            const locMeta = getLocaleMeta(normalizeLocale(status.license_eval?.locale));
                            return `${status.license_eval?.country_code ?? 'CN'} · ${locMeta.nativeLabel} (${locMeta.code})`;
                          })(),
                        ],
                        [
                          '已开通课程包',
                          lic && lic.packs.length > 0
                            ? lic.packs.map((p) => `${p.name ?? p.pack_id} ${p.version}`).join('、')
                            : '无',
                        ],
                        ['课程库与平台版本', `${status.curriculum_version_label} · 平台 v${status.server_version}（引擎 v${status.runtime_version}）`],
                      ].map(([k, v]) => (
                        <tr key={k}>
                          <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">{k}</td>
                          <td className="px-5 py-3.5 font-medium text-[#0F172A]">{v}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="yq-btn-group flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => licFileRef.current?.click()}
                    className="yq-btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-bold cursor-pointer"
                  >
                    <Upload className="h-4 w-4" />
                    导入离线授权文件
                  </button>
                  <button
                    type="button"
                    onClick={() => voucherFileRef.current?.click()}
                    className="yq-btn-secondary inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-bold cursor-pointer"
                  >
                    <Coins className="h-4 w-4 text-[#EA5B18]" />
                    导入离线点卡充值包
                  </button>
                  <button
                    type="button"
                    onClick={() => packFileRef.current?.click()}
                    className="yq-btn-secondary inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-bold cursor-pointer"
                  >
                    <Package className="h-4 w-4" />
                    导入课程包或更新包
                  </button>
                </div>

                {/* 通过本机序列号在线向总管理后台申请许可 */}
                <div className="yq-panel space-y-4 p-5" data-testid="admin-online-license-apply-panel">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="flex items-center gap-2 text-base font-black text-[#0F172A]">
                        <KeyRound className="h-4 w-4 text-[#EA5B18]" />
                        通过本机序列号向总管理后台申请许可
                      </h2>
                      <p className="mt-0.5 text-xs text-[#475569]">
                        提交后总管理后台审批并一键推送授权文件，本机拉取并完成硬件绑定验签即可激活上课。
                      </p>
                    </div>
                    <StatusPill
                      tone={
                        applyInfo?.status === 'approved'
                          ? 'green'
                          : applyInfo?.status === 'pending'
                            ? 'orange'
                            : applyInfo?.status === 'rejected'
                              ? 'red'
                              : 'neutral'
                      }
                    >
                      {applyInfo?.status === 'approved'
                        ? `已批准签发${applyInfo.issued_license_id ? ` · ${applyInfo.issued_license_id}` : ''}`
                        : applyInfo?.status === 'pending'
                          ? `审批中 · ${applyInfo.application_id ?? ''}`
                          : applyInfo?.status === 'rejected'
                            ? '已驳回 · 可重新提交'
                            : applyInfo?.hq_reachable === false
                              ? '暂未连通总后台'
                              : '尚未提交申请'}
                    </StatusPill>
                  </div>

                  {applyInfo?.status === 'rejected' && (
                    <div className="flex items-start gap-2 rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3.5 py-2.5 text-xs text-[#991B1B]">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <div className="min-w-0">
                        <div className="font-black">
                          许可申请{applyInfo.application_id ? `（${applyInfo.application_id}）` : ''}已被总部驳回
                        </div>
                        <div className="mt-0.5 break-words font-semibold">
                          驳回原因：{applyInfo.review_note?.trim() || '资料待补充，请核对学校信息或联系元企科技客服后重新提交'}
                        </div>
                      </div>
                    </div>
                  )}
                  {applyInfo?.review_note && applyInfo.status !== 'none' && applyInfo.status !== 'rejected' && (
                    <div className="rounded-xl border border-[#B6DFC7] bg-[#E9F5EE] px-3.5 py-2 text-xs font-semibold text-[#1D5C3B] break-words">
                      审批说明：{applyInfo.review_note}
                    </div>
                  )}

                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2">
                      <div className="text-[11px] font-semibold text-[#64748B]">本机硬件绑定序列号（自动携带）</div>
                      <div className="mt-0.5 font-mono text-sm font-black text-[#0F172A] select-all">{status.server_serial}</div>
                    </div>
                    <label className="space-y-1 text-xs font-bold text-[#334155]">
                      <span>申请授权模式</span>
                      <select
                        value={applyLicType}
                        onChange={(e) => setApplyLicType(e.target.value as 'perpetual' | 'subscription' | 'metered' | 'demo')}
                        className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A]"
                      >
                        <option value="perpetual">EDU-H1 · 永久买断版（校内机房推荐）</option>
                        <option value="subscription">EDU-S1 · 年度订阅版</option>
                        <option value="metered">EDU-Y1 · 研学 / 430 计次版</option>
                        <option value="demo">DEMO-KIT · 90 天试点评估</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-xs font-bold text-[#334155]">
                      <span>学校 / 单位名称</span>
                      <input
                        value={applySchool}
                        onChange={(e) => setApplySchool(e.target.value)}
                        placeholder="请输入学校全称"
                        className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-normal text-[#0F172A]"
                      />
                    </label>
                    <label className="space-y-1 text-xs font-bold text-[#334155]">
                      <span>教学场地 / 机房名称</span>
                      <input
                        value={applyVenue}
                        onChange={(e) => setApplyVenue(e.target.value)}
                        placeholder="例如：信息科技 1 号机房"
                        className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-normal text-[#0F172A]"
                      />
                    </label>
                    <div className="space-y-1 text-xs font-bold text-[#334155] md:col-span-2">
                      <span>所属地区（省 / 市 / 区县）</span>
                      <ChinaRegionSelect value={applyRegion} onChange={setApplyRegion} size="sm" />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1 text-xs font-bold text-[#334155]">
                        <span>学生席位数</span>
                        <input
                          type="number"
                          min={10}
                          max={200}
                          value={applySeats}
                          onChange={(e) => setApplySeats(Math.max(10, Math.min(200, Number(e.target.value) || 45)))}
                          className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs text-[#0F172A]"
                        />
                      </label>
                      <label className="space-y-1 text-xs font-bold text-[#334155]">
                        <span>教师账号数</span>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={applyTeachers}
                          onChange={(e) => setApplyTeachers(Math.max(1, Math.min(50, Number(e.target.value) || 5)))}
                          className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs text-[#0F172A]"
                        />
                      </label>
                    </div>
                    <label className="space-y-1 text-xs font-bold text-[#334155]">
                      <span>联系人姓名</span>
                      <input
                        value={applyContactName}
                        onChange={(e) => setApplyContactName(e.target.value)}
                        placeholder="可选"
                        className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-normal text-[#0F172A]"
                      />
                    </label>
                    <label className="space-y-1 text-xs font-bold text-[#334155]">
                      <span>联系电话</span>
                      <input
                        value={applyContactPhone}
                        onChange={(e) => setApplyContactPhone(e.target.value)}
                        placeholder="可选"
                        className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-normal text-[#0F172A]"
                      />
                    </label>
                  </div>

                  <div className="space-y-1.5 text-xs">
                    <div className="font-bold text-[#334155]">申请开通课程包</div>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { id: 'base_v2', label: '基础课程库 (base_v2)' },
                        { id: 'park_expansion', label: '园区拓展包 (park_expansion)' },
                        { id: 'secondary_virtual_lab', label: '中学虚拟仿真 (secondary_virtual_lab)' },
                      ].map((p) => {
                        const checked = applyPacks.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => toggleApplyPack(p.id)}
                            className={`rounded-xl border px-3 py-1.5 font-semibold transition cursor-pointer ${
                              checked
                                ? 'border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
                                : 'border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                            }`}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="block space-y-1 text-xs font-bold text-[#334155]">
                      <span>所属代理商 / 教育局租户邀请码（选填）</span>
                      <input
                        value={applyTenantCode}
                        onChange={(e) => setApplyTenantCode(e.target.value)}
                        placeholder="如由区域代理/教育局统筹请填邀请码，留空直交总部"
                        className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs font-normal text-[#0F172A]"
                      />
                    </label>
                    <label className="block space-y-1 text-xs font-bold text-[#334155]">
                      <span>申请备注</span>
                      <input
                        value={applyNote}
                        onChange={(e) => setApplyNote(e.target.value)}
                        placeholder="可选：说明机房规模、开学日期或采购批次"
                        className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-normal text-[#0F172A]"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={applySubmitting || applyInfo?.status === 'pending'}
                      onClick={async () => {
                        setApplySubmitting(true);
                        try {
                          const r = await apiRequest<{
                            application_id?: string;
                            message?: string;
                            already_pending?: boolean;
                          }>('/api/v1/admin/license/apply-online', {
                            method: 'POST',
                            role: 'admin',
                            body: {
                              school_name: applySchool.trim(),
                              venue_name: applyVenue.trim(),
                              region: applyRegion.trim(),
                              contact_name: applyContactName.trim(),
                              contact_phone: applyContactPhone.trim(),
                              requested_license_type: applyLicType,
                              requested_seats: applySeats,
                              requested_teachers: applyTeachers,
                              requested_packs: applyPacks,
                              tenant_code: applyTenantCode.trim() || undefined,
                              note: applyNote.trim(),
                            },
                          });
                          await fetchApplyStatus(false);
                          if (r.already_pending) {
                            flash(
                              r.message || '已有待总部审核的申请，暂不支持覆盖修改，请等待审核或驳回后重提',
                              'warn',
                            );
                          } else {
                            flash(r.message || `已提交许可申请 ${r.application_id ?? ''}`, 'ok');
                          }
                        } catch (err) {
                          if (!handleAuthExpired(err)) flash(err instanceof Error ? err.message : '提交申请失败', 'err');
                        } finally {
                          setApplySubmitting(false);
                        }
                      }}
                      className="yq-btn-primary yq-btn-sm inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {applySubmitting
                        ? '正在提交…'
                        : applyInfo?.status === 'pending'
                          ? '已有待审核申请（等待总部审批）'
                          : '提交序列号许可申请'}
                    </button>
                    <button
                      type="button"
                      disabled={applyStatusLoading}
                      onClick={() => void fetchApplyStatus(true)}
                      className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${applyStatusLoading ? 'animate-spin' : ''}`} />
                      {applyStatusLoading ? '正在检查…' : '检查审批并拉取授权'}
                    </button>
                  </div>
                </div>

                {/* 官网总部云控与自动授权绑定（支持断网离线兜底与纯离线模式一键切换） */}
                {cloudCfg && (
                  <div className="yq-panel space-y-4 p-5" data-testid="admin-cloud-config-panel">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="flex items-center gap-2 text-base font-black text-[#0F172A]">
                          <Globe className="h-4 w-4 text-[#0E3386]" />
                          官网总部云控与自动授权绑定
                        </h2>
                        <p className="mt-0.5 text-xs text-[#475569]">
                          仅校内主机与官网总部通信（学生端始终局域网直连）；断网时自动沿用本机缓存授权，不影响上课。
                        </p>
                      </div>
                      <StatusPill
                        tone={
                          !cloudCfg.hq_sync_enabled
                            ? 'neutral'
                            : cloudCfg.cloud_policy.locked
                              ? 'red'
                              : cloudCfg.cloud_policy.hq_connected && cloudCfg.cloud_policy.registered
                                ? 'green'
                                : cloudCfg.cloud_policy.hq_connected
                                  ? 'orange'
                                  : 'neutral'
                        }
                      >
                        {!cloudCfg.hq_sync_enabled
                          ? '纯离线模式'
                          : cloudCfg.cloud_policy.locked
                            ? '总部已远程锁定'
                            : cloudCfg.cloud_policy.hq_connected && cloudCfg.cloud_policy.registered
                              ? '已连通总部 · 已建档'
                              : cloudCfg.cloud_policy.hq_connected
                                ? '已连通总部 · 待建档'
                                : '未连通总部（离线兜底）'}
                      </StatusPill>
                    </div>

                    {cloudCfg.cloud_policy.locked && (
                      <div className="flex items-center gap-2 rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3.5 py-2.5 text-xs font-bold text-[#B91C1C]">
                        <Lock className="h-4 w-4 shrink-0" />
                        <span>当前锁定原因：{cloudCfg.cloud_policy.lock_reason || '总部云控中心已暂停本校服务'}</span>
                      </div>
                    )}
                    {cloudCfg.cloud_policy.announcement && (
                      <div className="flex items-center gap-2 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs font-semibold text-[#1E3A8A]">
                        <Wifi className="h-4 w-4 shrink-0" />
                        <span>总部公告：{cloudCfg.cloud_policy.announcement}</span>
                      </div>
                    )}
                    {cloudCfg.cloud_policy.renewal_alert &&
                      cloudCfg.cloud_policy.renewal_alert.level &&
                      cloudCfg.cloud_policy.renewal_alert.level !== 'ok' && (
                        <div
                          role="status"
                          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
                            cloudCfg.cloud_policy.renewal_alert.level === 'expired' ||
                            cloudCfg.cloud_policy.renewal_alert.level === 'urgent'
                              ? 'border-[#F5BDBD] bg-[#FEECEB] text-[#B91C1C]'
                              : 'border-[#F4C4AC] bg-[#FFF8F3] text-[#9A3412]'
                          }`}
                        >
                          <AlertTriangle className="h-4 w-4 shrink-0" />
                          <span>
                            {cloudCfg.cloud_policy.renewal_alert.message ||
                              `服务授权将于 ${cloudCfg.cloud_policy.renewal_alert.expire_at ?? ''} 到期（剩余 ${cloudCfg.cloud_policy.renewal_alert.days_remaining ?? 0} 天），请及时安排年度续费`}
                          </span>
                        </div>
                      )}
                    {rosterRequiresHmac && !cloudCfg.has_device_secret && (
                      <div
                        role="alert"
                        className="flex items-start gap-2.5 rounded-xl border border-[#F4C4AC] bg-[#FFF8F3] px-3.5 py-2.5 text-xs text-[#9A3412]"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EA5B18]" />
                        <div>
                          <div className="font-black">总部已开启教师名册同步防伪校验，请配置设备防重放密钥</div>
                          <div className="mt-0.5 leading-relaxed">
                            当前本机尚未配置 <span className="font-mono font-bold">device_secret</span>，总部暂停下发加密教师名册（<span className="font-mono">SYNC_TEACHERS</span>）。请在总部管理端建档/审批或「轮换设备密钥」弹窗中复制密钥，粘贴至下方「设备防重放密钥」输入框后点击「保存并测试连通」。
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="grid gap-3 md:grid-cols-2">
                      <label className="space-y-1 text-xs font-bold text-[#334155]">
                        <span>官网总控地址</span>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={cloudUrlInput}
                            onChange={(e) => setCloudUrlInput(e.target.value)}
                            placeholder={cloudCfg.default_hq_api_url}
                            className="flex-1 rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs font-normal text-[#0F172A]"
                          />
                          <button
                            type="button"
                            onClick={() => setCloudUrlInput(cloudCfg.default_hq_api_url)}
                            className="yq-btn-secondary yq-btn-sm shrink-0 cursor-pointer"
                          >
                            填入官网
                          </button>
                        </div>
                      </label>

                      <label className="space-y-1 text-xs font-bold text-[#334155]">
                        <span>
                          设备防重放密钥（可选，严格模式必填）
                          {cloudCfg.has_device_secret && (
                            <span className="ml-1.5 font-mono text-[11px] font-normal text-[#1D5C3B]">
                              已加密保存 {cloudCfg.device_secret_hint}
                            </span>
                          )}
                        </span>
                        <input
                          type="password"
                          value={cloudSecretInput}
                          onChange={(e) => setCloudSecretInput(e.target.value)}
                          placeholder={cloudCfg.has_device_secret ? '留空保持当前密钥不变' : '留空为兼容模式，或填入总部密钥'}
                          className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs font-normal text-[#0F172A]"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs font-bold text-[#334155] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cloudSyncEnabled}
                          onChange={(e) => setCloudSyncEnabled(e.target.checked)}
                          className="h-4 w-4 accent-[#0E3386]"
                        />
                        启用联网同步总部（关闭后为纯离线模式，不向公网发起请求）
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {cloudCfg.has_device_secret && (
                          <button
                            type="button"
                            disabled={cloudSaving}
                            onClick={async () => {
                              setCloudSaving(true);
                              try {
                                await apiRequest('/api/v1/admin/cloud-config', {
                                  method: 'PUT',
                                  role: 'admin',
                                  body: { clear_secret: true },
                                });
                                setCloudSecretInput('');
                                await refreshAll();
                                flash('已清除设备防重放密钥', 'ok');
                              } catch (err) {
                                if (!handleAuthExpired(err)) flash(err instanceof Error ? err.message : '操作失败', 'err');
                              } finally {
                                setCloudSaving(false);
                              }
                            }}
                            className="yq-btn-secondary yq-btn-sm cursor-pointer"
                          >
                            清除密钥
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={cloudSaving}
                          onClick={async () => {
                            setCloudSaving(true);
                            try {
                              const r = await apiRequest<{
                                roster_requires_hmac?: boolean;
                                cloud_policy?: { roster_requires_hmac?: boolean };
                                sync_result?: {
                                  hq_connected: boolean;
                                  registered: boolean;
                                  roster_requires_hmac?: boolean;
                                  cloud_policy?: { roster_requires_hmac?: boolean };
                                  hq_data?: { roster_requires_hmac?: boolean } | null;
                                  message: string;
                                } | null;
                              }>('/api/v1/admin/cloud-config', {
                                method: 'PUT',
                                role: 'admin',
                                body: {
                                  hq_api_url: cloudUrlInput.trim(),
                                  hq_sync_enabled: cloudSyncEnabled,
                                  ...(cloudSecretInput.trim() ? { hq_device_secret: cloudSecretInput.trim() } : {}),
                                  sync_now: cloudSyncEnabled,
                                },
                              });
                              const reqHmac = Boolean(
                                r.cloud_policy?.roster_requires_hmac ??
                                  r.roster_requires_hmac ??
                                  r.sync_result?.roster_requires_hmac ??
                                  r.sync_result?.cloud_policy?.roster_requires_hmac ??
                                  r.sync_result?.hq_data?.roster_requires_hmac,
                              );
                              setRosterRequiresHmacHint(reqHmac);
                              setCloudSecretInput('');
                              await refreshAll();
                              const msg = r.sync_result?.message ?? '云控配置已保存';
                              flash(msg, r.sync_result?.hq_connected === false && cloudSyncEnabled ? 'warn' : 'ok');
                            } catch (err) {
                              if (!handleAuthExpired(err)) flash(err instanceof Error ? err.message : '保存失败', 'err');
                            } finally {
                              setCloudSaving(false);
                            }
                          }}
                          className="yq-btn-primary yq-btn-sm inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${cloudSaving ? 'animate-spin' : ''}`} />
                          {cloudSaving ? '正在保存与探测…' : '保存并测试连通'}
                        </button>
                        <button
                          type="button"
                          disabled={cloudSyncing}
                          onClick={async () => {
                            setCloudSyncing(true);
                            try {
                              const res = await apiRequest<{
                                hq_connected: boolean;
                                registered: boolean;
                                license_updated?: boolean;
                                roster_requires_hmac?: boolean;
                                cloud_policy?: { roster_requires_hmac?: boolean };
                                hq_data?: { roster_requires_hmac?: boolean } | null;
                                message: string;
                              }>('/api/v1/license/sync-online', {
                                method: 'POST',
                                role: 'admin',
                              });
                              const reqHmac = Boolean(
                                res.roster_requires_hmac ??
                                  res.cloud_policy?.roster_requires_hmac ??
                                  res.hq_data?.roster_requires_hmac,
                              );
                              setRosterRequiresHmacHint(reqHmac);
                              await refreshAll();
                              if (res.license_updated) {
                                window.dispatchEvent(new Event('yq:license-updated'));
                              }
                              flash(res.message, res.hq_connected ? 'ok' : 'warn');
                            } catch (err) {
                              if (!handleAuthExpired(err)) flash(err instanceof Error ? err.message : '同步失败', 'err');
                            } finally {
                              setCloudSyncing(false);
                            }
                          }}
                          className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
                          {cloudSyncing ? '正在拉取…' : '立即拉取授权与指令'}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-[#EFF3F8] pt-3 text-[11px] text-[#64748B]">
                      <span>上次同步：{cloudCfg.cloud_policy.synced_at ? cloudCfg.cloud_policy.synced_at.replace('T', ' ').slice(0, 19) : '尚未同步'}</span>
                      <span>总部验签公钥：{cloudCfg.has_hq_public_key ? '已自动固定互信' : '待首次建档同步后固定'}</span>
                      {cloudCfg.cloud_policy.last_command_ack && (
                        <span>
                          最近指令：{cloudCfg.cloud_policy.last_command_ack.command_type}（{cloudCfg.cloud_policy.last_command_ack.message}）
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* PRD V2.0 3.2：离线点卡充值与计次核销台账（EDU-Y1 模式或已有充值记录时展开） */}
                {(status.license_eval?.meter_enabled || (status.metering?.total_recharged ?? 0) > 0) && status.metering && (
                  <div className="yq-panel space-y-4 p-5" data-testid="admin-metering-panel">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="flex items-center gap-2 text-base font-black text-[#0F172A]">
                          <Coins className="h-4 w-4 text-[#EA5B18]" />
                          离线点卡与计次账本
                        </h2>
                        <p className="mt-0.5 text-xs text-[#475569]">
                          导入离线点卡充值点数，查看扣点明细并导出对账单。
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleDownload('/api/v1/exports/metering-statement?format=csv', 'metering_statement.csv')}
                          className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                          导出对账 CSV
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownload('/api/v1/exports/metering-statement?format=html', 'metering_statement.html', true)}
                          className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                          打印对账单 (PDF)
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                        <div className="text-[11px] font-semibold text-[#64748B]">当前可用点数</div>
                        <div className={`mt-1 font-mono text-2xl font-black ${status.metering.balance <= 0 ? 'text-[#B91C1C]' : 'text-[#EA5B18]'}`}>
                          {status.metering.balance}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                        <div className="text-[11px] font-semibold text-[#64748B]">累计充值点数</div>
                        <div className="mt-1 font-mono text-2xl font-black text-[#1D5C3B]">{status.metering.total_recharged}</div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                        <div className="text-[11px] font-semibold text-[#64748B]">累计核销点数</div>
                        <div className="mt-1 font-mono text-2xl font-black text-[#0F172A]">{status.metering.total_consumed}</div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                        <div className="text-[11px] font-semibold text-[#64748B]">账本校验</div>
                        <div className="mt-1.5">
                          <StatusPill tone={status.metering.security_locked ? 'red' : 'green'}>
                            {status.metering.security_locked ? '校验异常 (E408)' : '正常'}
                          </StatusPill>
                        </div>
                      </div>
                    </div>

                    {status.metering.vouchers.length > 0 && (
                      <div className="overflow-hidden rounded-xl border border-[#E2E8F0]">
                        <div className="bg-[#EFF3F8] px-3 py-1.5 text-xs font-bold text-[#334155]">
                          已充值点卡记录
                        </div>
                        <div className="divide-y divide-[#EFF3F8] text-xs">
                          {status.metering.vouchers.slice(0, 6).map((v) => (
                            <div key={v.voucher_id} className="flex items-center justify-between px-3 py-2">
                              <span className="font-mono font-bold text-[#0F172A]">
                                {v.voucher_id} · <span className="text-[#1D5C3B]">+{v.points} 点</span>
                              </span>
                              <span className="text-[#64748B]">
                                {v.tier_label ?? '离线点卡'} · {v.imported_at.replace('T', ' ').slice(0, 16)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 离线授权与升级体验包：仅演示模式展示，正式商业版彻底隐藏 */}
                {status.runtime_mode === 'demo' && status.sample_packages.length > 0 && (
                  <details className="yq-panel p-4">
                    <summary className="cursor-pointer select-none text-sm font-bold text-[#334155] hover:text-[#0E3386]">
                      测试授权与体验包
                    </summary>
                    <p className="mt-1.5 text-xs text-[#475569]">
                      点击下方测试包可切换不同授权状态，或下载离线文件手动导入：
                    </p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {[
                        { prefix: 'license_edu_h1_45seats', label: 'EDU-H1 45 席永久买断版（恢复标准）', kind: 'lic', tag: '永久买断', tone: 'blue' as const },
                        { prefix: 'license_full_expansion_90seats', label: 'EDU-H1 90 席 + 全课程包扩容', kind: 'lic', tag: '扩容解锁', tone: 'green' as const },
                        { prefix: 'license_edu_s1_subscription_active', label: 'EDU-S1 轻量年租版（剩 20 天提醒）', kind: 'lic', tag: '0押金年租', tone: 'orange' as const },
                        { prefix: 'license_edu_s1_subscription_expired', label: 'EDU-S1 到期只读锁定态（E405）', kind: 'lic', tag: '到期只读', tone: 'red' as const },
                        { prefix: 'license_edu_y1_metered_45seats', label: 'EDU-Y1 研学/430 计次版（45 席）', kind: 'lic', tag: '计次模式', tone: 'blue' as const },
                        { prefix: 'license_demo_kit_90d', label: 'DEMO-KIT 90 天便携演示盒（含水印）', kind: 'lic', tag: '演示水印', tone: 'orange' as const },
                        { prefix: 'voucher_500pts', label: '500 点离线充值卡', kind: 'voucher', tag: '点卡充值', tone: 'green' as const },
                        { prefix: 'voucher_1000pts', label: '1,000 点标准离线充值卡', kind: 'voucher', tag: '点卡充值', tone: 'green' as const },
                        { prefix: 'license_tampered_E401', label: '损坏或篡改离线授权文件', kind: 'lic', tag: '安全拦截', tone: 'red' as const },
                        { prefix: 'license_wrong_serial_E401', label: '非本机序列号离线授权文件', kind: 'lic', tag: '安全拦截', tone: 'red' as const },
                        { prefix: 'update_2027_spring', label: '常规维护离线更新包', kind: 'pack', tag: '平滑升级', tone: 'green' as const },
                        { prefix: 'update_expired_service_E403', label: '超出维保期更新包（E403）', kind: 'pack', tag: '期限提示', tone: 'orange' as const },
                        { prefix: 'update_rollback_sim_E404', label: '升级异常自动回滚（E404）', kind: 'pack', tag: '自动回滚', tone: 'orange' as const },
                        { prefix: 'pack_incompatible_E302', label: '高版本不兼容课程包（E302）', kind: 'pack', tag: '版本保护', tone: 'orange' as const },
                      ]
                        .map((item) => ({
                          ...item,
                          file: status.sample_packages.find((fn) => fn.startsWith(item.prefix)),
                        }))
                        .filter((item): item is typeof item & { file: string } => Boolean(item.file))
                        .map((it) => (
                          <div key={it.file} className="flex items-center justify-between gap-2 yq-panel px-3 py-2 text-xs transition hover:border-[#0E3386]">
                            <button
                              type="button"
                              onClick={() =>
                                void (it.kind === 'lic'
                                  ? handleImportLicense(it.file)
                                  : it.kind === 'voucher'
                                    ? handleImportVoucher(it.file)
                                    : handleImportPackOrUpdate(it.file))
                              }
                              className="flex min-w-0 flex-1 items-center gap-2 text-left font-bold text-[#0F172A] hover:text-[#0E3386] cursor-pointer"
                            >
                              <StatusPill tone={it.tone} className="shrink-0 text-[10px] px-1.5 py-0">
                                {it.tag}
                              </StatusPill>
                              <span className="truncate">{it.label}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownload(`/api/v1/admin/samples/${encodeURIComponent(it.file)}`, it.file)}
                              className="yq-btn-tertiary yq-btn-sm shrink-0 text-[#475569] hover:text-[#0E3386] cursor-pointer"
                              title="下载离线体验文件"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                    </div>
                  </details>
                )}
              </div>

              {/* 右侧三张快捷操作卡 */}
              <div className="space-y-4 lg:col-span-4">
                <div className="yq-panel p-5">
                  <div className="text-base font-black text-[#0F172A]">备份</div>
                  <div className="mt-2 text-sm text-[#475569]">
                    最近备份：{status.last_backup_at ? status.last_backup_at.replace('T', ' ').slice(0, 16) : '尚未备份'}
                  </div>
                  <div className="mt-1 text-sm text-[#1D5C3B] font-semibold">
                    状态：{status.last_backup_status ?? '—'}（已加密保护）
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const r = await apiRequest<{ backup: { filename: string } }>('/api/v1/admin/backups', { method: 'POST', role: 'admin' });
                        await refreshAll();
                        await downloadApiFile(`/api/v1/admin/backups/${encodeURIComponent(r.backup.filename)}/download`, 'admin', r.backup.filename);
                        flash(`已生成加密备份 ${r.backup.filename} 并开始导出`);
                      } catch (err) {
                        if (!handleAuthExpired(err)) {
                          flash(err instanceof Error ? err.message : '生成备份失败', 'err');
                        }
                      }
                    }}
                    className="yq-btn-secondary mt-4 w-full py-2.5 text-sm font-bold cursor-pointer"
                  >
                    导出到 U 盘
                  </button>
                </div>

                <div className="yq-panel p-5">
                  <div className="text-base font-black text-[#0F172A]">诊断</div>
                  <div className="mt-2 text-sm text-[#475569]">自动隐藏学生姓名、学号与作品内容，放心发送给售后排障</div>
                  <button
                    type="button"
                    onClick={() => handleDownload('/api/v1/admin/diagnostics', 'diagnostics.zip')}
                    className="yq-btn-secondary mt-4 flex w-full py-2.5 text-sm font-bold cursor-pointer"
                  >
                    导出诊断包
                  </button>
                </div>

                <div className="yq-panel p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-black text-[#0F172A]">远程协助</span>
                    <StatusPill tone={status.remote_support.enabled ? 'orange' : 'neutral'}>
                      {status.remote_support.enabled ? '已临时开启' : '未开启'}
                    </StatusPill>
                  </div>
                  <div className="mt-2 text-xs text-[#475569]">
                    {status.remote_support.enabled
                      ? `有效期至 ${status.remote_support.expires_at?.replace('T', ' ').slice(0, 16)}`
                      : '默认关闭，仅在需要协助排障时经学校授权临时开启，并全程留痕。'}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleRemoteSupport()}
                    className={`mt-4 w-full py-2.5 text-sm font-bold cursor-pointer ${
                      status.remote_support.enabled
                        ? 'yq-btn-primary'
                        : 'yq-btn-secondary'
                    }`}
                  >
                    {status.remote_support.enabled ? '立即关闭远程通道' : '经学校同意后开启'}
                  </button>
                </div>
              </div>
            </div>
  );
};
