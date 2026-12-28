import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Globe,
  KeyRound,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { StatusPill } from '../../components/AppChrome';
import { ApiError, apiRequest } from '../../api/client';

export interface SetupWizardLicenseStepProps {
  discoveredSerial: string;
  schoolName: string;
  venueName: string;
  region: string;
  orgType: string;
  onBack: () => void;
  onSkipToAdmin: () => void;
  onActivated: () => void;
  onAuthExpired: (error: unknown) => boolean;
  flash: (text: string, tone?: 'ok' | 'err' | 'warn') => void;
}

interface ApplyStatusResp {
  status: 'none' | 'pending' | 'approved' | 'rejected' | 'unknown';
  hq_reachable?: boolean;
  registered?: boolean;
  has_active_license?: boolean;
  application_id?: string | null;
  issued_license_id?: string | null;
  review_note?: string | null;
  updated_at?: string | null;
  message?: string | null;
}

const DEFAULT_HQ_API = 'https://edu.arena.yuanqee.cn/master/api/v1';

const LICENSE_MODES: Array<{
  id: 'perpetual' | 'subscription' | 'metered' | 'demo';
  sku: string;
  title: string;
  desc: string;
}> = [
  { id: 'perpetual', sku: 'EDU-H1', title: '永久买断版', desc: '校内机房推荐 · 一次采购长期使用' },
  { id: 'subscription', sku: 'EDU-S1', title: '年度订阅版', desc: '按学年授权 · 轻量灵活部署' },
  { id: 'metered', sku: 'EDU-Y1', title: '研学计次版', desc: '按课时/点卡核销 · 适合 430/研学' },
  { id: 'demo', sku: 'DEMO-KIT', title: '90 天试点版', desc: '评估演示用 · 含试点水印' },
];

const PACK_OPTIONS = [
  { id: 'base_v2', label: '基础课程库', code: 'base_v2' },
  { id: 'park_expansion', label: '园区拓展包', code: 'park_expansion' },
  { id: 'secondary_virtual_lab', label: '中学虚拟仿真', code: 'secondary_virtual_lab' },
];

export const SetupWizardLicenseStep: React.FC<SetupWizardLicenseStepProps> = ({
  discoveredSerial,
  schoolName,
  venueName,
  region,
  orgType,
  onBack,
  onSkipToAdmin,
  onActivated,
  onAuthExpired,
  flash,
}) => {
  const [method, setMethod] = useState<'online' | 'offline'>('online');
  // Intentionally starts empty so the operator actively enters or pastes/clicks to fill the serial
  const [serialInput, setSerialInput] = useState('');
  const [hqApiUrl, setHqApiUrl] = useState(DEFAULT_HQ_API);
  const [showAdvancedHq, setShowAdvancedHq] = useState(false);
  const [savingHq, setSavingHq] = useState(false);

  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [licType, setLicType] = useState<'perpetual' | 'subscription' | 'metered' | 'demo'>('perpetual');
  const [seats, setSeats] = useState(45);
  const [teachers, setTeachers] = useState(5);
  const [packs, setPacks] = useState<string[]>(['base_v2', 'park_expansion', 'secondary_virtual_lab']);
  const [tenantCode, setTenantCode] = useState('');
  const [note, setNote] = useState('');

  const [applyInfo, setApplyInfo] = useState<ApplyStatusResp | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [autoPoll, setAutoPoll] = useState(true);
  const [lastCheckTime, setLastCheckTime] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const statusRequestInFlight = useRef(false);

  const [offlineText, setOfflineText] = useState('');
  const [importingOffline, setImportingOffline] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const activatedGuardRef = useRef(false);

  const normSerial = serialInput.trim().toUpperCase();
  const normDetected = discoveredSerial.trim().toUpperCase();
  const serialEmpty = normSerial.length === 0;
  const serialMatched = !serialEmpty && (!normDetected || normSerial === normDetected);
  const serialMismatch = !serialEmpty && Boolean(normDetected) && normSerial !== normDetected;
  const approved = applyInfo?.status === 'approved' || Boolean(applyInfo?.has_active_license);
  const trackingApplication = approved || applyInfo?.status === 'pending';
  const shouldPoll = trackingApplication || Boolean(pollError && !applyInfo);

  const hqConsoleUrl = hqApiUrl.replace(/\/api\/v1\/?$/i, '/');

  const notifyActivated = useCallback(() => {
    if (activatedGuardRef.current) return;
    activatedGuardRef.current = true;
    window.dispatchEvent(new Event('yq:license-updated'));
    onActivated();
  }, [onActivated]);

  const tryPullAndActivate = useCallback(
    async (silentIfNoLic = false): Promise<boolean> => {
      try {
        const res = await apiRequest<{
          hq_connected: boolean;
          registered: boolean;
          license_updated?: boolean;
          message: string;
        }>('/api/v1/license/sync-online', { method: 'POST', role: 'admin' });
        const disc = await apiRequest<{ has_valid_license?: boolean }>('/api/v1/discovery', {
          allowWhenSimOffline: true,
        });
        if (disc.has_valid_license) {
          flash(res.license_updated ? '已拉取并激活总部签发的授权' : '已确认本机授权处于生效状态', 'ok');
          notifyActivated();
          return true;
        }
        if (!silentIfNoLic) {
          flash(res.message || '总部暂未推送新授权，请确认审批是否已完成', res.hq_connected ? 'warn' : 'err');
        }
        return false;
      } catch (err) {
        if (onAuthExpired?.(err)) return false;
        if (!silentIfNoLic) {
          flash(err instanceof Error ? err.message : '拉取授权失败', 'err');
        }
        return false;
      }
    },
    [flash, notifyActivated, onAuthExpired],
  );

  const checkStatus = useCallback(
    async (options?: { manual?: boolean; pullIfApproved?: boolean }) => {
      if (statusRequestInFlight.current || activatedGuardRef.current) return;
      statusRequestInFlight.current = true;
      setChecking(true);
      try {
        const r = await apiRequest<ApplyStatusResp>('/api/v1/admin/license/apply-status', {
          role: 'admin',
          priority: options?.manual ? undefined : 'low',
        });
        if (r.hq_reachable === false || r.status === 'unknown') {
          const message = r.message || '暂未连接到总管理后台，请检查网络或后台地址';
          setPollError(message);
          if (options?.manual) flash(message, 'err');
          return;
        }
        setApplyInfo(r);
        setPollError(null);
        setLastCheckTime(new Date().toLocaleTimeString('zh-CN', { hour12: false }));

        if (r.status === 'approved' || r.has_active_license) {
          if (options?.pullIfApproved !== false) {
            await tryPullAndActivate(!options?.manual);
          }
          return;
        }
        if (options?.manual) {
          if (r.status === 'pending') {
            flash(`申请单 ${r.application_id ?? ''} 正在等待总部管理员审批`, 'warn');
          } else if (r.status === 'rejected') {
            flash(`申请已被驳回：${r.review_note || '请核对资料后重新提交'}`, 'err');
          } else {
            flash('暂未查询到该序列号的申请记录，请先在上方提交申请', 'warn');
          }
        }
      } catch (err) {
        if (onAuthExpired?.(err)) return;
        const message = err instanceof Error ? err.message : '查询审批状态失败';
        setPollError(message);
        if (options?.manual) flash(message, 'err');
      } finally {
        statusRequestInFlight.current = false;
        setChecking(false);
      }
    },
    [flash, onAuthExpired, tryPullAndActivate],
  );

  useEffect(() => {
    void apiRequest<{ hq_api_url?: string; default_hq_api_url?: string }>('/api/v1/admin/cloud-config', { role: 'admin' })
      .then((c) => {
        const eff = c.hq_api_url || c.default_hq_api_url;
        if (eff) setHqApiUrl(eff);
      })
      .catch(() => {});
    void checkStatus({ manual: false, pullIfApproved: false });
  }, [checkStatus]);

  useEffect(() => {
    if (method !== 'online' || !autoPoll || !shouldPoll) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkStatus({ manual: false, pullIfApproved: true });
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [method, autoPoll, shouldPoll, checkStatus]);

  const handleSaveHqUrl = async () => {
    setSavingHq(true);
    try {
      const trimmed = hqApiUrl.trim().replace(/\/+$/, '');
      await apiRequest('/api/v1/admin/cloud-config', {
        method: 'PUT',
        role: 'admin',
        body: { hq_api_url: trimmed, hq_sync_enabled: true },
      });
      setHqApiUrl(trimmed);
      flash('总管理后台地址已更新', 'ok');
      void checkStatus({ manual: false, pullIfApproved: false });
    } catch (err) {
      if (onAuthExpired?.(err)) return;
      flash(err instanceof Error ? err.message : '保存总管理后台地址失败', 'err');
    } finally {
      setSavingHq(false);
    }
  };

  const handleSubmitApplication = async () => {
    if (submitting || statusRequestInFlight.current) return;
    if (serialEmpty) {
      flash('请先输入本机设备序列号', 'warn');
      return;
    }
    if (serialMismatch) {
      flash('输入的序列号与本机硬件标识不一致，请核对后再提交', 'err');
      return;
    }
    setSubmitting(true);
    try {
      const r = await apiRequest<{ application_id?: string; message?: string; already_pending?: boolean }>(
        '/api/v1/admin/license/apply-online',
        {
          method: 'POST',
          role: 'admin',
          body: {
            school_name: schoolName.trim(),
            venue_name: venueName.trim() || '信息科技教室 1',
            region: region.trim() || '中国大陆',
            org_type: orgType,
            contact_name: contactName.trim(),
            contact_phone: contactPhone.trim(),
            requested_license_type: licType,
            requested_seats: seats,
            requested_teachers: teachers,
            requested_packs: packs,
            tenant_code: tenantCode.trim() || undefined,
            note: note.trim(),
          },
        },
      );
      if (r.already_pending) {
        flash(
          r.message || '已有待总部审核的申请，暂不支持覆盖修改，请等待审核或驳回后重提',
          'warn',
        );
      } else {
        flash(r.message || `已提交序列号许可申请（${r.application_id ?? ''}），正在自动监听总部审批结果`, 'ok');
      }
      setApplyInfo({ status: 'pending', application_id: r.application_id });
      setAutoPoll(true);
      await checkStatus({ manual: false, pullIfApproved: true });
    } catch (err) {
      if (!onAuthExpired(err)) {
        flash(err instanceof Error ? err.message : '提交序列号许可申请失败', 'err');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleImportOffline = async () => {
    if (!offlineText.trim()) {
      flash('请先选择或粘贴离线授权文件内容', 'warn');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(offlineText);
    } catch {
      flash('离线授权文件内容不是有效的 JSON 格式', 'err');
      return;
    }
    setImportingOffline(true);
    try {
      await apiRequest('/api/v1/admin/license/import', {
        method: 'POST',
        role: 'admin',
        body: parsed,
      });
      flash('离线授权文件验签通过并已激活！', 'ok');
      notifyActivated();
    } catch (err) {
      if (onAuthExpired?.(err)) return;
      const e = err as ApiError;
      flash(`${e.message}${e.data?.detail ? `（${e.data.detail}）` : ''}`, 'err');
    } finally {
      setImportingOffline(false);
    }
  };

  const togglePack = (pid: string) => {
    setPacks((prev) => (prev.includes(pid) ? (prev.length > 1 ? prev.filter((x) => x !== pid) : prev) : [...prev, pid]));
  };

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-black text-[#0F172A]">第 3 步 · 填写设备序列号并申请授权</h2>
          <StatusPill tone="orange">核心步骤</StatusPill>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-[#475569]">
          正式商业授权与本机硬件唯一绑定。请先核对并填入本机序列号，向总管理后台提交申请；总部审批通过后，本机将自动拉取并激活。
        </p>
      </div>

      {/* 双方式切换 */}
      <div className="grid grid-cols-2 gap-2 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-1">
        <button
          type="button"
          onClick={() => setMethod('online')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition cursor-pointer ${
            method === 'online'
              ? 'bg-white text-[#0E3386] shadow-xs ring-1 ring-[#C5D6F5]'
              : 'text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          <Globe className="h-3.5 w-3.5" />
          在线申请 / 拉取许可（推荐）
        </button>
        <button
          type="button"
          onClick={() => setMethod('offline')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition cursor-pointer ${
            method === 'offline'
              ? 'bg-white text-[#0E3386] shadow-xs ring-1 ring-[#C5D6F5]'
              : 'text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          <Upload className="h-3.5 w-3.5" />
          无外网 · 导入离线授权文件
        </button>
      </div>

      {method === 'online' ? (
        <div className="space-y-3.5">
          {/* 动态审批追踪看板（待审批 / 已驳回 / 已批准） */}
          {trackingApplication && (
            <div className="space-y-3 rounded-2xl border border-[#F4C4AC] bg-[#FFF8F3] p-4" data-testid="wizard-pending-tracker">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <Clock className="mt-0.5 h-4.5 w-4.5 shrink-0 animate-pulse text-[#EA5B18]" />
                  <div>
                    <div className="text-sm font-black text-[#9A3412]">
                       {approved ? '总部已批准，正在等待本机激活' : '许可申请已提交，等待总管理后台审批'}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] font-semibold text-[#7C2D12]">
                       单号：{applyInfo?.application_id} · 序列号：{discoveredSerial}
                    </div>
                  </div>
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#9A3412] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoPoll}
                    onChange={(e) => setAutoPoll(e.target.checked)}
                    className="accent-[#EA5B18]"
                  />
                  每 5 秒自动检测
                </label>
              </div>

              <ol className="grid gap-1.5 rounded-xl border border-[#F6D5C3] bg-white/80 p-3 text-xs">
                <li className="flex items-center gap-2 font-semibold text-[#1D5C3B]">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  1. 已将本机序列号与学校建档信息上报至总管理后台
                </li>
                <li className="flex items-center gap-2 font-bold text-[#EA5B18]">
                  <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${checking ? 'animate-spin' : ''}`} />
                  <span>
                     {approved ? '2. 总管理后台已批准本单' : '2. 请前往总管理后台「授权管理」批准本单'}
                    <span className="ml-1 font-mono text-[11px] font-normal text-[#7C2D12]">{hqConsoleUrl}</span>
                  </span>
                </li>
                <li className="flex items-center gap-2 text-[#64748B]">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  3. 审批通过后本机将自动拉取、验签并进入完成页
                </li>
              </ol>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={checking}
                  onClick={() => void checkStatus({ manual: true, pullIfApproved: true })}
                  className="yq-btn-primary yq-btn-sm inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                  我已在总部批准，立即拉取并激活
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(hqConsoleUrl);
                    flash(`已复制总管理后台链接：${hqConsoleUrl}`, 'ok');
                  }}
                  className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="h-3 w-3" />
                  复制后台链接
                </button>
                {lastCheckTime && (
                  <span className="ml-auto text-[11px] text-[#7C2D12]">最近检测：{lastCheckTime}</span>
                )}
              </div>
            </div>
          )}
          {pollError && (
            <p role="status" className="text-xs text-[#9A3412]">
              {pollError}{shouldPoll && autoPoll ? '，将继续自动重试。' : ''}
            </p>
          )}

          {applyInfo?.status === 'rejected' && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-[#F5BDBD] bg-[#FEECEB] px-4 py-3 text-xs text-[#991B1B]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-black">上一笔申请（{applyInfo.application_id}）已被驳回</div>
                <div className="mt-0.5">原因：{applyInfo.review_note || '资料待补充'} · 修改下方信息后可重新提交。</div>
              </div>
            </div>
          )}

          {/* 小步 3.1 · 核对并填写设备序列号 */}
          <div className="space-y-2.5 rounded-2xl border border-[#C5D6F5] bg-[#F5F8FF] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-black text-[#0E3386]">
                <KeyRound className="h-3.5 w-3.5" />
                <span>3.1 核对并填写本机设备序列号</span>
              </div>
              <div className="flex items-center gap-1.5">
                {discoveredSerial && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(discoveredSerial);
                        flash(`已复制本机序列号：${discoveredSerial}`, 'ok');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#C5D6F5] bg-white px-2 py-1 text-[11px] font-bold text-[#0E3386] hover:bg-[#EAEFFA] cursor-pointer"
                    >
                      <Copy className="h-3 w-3" />
                      复制
                    </button>
                    <button
                      type="button"
                      onClick={() => setSerialInput(discoveredSerial)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#0E3386] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0b2768] cursor-pointer"
                    >
                      <ClipboardCheck className="h-3 w-3" />
                      一键填入
                    </button>
                  </>
                )}
              </div>
            </div>

            {discoveredSerial && (
              <div className="flex items-center justify-between rounded-xl border border-[#DCE6F8] bg-white px-3 py-1.5 text-[11px]">
                <span className="text-[#475569]">系统识别到的本机硬件序列号：</span>
                <span className="font-mono text-xs font-black tracking-wide text-[#0F172A] select-all">
                  {discoveredSerial}
                </span>
              </div>
            )}

            <div>
              <input
                value={serialInput}
                onChange={(e) => setSerialInput(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                placeholder={discoveredSerial ? `请填写或粘贴序列号（如 ${discoveredSerial}）` : '请输入设备序列号（例如 YQSRV-XXXX-XXXX）'}
                className={`w-full rounded-xl border bg-white px-3.5 py-2.5 font-mono text-sm font-black tracking-wider outline-none transition ${
                  serialMatched
                    ? 'border-[#16A34A] text-[#1D5C3B] ring-2 ring-[#DCFCE7]'
                    : serialMismatch
                      ? 'border-[#EA5B18] text-[#B91C1C] ring-2 ring-[#FEECEB]'
                      : 'border-[#CBD5E1] text-[#0F172A] focus:border-[#0E3386]'
                }`}
              />
              <div className="mt-1.5 text-[11px] font-semibold">
                {serialEmpty && (
                  <span className="text-[#0E3386]">
                    请手动输入上方识别到的本机序列号，或点击右上角「一键填入」。
                  </span>
                )}
                {serialMatched && (
                  <span className="inline-flex items-center gap-1 text-[#1D5C3B]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    已与本机硬件标识完全匹配，可绑定提交正式许可申请
                  </span>
                )}
                {serialMismatch && (
                  <span className="inline-flex items-center gap-1 text-[#B91C1C]">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    输入的序列号与本机硬件标识（{discoveredSerial}）不一致，跨机序列号无法通过验签，请核对后输入
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowAdvancedHq((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#475569] hover:text-[#0E3386] cursor-pointer"
            >
              <Settings2 className="h-3 w-3" />
              {showAdvancedHq ? '收起总管理后台地址配置' : `高级：总管理后台地址（${hqConsoleUrl}）`}
            </button>

            {showAdvancedHq && (
              <div className="flex gap-2 pt-1">
                <input
                  value={hqApiUrl}
                  onChange={(e) => setHqApiUrl(e.target.value)}
                  className="flex-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#0F172A] outline-none focus:border-[#0E3386]"
                />
                <button
                  type="button"
                  disabled={savingHq}
                  onClick={() => void handleSaveHqUrl()}
                  className="yq-btn-secondary yq-btn-sm shrink-0 cursor-pointer"
                >
                  {savingHq ? '保存中…' : '保存地址'}
                </button>
              </div>
            )}
          </div>

          {/* 小步 3.2 · 授权规格与联系方式 */}
          <div className="space-y-3 rounded-2xl border border-[#E2E8F0] bg-white p-3.5">
            <div className="text-xs font-black text-[#0F172A]">3.2 选择授权规格并提交申请</div>

            <div className="grid grid-cols-2 gap-2">
              {LICENSE_MODES.map((m) => {
                const active = licType === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setLicType(m.id)}
                    className={`rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                      active
                        ? 'border-[#0E3386] bg-[#EAEFFA]/70 ring-1 ring-[#0E3386]/20'
                        : 'border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#CBD5E1]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-black text-[#0F172A]">{m.title}</span>
                      <span className="font-mono text-[10px] font-bold text-[#0E3386]">{m.sku}</span>
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-[#64748B]">{m.desc}</div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
              <label className="space-y-1 font-bold text-[#334155]">
                <span>学生席位</span>
                <input
                  type="number"
                  min={10}
                  max={200}
                  value={seats}
                  onChange={(e) => setSeats(Math.max(10, Math.min(200, Number(e.target.value) || 45)))}
                  className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#0F172A]"
                />
              </label>
              <label className="space-y-1 font-bold text-[#334155]">
                <span>教师账号</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={teachers}
                  onChange={(e) => setTeachers(Math.max(1, Math.min(50, Number(e.target.value) || 5)))}
                  className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#0F172A]"
                />
              </label>
              <label className="space-y-1 font-bold text-[#334155]">
                <span>联系人</span>
                <input
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="如 张老师"
                  className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-normal text-[#0F172A]"
                />
              </label>
              <label className="space-y-1 font-bold text-[#334155]">
                <span>联系电话</span>
                <input
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="方便总部核验"
                  className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-normal text-[#0F172A]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-bold text-[#334155]">课程包：</span>
              {PACK_OPTIONS.map((p) => {
                const checked = packs.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => togglePack(p.id)}
                    className={`rounded-lg border px-2.5 py-1 font-semibold transition cursor-pointer ${
                      checked
                        ? 'border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
                        : 'border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {checked ? '✓ ' : ''}{p.label}
                  </button>
                );
              })}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <input
                value={tenantCode}
                onChange={(e) => setTenantCode(e.target.value)}
                placeholder="所属代理商 / 教育局租户邀请码（选填，留空直交总部）"
                className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 font-mono text-xs text-[#0F172A] outline-none focus:border-[#0E3386] focus:bg-white"
              />
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="可选备注：例如 2027 春季学期信息科技 1 号机房首装申请"
                className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] outline-none focus:border-[#0E3386] focus:bg-white"
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-0.5">
              <button
                type="button"
                disabled={submitting || checking || !serialMatched || applyInfo?.status === 'pending'}
                onClick={() => void handleSubmitApplication()}
                className="yq-btn-primary flex-1 min-w-[200px] inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                {submitting
                  ? '正在提交申请…'
                  : applyInfo?.status === 'pending'
                    ? '已有待审核申请（等待总部审批）'
                    : '提交序列号许可申请至总管理后台'}
              </button>
              <button
                type="button"
                disabled={checking}
                onClick={() => void tryPullAndActivate(false)}
                className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-bold cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                已有授权？直接拉取
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-black text-[#0F172A]">导入离线授权文件（适用于无外网机房）</div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                请先将本机序列号 <span className="font-mono font-bold text-[#0F172A] select-all">{discoveredSerial}</span> 发送给元企科技客服，获取专属授权文件后在此导入。
              </p>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".json,.yqlic"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                void f.text().then((txt) => {
                  setOfflineText(txt);
                  flash(`已加载离线授权文件：${f.name}`, 'ok');
                });
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              选择本地文件
            </button>
          </div>
          <textarea
            rows={5}
            value={offlineText}
            onChange={(e) => setOfflineText(e.target.value)}
            placeholder="点击右上角选择本地离线授权文件，或直接在此粘贴 JSON 授权内容"
            className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3 font-mono text-xs outline-none focus:border-[#0E3386] focus:bg-white"
          />
          <button
            type="button"
            disabled={importingOffline || !offlineText.trim()}
            onClick={() => void handleImportOffline()}
            className="yq-btn-primary w-full rounded-xl py-2.5 text-xs font-bold disabled:opacity-50 cursor-pointer"
          >
            {importingOffline ? '正在验签并激活…' : '验签并激活离线授权'}
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={onBack}
          className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1 cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          上一步
        </button>
        <button
          type="button"
          onClick={onSkipToAdmin}
          className="text-xs font-semibold text-[#64748B] hover:text-[#0E3386] cursor-pointer"
        >
          暂不激活，先进入学校管理台 →
        </button>
      </div>
    </div>
  );
};
