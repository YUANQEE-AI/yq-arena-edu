import React from 'react';
import { AlertTriangle, Copy, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import type { HqCoursePack, HqOrganization } from './hq-types';
import { HqApiError, hqRequest, updateHqStoredUser, type HqStoredUser } from './hq-api';
import { ChinaRegionSelect } from '../components/ChinaRegionSelect';

export interface HqOrgModalState {
  mode: 'create' | 'edit';
  orgId?: string;
  school_name: string;
  org_type: string;
  region: string;
  venue_name: string;
  server_serial: string;
  contact_name: string;
  contact_phone: string;
  notes: string;
}

export interface HqLicModalState {
  mode: 'issue' | 'renew';
  license_id?: string;
  org_id: string;
  license_type: 'perpetual' | 'subscription' | 'metered' | 'demo';
  student_seats: number;
  teacher_accounts: number;
  pack_ids: string[];
  service_start_date: string;
  service_end_date: string;
  expire_at: string;
  watermark_text: string;
}

export interface HqVoucherModalState {
  org_id: string;
  points: number;
  tier_label: string;
  note: string;
}

export interface HqTeacherModalState {
  org_id: string;
  username: string;
  display_name: string;
  subject: string;
  phone: string;
  password: string;
}

export interface HqGrantPackModalState {
  pack: HqCoursePack;
  selectedOrgIds: string[];
}

export interface HqNewPackModalState {
  pack_id: string;
  name: string;
  pack_type: string;
  version: string;
  unit_count: number;
  grade_band: string;
  description: string;
}

export interface HqMfaModalState {
  mfaEnabled: boolean;
  secret?: string;
  otpauthUri?: string;
  code: string;
  password: string;
  busy: boolean;
}

export interface HqDeviceSecretModalState {
  school_name: string;
  server_serial: string;
  device_secret: string;
  title?: string;
}

export interface HqPasswordModalState {
  oldPassword: string;
  newPassword: string;
  confirmPassword: string;
  busy: boolean;
  error?: string | null;
}

export interface HqModalsProps {
  orgs: HqOrganization[];
  packs: HqCoursePack[];
  orgModal: HqOrgModalState | null;
  setOrgModal: React.Dispatch<React.SetStateAction<HqOrgModalState | null>>;
  licModal: HqLicModalState | null;
  setLicModal: React.Dispatch<React.SetStateAction<HqLicModalState | null>>;
  voucherModal: HqVoucherModalState | null;
  setVoucherModal: React.Dispatch<React.SetStateAction<HqVoucherModalState | null>>;
  teacherModal: HqTeacherModalState | null;
  setTeacherModal: React.Dispatch<React.SetStateAction<HqTeacherModalState | null>>;
  grantPackModal: HqGrantPackModalState | null;
  setGrantPackModal: React.Dispatch<React.SetStateAction<HqGrantPackModalState | null>>;
  newPackModal: HqNewPackModalState | null;
  setNewPackModal: React.Dispatch<React.SetStateAction<HqNewPackModalState | null>>;
  mfaModal: HqMfaModalState | null;
  setMfaModal: React.Dispatch<React.SetStateAction<HqMfaModalState | null>>;
  deviceSecretModal: HqDeviceSecretModalState | null;
  setDeviceSecretModal: React.Dispatch<React.SetStateAction<HqDeviceSecretModalState | null>>;
  passwordModal: HqPasswordModalState | null;
  setPasswordModal: React.Dispatch<React.SetStateAction<HqPasswordModalState | null>>;
  onPasswordChanged: () => void;
  showKeyModal: boolean;
  setShowKeyModal: (v: boolean) => void;
  pubKeyPem: string;
  setAdminUser: React.Dispatch<React.SetStateAction<HqStoredUser>>;
  refreshAll: () => Promise<void>;
  notify: (text: string, tone?: 'ok' | 'warn' | 'info') => void;
  onAuthErr?: (err: unknown) => boolean;
}

export const HqModals: React.FC<HqModalsProps> = ({
  orgs,
  packs,
  orgModal,
  setOrgModal,
  licModal,
  setLicModal,
  voucherModal,
  setVoucherModal,
  teacherModal,
  setTeacherModal,
  grantPackModal,
  setGrantPackModal,
  newPackModal,
  setNewPackModal,
  mfaModal,
  setMfaModal,
  deviceSecretModal,
  setDeviceSecretModal,
  passwordModal,
  setPasswordModal,
  onPasswordChanged,
  showKeyModal,
  setShowKeyModal,
  pubKeyPem,
  setAdminUser,
  refreshAll,
  notify,
  onAuthErr,
}) => (
  <>
      {/* ================= 弹窗：新建/编辑合作单位 ================= */}
      {orgModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">
                {orgModal.mode === 'create' ? '新建合作单位 / 学校档案' : '编辑单位档案'}
              </h3>
              <button type="button" onClick={() => setOrgModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="font-bold text-[#334155]">学校 / 单位名称 *</label>
                <input
                  value={orgModal.school_name}
                  onChange={(e) => setOrgModal({ ...orgModal, school_name: e.target.value })}
                  placeholder="例如：珠海市香洲区第十小学"
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">单位类型</label>
                <select
                  value={orgModal.org_type}
                  onChange={(e) => setOrgModal({ ...orgModal, org_type: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                >
                  <option value="primary_school">小学</option>
                  <option value="secondary_school">初高中</option>
                  <option value="vocational">职教 / 技校</option>
                  <option value="study_center">研学 / 科创中心</option>
                  <option value="bureau">区县教育局</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-bold text-[#334155]">所属地区（省 / 市 / 区县）*</label>
                <ChinaRegionSelect
                  value={orgModal.region}
                  onChange={(r) => setOrgModal({ ...orgModal, region: r })}
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">教学场地</label>
                <input
                  value={orgModal.venue_name}
                  onChange={(e) => setOrgModal({ ...orgModal, venue_name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">服务器硬件序列号（留空自动生成）</label>
                <input
                  value={orgModal.server_serial}
                  onChange={(e) => setOrgModal({ ...orgModal, server_serial: e.target.value })}
                  placeholder="YQSRV-XXXX-XXXX"
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">校方负责人</label>
                <input
                  value={orgModal.contact_name}
                  onChange={(e) => setOrgModal({ ...orgModal, contact_name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">联系电话</label>
                <input
                  value={orgModal.contact_phone}
                  onChange={(e) => setOrgModal({ ...orgModal, contact_phone: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-bold text-[#334155]">备注说明</label>
                <input
                  value={orgModal.notes}
                  onChange={(e) => setOrgModal({ ...orgModal, notes: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setOrgModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    if (orgModal.mode === 'create') {
                      const created = await hqRequest<{
                        organization?: { school_name?: string; server_serial?: string };
                        device_secret?: string;
                      }>('/orgs', { method: 'POST', body: orgModal });
                      notify(`已创建单位「${orgModal.school_name}」`);
                      if (created.device_secret) {
                        setDeviceSecretModal({
                          school_name: created.organization?.school_name || orgModal.school_name,
                          server_serial: created.organization?.server_serial || orgModal.server_serial,
                          device_secret: created.device_secret,
                          title: '新建单位设备防伪密钥（仅展示一次）',
                        });
                      }
                    } else {
                      await hqRequest(`/orgs/${orgModal.orgId}`, { method: 'PUT', body: orgModal });
                      notify(`已更新单位「${orgModal.school_name}」`);
                    }
                    setOrgModal(null);
                    await refreshAll();
                  } catch (err) {
                    if (!onAuthErr?.(err)) {
                      notify(err instanceof Error ? err.message : '保存失败', 'warn');
                    }
                  }
                }}
                className="yq-btn-primary"
              >
                保存单位档案
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：签发 / 续期多单位授权 ================= */}
      {licModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-xl rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">
                {licModal.mode === 'issue' ? '签发授权' : `续期 / 扩容授权 ${licModal.license_id}`}
              </h3>
              <button type="button" onClick={() => setLicModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="font-bold text-[#334155]">授权目标单位</label>
                <select
                  disabled={licModal.mode === 'renew'}
                  value={licModal.org_id}
                  onChange={(e) => setLicModal({ ...licModal, org_id: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-semibold outline-none disabled:opacity-60"
                >
                  {orgs.map((o) => (
                    <option key={o.org_id} value={o.org_id}>
                      {o.school_name}（{o.server_serial}）
                    </option>
                  ))}
                </select>
              </div>
              {licModal.mode === 'issue' && (
                <div className="sm:col-span-2">
                  <label className="font-bold text-[#334155]">商业授权模式</label>
                  <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {(
                      [
                        ['perpetual', 'EDU-H1 买断'],
                        ['subscription', 'EDU-S1 年租'],
                        ['metered', 'EDU-Y1 计次'],
                        ['demo', 'DEMO-KIT 试点'],
                      ] as const
                    ).map(([t, label]) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() =>
                          setLicModal({
                            ...licModal,
                            license_type: t,
                            expire_at: t === 'perpetual' ? '' : licModal.service_end_date,
                          })
                        }
                        className={`rounded-xl border px-2.5 py-2 text-xs font-bold cursor-pointer ${
                          licModal.license_type === t
                            ? 'border-[#0E3386] bg-[#0E3386] text-white'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <label className="font-bold text-[#334155]">学生席位并发上限</label>
                <input
                  type="number"
                  min={10}
                  max={200}
                  value={licModal.student_seats}
                  onChange={(e) => setLicModal({ ...licModal, student_seats: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono font-bold outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">教师账号数上限</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={licModal.teacher_accounts}
                  onChange={(e) => setLicModal({ ...licModal, teacher_accounts: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono font-bold outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">年度维保服务截止日</label>
                <input
                  type="date"
                  value={licModal.service_end_date}
                  onChange={(e) => setLicModal({ ...licModal, service_end_date: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">授权到期日（买断留空为永久）</label>
                <input
                  type="date"
                  value={licModal.expire_at}
                  onChange={(e) => setLicModal({ ...licModal, expire_at: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none"
                />
              </div>
              {licModal.license_type === 'demo' && (
                <div className="sm:col-span-2">
                  <label className="font-bold text-[#334155]">试点防去水印文字</label>
                  <input
                    value={licModal.watermark_text}
                    onChange={(e) => setLicModal({ ...licModal, watermark_text: e.target.value })}
                    placeholder="例如：元企具身 · 试点专用"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  />
                </div>
              )}
              <div className="sm:col-span-2">
                <label className="font-bold text-[#334155]">勾选开通课程包</label>
                <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                  {packs.map((p) => {
                    const checked = licModal.pack_ids.includes(p.pack_id);
                    return (
                      <label
                        key={p.pack_id}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold cursor-pointer ${
                          checked ? 'border-[#0E3386] bg-[#EAEFFA]/60 text-[#0E3386]' : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const next = checked
                              ? licModal.pack_ids.filter((id) => id !== p.pack_id)
                              : [...licModal.pack_ids, p.pack_id];
                            setLicModal({ ...licModal, pack_ids: next.length ? next : ['base_v2'] });
                          }}
                          className="accent-[#0E3386]"
                        />
                        <span className="truncate">{p.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setLicModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    if (licModal.mode === 'issue') {
                      await hqRequest('/licenses', { method: 'POST', body: licModal });
                      notify('新授权已通过数字签名签发并实时生效');
                    } else {
                      await hqRequest(`/licenses/${licModal.license_id}`, { method: 'PUT', body: licModal });
                      notify('授权已续期/调整并自动重新签名');
                    }
                    setLicModal(null);
                    await refreshAll();
                  } catch (err) {
                    if (!onAuthErr?.(err)) {
                      notify(err instanceof Error ? err.message : '操作失败', 'warn');
                    }
                  }
                }}
                className="yq-btn-primary"
              >
                {licModal.mode === 'issue' ? '确认签发授权' : '保存并重签'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：签发点卡 ================= */}
      {voucherModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">签发 / 充值计次点卡</h3>
              <button type="button" onClick={() => setVoucherModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div>
                <label className="font-bold text-[#334155]">目标学校 / 研学中心</label>
                <select
                  value={voucherModal.org_id}
                  onChange={(e) => setVoucherModal({ ...voucherModal, org_id: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-semibold outline-none"
                >
                  {orgs.map((o) => (
                    <option key={o.org_id} value={o.org_id}>{o.school_name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold text-[#334155]">充值点数</label>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={voucherModal.points}
                  onChange={(e) => setVoucherModal({ ...voucherModal, points: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono font-bold outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">点卡批次名称</label>
                <input
                  value={voucherModal.tier_label}
                  onChange={(e) => setVoucherModal({ ...voucherModal, tier_label: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">备注</label>
                <input
                  value={voucherModal.note}
                  onChange={(e) => setVoucherModal({ ...voucherModal, note: e.target.value })}
                  placeholder="例如：2027 春季 430 课后服务增购"
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setVoucherModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await hqRequest('/vouchers/issue', { method: 'POST', body: voucherModal });
                    setVoucherModal(null);
                    await refreshAll();
                    notify(`已成功充值 +${voucherModal.points} 点并生成签名点卡`);
                  } catch (err) {
                    if (!onAuthErr?.(err)) {
                      notify(err instanceof Error ? err.message : '签发失败', 'warn');
                    }
                  }
                }}
                className="yq-btn-primary"
              >
                确认签发并入账
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：新建各校教师账号 ================= */}
      {teacherModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">为合作学校新建教师账号</h3>
              <button type="button" onClick={() => setTeacherModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div>
                <label className="font-bold text-[#334155]">所属学校</label>
                <select
                  value={teacherModal.org_id}
                  onChange={(e) => setTeacherModal({ ...teacherModal, org_id: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-semibold outline-none"
                >
                  {orgs.map((o) => (
                    <option key={o.org_id} value={o.org_id}>
                      {o.school_name}（已用 {o.active_teachers}/{o.current_license?.teacher_accounts ?? 5}）
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#334155]">登录账号 *</label>
                  <input
                    value={teacherModal.username}
                    onChange={(e) => setTeacherModal({ ...teacherModal, username: e.target.value })}
                    placeholder="如 zhang_t"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#334155]">教师姓名 *</label>
                  <input
                    value={teacherModal.display_name}
                    onChange={(e) => setTeacherModal({ ...teacherModal, display_name: e.target.value })}
                    placeholder="如 张老师"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#334155]">任教学科</label>
                  <input
                    value={teacherModal.subject}
                    onChange={(e) => setTeacherModal({ ...teacherModal, subject: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#334155]">初始密码（≥6位）*</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={teacherModal.password}
                    onChange={(e) => setTeacherModal({ ...teacherModal, password: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  />
                </div>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setTeacherModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await hqRequest('/teachers', { method: 'POST', body: teacherModal });
                    setTeacherModal(null);
                    await refreshAll();
                    notify(`已创建教师账号 ${teacherModal.username}`);
                  } catch (err) {
                    if (!onAuthErr?.(err)) {
                      notify(err instanceof Error ? err.message : '创建失败', 'warn');
                    }
                  }
                }}
                className="yq-btn-primary"
              >
                确认开户
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：课程包批量授权给学校 ================= */}
      {grantPackModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">批量授权课程包</h3>
              <button type="button" onClick={() => setGrantPackModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[#475569]">
              将「<strong>{grantPackModal.pack.name}</strong>」追加授权给选定学校，系统将自动重签各校授权凭证。
            </p>
            <div className="mt-4 max-h-[260px] space-y-2 overflow-y-auto">
              {orgs.map((o) => {
                const already = grantPackModal.pack.granted_org_ids.includes(o.org_id);
                const checked = grantPackModal.selectedOrgIds.includes(o.org_id);
                return (
                  <label
                    key={o.org_id}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-semibold ${
                      already ? 'border-[#B6DFC7] bg-[#E9F5EE]/50 text-[#1D5C3B]' : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] cursor-pointer'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={already}
                        checked={already || checked}
                        onChange={() => {
                          const next = checked
                            ? grantPackModal.selectedOrgIds.filter((id) => id !== o.org_id)
                            : [...grantPackModal.selectedOrgIds, o.org_id];
                          setGrantPackModal({ ...grantPackModal, selectedOrgIds: next });
                        }}
                        className="accent-[#0E3386]"
                      />
                      {o.school_name}
                    </span>
                    <span className="text-[11px]">{already ? '已开通' : o.current_license?.sku ?? '未授权'}</span>
                  </label>
                );
              })}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setGrantPackModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                disabled={grantPackModal.selectedOrgIds.length === 0}
                onClick={async () => {
                  try {
                    const r = await hqRequest<{ message: string }>(`/packs/${grantPackModal.pack.pack_id}/grant`, {
                      method: 'POST',
                      body: { org_ids: grantPackModal.selectedOrgIds },
                    });
                    setGrantPackModal(null);
                    await refreshAll();
                    notify(r.message);
                  } catch (err) {
                    if (!onAuthErr?.(err)) {
                      notify(err instanceof Error ? err.message : '授权失败', 'warn');
                    }
                  }
                }}
                className="yq-btn-primary"
              >
                确认下发授权 ({grantPackModal.selectedOrgIds.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：发布新课程包 ================= */}
      {newPackModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">发布新课程包</h3>
              <button type="button" onClick={() => setNewPackModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#334155]">课程包编号 *</label>
                  <input
                    value={newPackModal.pack_id}
                    onChange={(e) => setNewPackModal({ ...newPackModal, pack_id: e.target.value })}
                    placeholder="如 competition_2027"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#334155]">版本号 *</label>
                  <input
                    value={newPackModal.version}
                    onChange={(e) => setNewPackModal({ ...newPackModal, version: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="font-bold text-[#334155]">课程包名称 *</label>
                <input
                  value={newPackModal.name}
                  onChange={(e) => setNewPackModal({ ...newPackModal, name: e.target.value })}
                  placeholder="例如：2027 省赛具身智能集训专题包"
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#334155]">类别</label>
                  <select
                    value={newPackModal.pack_type}
                    onChange={(e) => setNewPackModal({ ...newPackModal, pack_type: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  >
                    <option value="expansion">拓展包</option>
                    <option value="virtual_lab">中学虚拟实验</option>
                    <option value="custom">校本定制</option>
                    <option value="base">基础包</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-[#334155]">单元数量</label>
                  <input
                    type="number"
                    min={1}
                    value={newPackModal.unit_count}
                    onChange={(e) => setNewPackModal({ ...newPackModal, unit_count: Number(e.target.value) })}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="font-bold text-[#334155]">课程包说明</label>
                <textarea
                  rows={2}
                  value={newPackModal.description}
                  onChange={(e) => setNewPackModal({ ...newPackModal, description: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 outline-none"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setNewPackModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await hqRequest('/packs', { method: 'POST', body: newPackModal });
                    setNewPackModal(null);
                    await refreshAll();
                    notify(`已发布课程包「${newPackModal.name}」`);
                  } catch (err) {
                    if (!onAuthErr?.(err)) {
                      notify(err instanceof Error ? err.message : '发布失败', 'warn');
                    }
                  }
                }}
                className="yq-btn-primary"
              >
                发布课程包
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：TOTP 双因素认证设置 ================= */}
      {mfaModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">账号安全 · TOTP 双因素认证</h3>
              <button type="button" onClick={() => setMfaModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs">
              <span className="font-bold text-[#475569]">当前状态：</span>
              <span className={mfaModal.mfaEnabled ? 'font-black text-[#1D5C3B]' : 'font-black text-[#9A5B13]'}>
                {mfaModal.mfaEnabled ? '已启用双因素动态口令保护' : '未启用（建议超级管理员开启）'}
              </span>
            </div>

            {!mfaModal.mfaEnabled ? (
              <div className="mt-4 space-y-3 text-xs">
                {!mfaModal.secret ? (
                  <button
                    type="button"
                    disabled={mfaModal.busy}
                    onClick={async () => {
                      setMfaModal((s) => (s ? { ...s, busy: true } : s));
                      try {
                        const res = await hqRequest<{ secret: string; otpauth_uri: string }>('/auth/mfa/setup', { method: 'POST' });
                        setMfaModal((s) => (s ? { ...s, secret: res.secret, otpauthUri: res.otpauth_uri, busy: false } : s));
                      } catch (err) {
                        if (!onAuthErr?.(err)) {
                          notify(err instanceof Error ? err.message : '初始化密钥失败', 'warn');
                        }
                        setMfaModal((s) => (s ? { ...s, busy: false } : s));
                      }
                    }}
                    className="yq-btn-primary w-full"
                  >
                    生成绑定密钥（兼容 Google / 微软 / 钉钉认证器）
                  </button>
                ) : (
                  <>
                    <div className="rounded-xl border border-[#C5D6F5] bg-[#EAEFFA]/60 p-3">
                      <div className="font-bold text-[#0E3386]">1. 在手机认证器中手动添加以下 Base32 密钥</div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-2 font-mono text-xs font-black text-[#0F172A] ring-1 ring-[#E2E8F0]">
                        <span className="break-all select-all">{mfaModal.secret}</span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(mfaModal.secret ?? '');
                            notify('已复制 MFA 绑定密钥');
                          }}
                          className="shrink-0 rounded-md p-1 text-[#0E3386] hover:bg-[#EAEFFA] cursor-pointer"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="font-bold text-[#334155]">2. 输入认证器显示的 6 位动态口令确认绑定</label>
                      <input
                        value={mfaModal.code}
                        onChange={(e) => setMfaModal((s) => (s ? { ...s, code: e.target.value.replace(/\D/g, '').slice(0, 6) } : s))}
                        placeholder="请输入 6 位数字"
                        inputMode="numeric"
                        className="mt-1.5 h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-base tracking-[0.25em] font-bold outline-none focus:border-[#0E3386] focus:bg-white"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={mfaModal.busy || mfaModal.code.length !== 6}
                      onClick={async () => {
                        setMfaModal((s) => (s ? { ...s, busy: true } : s));
                        try {
                          await hqRequest('/auth/mfa/enable', {
                            method: 'POST',
                            body: { secret: mfaModal.secret, code: mfaModal.code },
                          });
                          setAdminUser((u) => {
                            const next = { ...u, mfa_enabled: true };
                            updateHqStoredUser(next);
                            return next;
                          });
                          setMfaModal(null);
                          notify('双因素认证已正式开启');
                        } catch (err) {
                          if (!onAuthErr?.(err)) {
                            notify(err instanceof Error ? err.message : '口令核验失败', 'warn');
                          }
                          setMfaModal((s) => (s ? { ...s, busy: false } : s));
                        }
                      }}
                      className="yq-btn-primary w-full disabled:opacity-50"
                    >
                      校验并开启双因素认证
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <label className="font-bold text-[#334155]">当前登录密码</label>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={mfaModal.password}
                    onChange={(e) => setMfaModal((s) => (s ? { ...s, password: e.target.value } : s))}
                    placeholder="请输入当前账号密码"
                    className="mt-1 h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 outline-none focus:border-[#0E3386] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#334155]">6 位动态口令</label>
                  <input
                    value={mfaModal.code}
                    onChange={(e) => setMfaModal((s) => (s ? { ...s, code: e.target.value.replace(/\D/g, '').slice(0, 6) } : s))}
                    placeholder="请输入认证器 6 位数字"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    className="mt-1 h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-base tracking-[0.25em] font-bold outline-none focus:border-[#0E3386] focus:bg-white"
                  />
                </div>
                <button
                  type="button"
                  disabled={mfaModal.busy || !mfaModal.password || mfaModal.code.length !== 6}
                  onClick={async () => {
                    setMfaModal((s) => (s ? { ...s, busy: true } : s));
                    try {
                      await hqRequest('/auth/mfa/disable', {
                        method: 'POST',
                        body: { password: mfaModal.password, code: mfaModal.code },
                      });
                      setAdminUser((u) => {
                        const next = { ...u, mfa_enabled: false };
                        updateHqStoredUser(next);
                        return next;
                      });
                      setMfaModal(null);
                      notify('已关闭当前账号双因素认证', 'info');
                    } catch (err) {
                      if (!onAuthErr?.(err)) {
                        notify(err instanceof Error ? err.message : '关闭失败', 'warn');
                      }
                      setMfaModal((s) => (s ? { ...s, busy: false } : s));
                    }
                  }}
                  className="yq-btn-danger w-full disabled:opacity-50"
                >
                  验证并关闭双因素认证
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= 弹窗：一次性展示与复制校端设备防伪密钥 ================= */}
      {deviceSecretModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAEFFA] text-[#0E3386]">
                  <KeyRound className="h-4.5 w-4.5" />
                </span>
                <h3 className="text-lg font-black text-[#0F172A]">
                  {deviceSecretModal.title || '设备防伪密钥（仅此一次明文展示）'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeviceSecretModal(null)}
                className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer"
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-2xl border border-[#F4C4AC] bg-[#FFF8F3] p-3.5 text-xs font-semibold leading-relaxed text-[#9A3412]">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EA5B18]" />
                <span>
                  请妥善保存并在校端管理后台「授权与云端配置」中粘贴此密钥以开启严格防伪认证与教师名册同步，关闭后不再明文展示
                </span>
              </div>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="grid gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 sm:grid-cols-2">
                <div>
                  <div className="font-bold text-[#64748B]">合作单位 / 学校</div>
                  <div className="mt-0.5 font-black text-[#0F172A]">{deviceSecretModal.school_name}</div>
                </div>
                <div>
                  <div className="font-bold text-[#64748B]">服务器序列号</div>
                  <div className="mt-0.5 font-mono font-black text-[#0E3386] select-all">
                    {deviceSecretModal.server_serial}
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1.5 font-bold text-[#334155]">设备 HMAC 防伪密钥（device_secret）</div>
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#C5D6F5] bg-[#F5F8FF] px-3.5 py-2.5">
                  <code className="min-w-0 break-all font-mono text-xs font-black text-[#0F172A] select-all">
                    {deviceSecretModal.device_secret}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(deviceSecretModal.device_secret);
                      notify('已复制设备防伪密钥，请粘贴到校端管理后台「授权与云端配置」');
                    }}
                    className="yq-btn-primary yq-btn-sm shrink-0 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    一键复制
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const bundle = [
                    `【YQ Arena 校端云控绑定实施信息】`,
                    `学校/单位：${deviceSecretModal.school_name}`,
                    `设备序列号：${deviceSecretModal.server_serial}`,
                    `总部 API 地址：${window.location.origin}/master/api/v1`,
                    `设备防伪密钥：${deviceSecretModal.device_secret}`,
                    `配置路径：校端管理后台 → 授权与云端配置 → 粘贴设备防重放密钥 → 保存并测试连通`,
                  ].join('\n');
                  void navigator.clipboard?.writeText(bundle);
                  notify('已复制完整实施交付包（含总部地址、序列号与密钥），可直接发给学校实施人员');
                }}
                className="yq-btn-secondary cursor-pointer"
              >
                <Copy className="h-4 w-4" />
                复制完整实施交付包
              </button>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(deviceSecretModal.device_secret);
                  notify('已复制设备防伪密钥');
                }}
                className="yq-btn-secondary cursor-pointer"
              >
                <Copy className="h-4 w-4" />
                仅复制密钥
              </button>
              <button
                type="button"
                onClick={() => setDeviceSecretModal(null)}
                className="yq-btn-primary cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4" />
                我已保存，关闭窗口
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：管理员主动修改密码 ================= */}
      {passwordModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="h-4.5 w-4.5 text-[#0E3386]" />
                <h3 className="text-lg font-black text-[#0F172A]">修改管理员密码</h3>
              </div>
              <button
                type="button"
                disabled={passwordModal.busy}
                onClick={() => setPasswordModal(null)}
                className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer"
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-[#64748B]">
              修改成功后将立即注销当前账号全部在线会话，需使用新密码重新登录。生产环境要求新密码至少 12 位。
            </p>
            <form
              className="mt-4 space-y-3 text-sm"
              onSubmit={async (e) => {
                e.preventDefault();
                if (passwordModal.busy) return;
                if (!passwordModal.oldPassword) {
                  setPasswordModal((s) => (s ? { ...s, error: '请输入当前密码' } : s));
                  return;
                }
                if (passwordModal.newPassword.length < 6) {
                  setPasswordModal((s) => (s ? { ...s, error: '新密码长度不足（生产模式要求至少 12 位）' } : s));
                  return;
                }
                if (passwordModal.newPassword === passwordModal.oldPassword) {
                  setPasswordModal((s) => (s ? { ...s, error: '新密码不能与当前密码相同' } : s));
                  return;
                }
                if (passwordModal.newPassword !== passwordModal.confirmPassword) {
                  setPasswordModal((s) => (s ? { ...s, error: '两次输入的新密码不一致' } : s));
                  return;
                }
                setPasswordModal((s) => (s ? { ...s, busy: true, error: null } : s));
                try {
                  await hqRequest('/auth/change-password', {
                    method: 'POST',
                    body: {
                      old_password: passwordModal.oldPassword,
                      new_password: passwordModal.newPassword,
                    },
                  });
                  setPasswordModal(null);
                  onPasswordChanged();
                } catch (err) {
                  const isWrongPassword =
                    err instanceof HqApiError &&
                    (err.code === 'INVALID_CURRENT_PASSWORD' || err.status === 400);
                  if (!isWrongPassword && onAuthErr?.(err)) {
                    setPasswordModal(null);
                    return;
                  }
                  setPasswordModal((s) =>
                    s ? { ...s, busy: false, error: err instanceof Error ? err.message : '修改密码失败' } : s,
                  );
                }
              }}
            >
              <div>
                <label className="text-xs font-bold text-[#334155]">当前密码 *</label>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={passwordModal.oldPassword}
                  onChange={(e) => setPasswordModal((s) => (s ? { ...s, oldPassword: e.target.value, error: null } : s))}
                  placeholder="请输入当前登录密码"
                  className="mt-1 h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
                  required
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#334155]">新密码（建议 ≥12 位）*</label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={passwordModal.newPassword}
                  onChange={(e) => setPasswordModal((s) => (s ? { ...s, newPassword: e.target.value, error: null } : s))}
                  placeholder="至少 12 位强密码（含字母、数字与符号）"
                  className="mt-1 h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
                  required
                />
                {passwordModal.newPassword.length > 0 && passwordModal.newPassword.length < 12 && (
                  <div className="mt-1 text-[11px] font-semibold text-[#9A5B13]">
                    提示：生产环境要求新密码至少 12 位（当前 {passwordModal.newPassword.length} 位）
                  </div>
                )}
              </div>
              <div>
                <label className="text-xs font-bold text-[#334155]">确认新密码 *</label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={passwordModal.confirmPassword}
                  onChange={(e) => setPasswordModal((s) => (s ? { ...s, confirmPassword: e.target.value, error: null } : s))}
                  placeholder="请再次输入新密码"
                  className="mt-1 h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
                  required
                />
              </div>
              {passwordModal.error && (
                <div role="alert" className="rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3 py-2 text-xs font-bold text-[#B91C1C]">
                  {passwordModal.error}
                </div>
              )}
              <div className="mt-5 flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={passwordModal.busy}
                  onClick={() => setPasswordModal(null)}
                  className="yq-btn-secondary cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={passwordModal.busy}
                  className="yq-btn-primary disabled:opacity-50 cursor-pointer"
                >
                  {passwordModal.busy ? '提交中…' : '确认修改密码'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= 弹窗：总部安全验签公钥 ================= */}
      {showKeyModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">验签公钥</h3>
              <button type="button" onClick={() => setShowKeyModal(false)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="mt-3 overflow-x-auto rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-xs text-[#0F172A] select-all">
              {pubKeyPem}
            </pre>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(pubKeyPem);
                  notify('已复制总部验签公钥');
                }}
                className="yq-btn-primary"
              >
                <Copy className="h-4 w-4" />
                复制公钥
              </button>
            </div>
          </div>
        </div>
      )}

  </>
);
