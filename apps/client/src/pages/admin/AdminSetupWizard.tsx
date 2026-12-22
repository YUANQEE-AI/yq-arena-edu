import React, { useRef } from 'react';
import { Copy, Upload } from 'lucide-react';
import { AppTopBar } from '../../components/AppChrome';
import { apiRequest, setAuthToken } from '../../api/client';
import type { AdminBanner } from './admin-types';

export interface AdminSetupWizardProps {
  onGoHome: () => void;
  demoMode: boolean;
  discoveredSerial: string;
  localFirstRunOtp: string | null;
  wizOtp: string;
  setWizOtp: (v: string) => void;
  wizNewPass: string;
  setWizNewPass: (v: string) => void;
  wizSchool: string;
  setWizSchool: (v: string) => void;
  wizVenue: string;
  setWizVenue: (v: string) => void;
  wizNet: string;
  setWizNet: (v: string) => void;
  wizLicText: string;
  setWizLicText: (v: string) => void;
  banner: AdminBanner | null;
  flash: (text: string, tone?: 'ok' | 'err' | 'warn') => void;
  setWizardMode: (v: boolean) => void;
  setAuthed: (v: boolean) => void;
}

export const AdminSetupWizard: React.FC<AdminSetupWizardProps> = ({
  onGoHome,
  demoMode,
  discoveredSerial,
  localFirstRunOtp,
  wizOtp,
  setWizOtp,
  wizNewPass,
  setWizNewPass,
  wizSchool,
  setWizSchool,
  wizVenue,
  setWizVenue,
  wizNet,
  setWizNet,
  wizLicText,
  setWizLicText,
  banner,
  flash,
  setWizardMode,
  setAuthed,
}) => {
  const wizLicFileRef = useRef<HTMLInputElement | null>(null);
    return (
      <div className="flex min-h-screen flex-col yq-page-canvas">
        <AppTopBar roleLabel="管理员 · 首次设置向导" onGoHome={onGoHome} />
        <div className="flex flex-1 items-center justify-center px-5 py-8 sm:px-8">
          <div className="grid w-full max-w-5xl overflow-hidden rounded-[34px] border border-[#E2E8F0] bg-white yq-auth-shell md:min-h-[560px] md:grid-cols-[0.92fr_1.15fr]">
            {/* 左：品牌语境区（与登录页同源天光 + 网格大气层） */}
            <div className="yq-login-vista relative hidden flex-col overflow-hidden p-10 md:flex md:border-r md:border-[#E2E8F0]/50 lg:p-12">
              <img
                src={`${import.meta.env.BASE_URL}logo.png`}
                alt="元企科技"
                className="relative z-10 h-8 w-fit object-contain"
              />
              <div className="relative z-10 my-auto py-8">
                <h1 className="text-[32px] font-black leading-[1.18] tracking-tight text-[#0F172A] lg:text-[36px]">
                  校内服务器
                  <br />
                  首次设置向导
                </h1>
                <p className="mt-3.5 max-w-[34ch] text-[13px] leading-relaxed text-[#475569]">
                  新机通电接网后，请输入随箱初始密码（或当前管理员密码），填好学校场地信息并导入授权文件，三分钟即可开机上课。
                </p>
              </div>
            </div>

            {/* 右：设置表单区 */}
            <div className="flex flex-col justify-center p-7 sm:p-10">
              <div className="mb-5 md:hidden">
                <img src={`${import.meta.env.BASE_URL}logo.png`} alt="元企科技" className="h-7 object-contain" />
                <h1 className="mt-3 text-2xl font-black text-[#0F172A]">校内服务器首次设置向导</h1>
                <p className="mt-1 text-sm text-[#475569]">
                  请输入随箱初始密码，设置学校场地信息并导入授权文件。
                </p>
              </div>
              <div className="space-y-3 text-sm">
                {discoveredSerial && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#64748B]">本机设备序列号（用于向元企科技申请专属授权）</div>
                      <div className="font-mono text-sm font-black tracking-wide text-[#0F172A] select-all">
                        {discoveredSerial}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(discoveredSerial);
                        flash(`已复制设备序列号：${discoveredSerial}`, 'ok');
                      }}
                      className="yq-btn-secondary yq-btn-sm shrink-0 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制
                    </button>
                  </div>
                )}
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-bold text-[#334155]">初始密码（或当前管理员密码）</label>
                    {localFirstRunOtp && (
                      <button
                        type="button"
                        onClick={() => {
                          setWizOtp(localFirstRunOtp);
                          flash('已读取本机一次性初始化密码，激活完成后该凭据文件将自动销毁', 'ok');
                        }}
                        className="text-xs font-bold text-[#0E3386] hover:text-[#EA5B18] cursor-pointer"
                      >
                        读取本机初始密码
                      </button>
                    )}
                  </div>
                  <input
                    value={wizOtp}
                    onChange={(e) => setWizOtp(e.target.value)}
                    placeholder="请输入一次性初始密码（例如 YQ-XXXX-XXXX）"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 font-mono outline-none focus:border-[#0E3386] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#334155]">
                    设置新管理员密码（{demoMode ? '至少 6 位' : '至少 8 位，且不能与初始密码相同'}）
                  </label>
                  <input
                    type="password"
                    value={wizNewPass}
                    onChange={(e) => setWizNewPass(e.target.value)}
                    placeholder="请输入新的管理员登录密码"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-[#334155]">学校名称</label>
                    <input
                      value={wizSchool}
                      onChange={(e) => setWizSchool(e.target.value)}
                      placeholder="例如 某某实验小学"
                      className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-[#334155]">教学场地</label>
                    <input
                      value={wizVenue}
                      onChange={(e) => setWizVenue(e.target.value)}
                      placeholder="例如 信息科技教室 1"
                      className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="font-bold text-[#334155]">局域网访问地址</label>
                  <input value={wizNet} onChange={(e) => setWizNet(e.target.value)} className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 outline-none focus:border-[#0E3386] focus:bg-white" />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-bold text-[#334155]">离线授权文件（可选，留空可先进入管理台凭本机序列号在线申请许可）</label>
                    <input
                      ref={wizLicFileRef}
                      type="file"
                      accept=".json,.yqlic"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        void f.text().then((txt) => {
                          setWizLicText(txt);
                          try {
                            const parsed = JSON.parse(txt) as { payload?: { school_name?: string; venue_name?: string } };
                            if (parsed.payload?.school_name && !wizSchool.trim()) {
                              setWizSchool(parsed.payload.school_name);
                            }
                            if (parsed.payload?.venue_name) {
                              setWizVenue(parsed.payload.venue_name);
                            }
                          } catch {
                            // let server validate JSON
                          }
                          flash(`已加载授权文件：${f.name}`, 'ok');
                        });
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => wizLicFileRef.current?.click()}
                      className="inline-flex items-center gap-1 text-xs font-bold text-[#0E3386] hover:text-[#EA5B18] cursor-pointer"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      选择本地授权文件
                    </button>
                  </div>
                  <textarea rows={3} value={wizLicText} onChange={(e) => setWizLicText(e.target.value)} placeholder="可选：留空直接完成设置，随后在管理台「授权」页凭本机序列号在线向总管理后台申请许可；也可在此选择离线授权文件" className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 font-mono text-xs outline-none focus:border-[#0E3386] focus:bg-white" />
                </div>
                {banner && (
                  <div className={`rounded-xl px-3.5 py-2 text-xs font-bold ${banner.tone === 'err' ? 'bg-[#FEECEB] text-[#B91C1C]' : 'bg-[#E9F5EE] text-[#1D5C3B]'}`}>
                    {banner.text}
                  </div>
                )}
                <div className="yq-btn-group flex gap-2 pt-2">
                  <button type="button" onClick={() => setWizardMode(false)} className="yq-btn-secondary rounded-xl px-4 py-2.5 font-semibold cursor-pointer">
                    返回
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const license_json = wizLicText.trim() ? JSON.parse(wizLicText) : undefined;
                        const r = await apiRequest<{ token: string; master_key_fingerprint: string }>('/api/v1/admin/setup-wizard', {
                          method: 'POST',
                          body: {
                            initial_password: wizOtp,
                            new_admin_password: wizNewPass,
                            school_name: wizSchool,
                            venue_name: wizVenue,
                            network_address: wizNet,
                            license_json,
                          },
                        });
                        setAuthToken('admin', r.token);
                        setAuthed(true);
                        setWizardMode(false);
                        window.dispatchEvent(new Event('yq:license-updated'));
                        flash('首次设置已完成！建议立即前往「备份与恢复」导出主密钥备份并妥善保管。', 'ok');
                      } catch (err) {
                        flash(err instanceof Error ? err.message : '设置失败', 'err');
                      }
                    }}
                    className="yq-btn-primary flex-1 rounded-xl py-2.5 font-bold cursor-pointer"
                  >
                    完成首次设置并进入管理台
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
};
