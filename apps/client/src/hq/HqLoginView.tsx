import React, { useId } from 'react';
import { CheckCircle2, Eye, EyeOff, Globe, Lock, Smartphone, User } from 'lucide-react';
import { AppTopBar } from '../components/AppChrome';

export interface HqLoginViewProps {
  loginUser: string;
  setLoginUser: (v: string) => void;
  loginPass: string;
  setLoginPass: (v: string) => void;
  loginTotp: string;
  setLoginTotp: (v: string) => void;
  mfaChallenge: boolean;
  showPass: boolean;
  setShowPass: React.Dispatch<React.SetStateAction<boolean>>;
  loginErr: string | null;
  loginNotice?: string | null;
  loggingIn: boolean;
  onSubmit: (e: React.FormEvent) => void;
}

export const HqLoginView: React.FC<HqLoginViewProps> = ({
  loginUser,
  setLoginUser,
  loginPass,
  setLoginPass,
  loginTotp,
  setLoginTotp,
  mfaChallenge,
  showPass,
  setShowPass,
  loginErr,
  loginNotice,
  loggingIn,
  onSubmit: handleLogin,
}) => {
  const formId = useId();
  const userId = `${formId}-user`;
  const passId = `${formId}-pass`;
  const totpId = `${formId}-totp`;
  const errId = `${formId}-err`;

  return (
      <div className="relative flex min-h-screen flex-col overflow-hidden yq-page-canvas">
        <AppTopBar
          roleLabel="总管理端"
          connectedLabel="服务在线"
          disconnectedLabel="连接中"
        />
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          <div className="absolute -left-24 bottom-[-80px] h-[440px] w-[440px] rounded-full bg-[radial-gradient(circle,rgba(96,165,250,0.14)_0%,transparent_72%)] blur-3xl" />
          <div className="absolute -right-24 top-8 h-[420px] w-[420px] rounded-full bg-[radial-gradient(circle,rgba(251,146,60,0.12)_0%,transparent_72%)] blur-3xl" />
        </div>

        <div className="relative z-10 flex flex-1 items-center justify-center px-5 py-8 sm:px-8">
          <div className="yq-auth-shell grid w-full max-w-[960px] overflow-hidden rounded-[28px] border border-[#E2E8F0] bg-white md:min-h-[540px] md:grid-cols-[1.18fr_1fr]">
            {/* 左：总部多单位云端授权视窗 */}
            <div className="yq-login-vista relative hidden flex-col justify-between overflow-hidden p-8 md:flex md:border-r md:border-[#E2E8F0]/80 lg:p-10">
              <div className="relative z-10 flex items-center justify-between">
                <img src={`${import.meta.env.BASE_URL}logo.png`} alt="元企科技" width={1892} height={546} decoding="async" className="h-8 w-auto object-contain" />
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E9F5EE] px-3 py-1 text-xs font-bold text-[#1D5C3B] ring-1 ring-[#B6DFC7]">
                  <Globe className="h-3.5 w-3.5" />
                  授权与运维中心
                </span>
              </div>

              <div className="relative z-10 my-auto space-y-5 py-6">
                <div>
                  <h2 className="text-[30px] font-black leading-tight tracking-tight text-[#0F172A]">
                    多单位授权与运维
                    <br />
                    <span className="text-[#EA5B18]">统一管理平台</span>
                  </h2>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {[
                    { title: '多模式商业授权', desc: '买断 / 年租 / 计次点卡 / 评估' },
                    { title: '设备绑定签发', desc: '一机一码签发、续期与吊销' },
                    { title: '在线状态核验', desc: '校端心跳同步与到期提醒' },
                    { title: '集中运维管理', desc: '多校教师配额与课程包分发' },
                  ].map((f) => (
                    <div
                      key={f.title}
                      className="rounded-2xl border border-white/90 bg-white/75 p-3.5 shadow-2xs backdrop-blur-xs"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-black text-[#0F172A]">
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#0E3386]" />
                        {f.title}
                      </div>
                      <div className="mt-1 text-[11.5px] leading-snug text-[#475569]">{f.desc}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="relative z-10 flex items-center justify-between text-xs text-[#64748B]">
                <span>© 2026 珠海元企科技有限公司</span>
                <div className="h-1 w-10 rounded-full bg-[#EA5B18]" />
              </div>
            </div>

            {/* 右：登录表单 */}
            <form onSubmit={(e) => void handleLogin(e)} className="flex flex-col justify-center px-7 py-10 sm:px-10">
              <div className="mx-auto w-full max-w-[332px]">
                <h1 className="text-[26px] font-black tracking-tight text-[#0F172A]">管理员登录</h1>
                <p className="mt-1.5 text-[13px] text-[#64748B]">请输入总部管理员账号与密码</p>

                <div className="mt-7 space-y-4">
                  <div>
                    <label htmlFor={userId} className="mb-1.5 block text-xs font-bold text-[#334155]">账号</label>
                    <div className="relative">
                      <User aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                      <input
                        id={userId}
                        name="username"
                        value={loginUser}
                        onChange={(e) => setLoginUser(e.target.value)}
                        placeholder="请输入管理员账号"
                        autoComplete="username"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="next"
                        aria-invalid={Boolean(loginErr)}
                        aria-describedby={loginErr ? errId : undefined}
                        className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-10 pr-3.5 text-sm font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/12"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor={passId} className="mb-1.5 block text-xs font-bold text-[#334155]">密码</label>
                    <div className="relative">
                      <Lock aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                      <input
                        id={passId}
                        name="password"
                        type={showPass ? 'text' : 'password'}
                        value={loginPass}
                        onChange={(e) => setLoginPass(e.target.value)}
                        placeholder="请输入登录密码"
                        autoComplete="current-password"
                        enterKeyHint={mfaChallenge ? 'next' : 'done'}
                        aria-invalid={Boolean(loginErr)}
                        aria-describedby={loginErr ? errId : undefined}
                        className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-10 pr-10 text-sm font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/12"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-pressed={showPass}
                        aria-label={showPass ? '隐藏密码' : '显示密码'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#EFF3F8] hover:text-[#475569] cursor-pointer"
                      >
                        {showPass ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {mfaChallenge && (
                    <div>
                      <label htmlFor={totpId} className="mb-1.5 block text-xs font-bold text-[#0E3386]">双因素动态口令（6 位数字）</label>
                      <div className="relative">
                        <Smartphone aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#0E3386]" />
                        <input
                          id={totpId}
                          name="totp"
                          value={loginTotp}
                          onChange={(e) => setLoginTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="请输入认证器中的 6 位数字"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          enterKeyHint="done"
                          className="h-11 w-full rounded-xl border border-[#0E3386]/50 bg-[#F8FAFC] pl-10 pr-3.5 font-mono text-base tracking-[0.28em] font-bold text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/15"
                          required
                        />
                      </div>
                    </div>
                  )}

                  {loginNotice && (
                    <div role="status" className="rounded-xl border border-[#B6DFC7] bg-[#E9F5EE] px-3.5 py-2.5 text-sm font-semibold text-[#1D5C3B]">
                      {loginNotice}
                    </div>
                  )}

                  {loginErr && (
                    <div id={errId} role="alert" className="rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3.5 py-2.5 text-sm font-semibold text-[#B91C1C]">
                      {loginErr}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loggingIn}
                    className="yq-btn-primary !mt-6 h-11 w-full text-[15px] font-bold"
                  >
                    {loggingIn ? '登录中…' : '登录'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      </div>
  );
};
