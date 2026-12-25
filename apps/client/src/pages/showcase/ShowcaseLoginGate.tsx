import React, { useId } from 'react';
import { Rocket } from 'lucide-react';
import { APP_VERSION } from '@yq-edu/shared';

export interface ShowcaseLoginGateProps {
  loginUser: string;
  setLoginUser: (v: string) => void;
  loginPass: string;
  setLoginPass: (v: string) => void;
  loginErr: string;
  loggingIn: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onGoHome: () => void;
}

export const ShowcaseLoginGate: React.FC<ShowcaseLoginGateProps> = ({
  loginUser,
  setLoginUser,
  loginPass,
  setLoginPass,
  loginErr,
  loggingIn,
  onSubmit,
  onGoHome,
}) => {
  const formId = useId();
  const userId = `${formId}-user`;
  const passId = `${formId}-pass`;
  const errId = `${formId}-err`;

  return (
      <main className="yq-showcase-stage flex min-h-screen flex-col items-center justify-center p-6 text-slate-100">
        <div className="yq-showcase-panel w-full max-w-md rounded-3xl p-8">
          <div className="mb-6 flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#EA5B18] to-[#C8430A] text-white shadow-lg shadow-[#EA5B18]/30">
              <Rocket aria-hidden="true" className="h-6 w-6" />
            </div>
            <div>
              <div className="yq-font-archivo text-[11px] font-bold tracking-[0.18em] text-[#FF8C55] uppercase">
                YQ ARENA · v{APP_VERSION}
              </div>
              <h1 className="text-xl font-black text-white">教室大屏展演</h1>
            </div>
          </div>
          <p className="mb-5 text-sm text-slate-400">
            请使用教师账号登录，进入教室大屏展演视图（依据隐私隔离规则，仅限教师访问）。
          </p>
          {loginErr && (
            <div id={errId} role="alert" className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3.5 py-2.5 text-sm text-rose-200">
              {loginErr}
            </div>
          )}
          <form onSubmit={onSubmit} className="space-y-4">
            <div>
              <label htmlFor={userId} className="mb-1.5 block text-xs font-semibold text-slate-300">教师账号</label>
              <input
                id={userId}
                name="username"
                type="text"
                value={loginUser}
                onChange={(e) => setLoginUser(e.target.value)}
                autoComplete="username"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="next"
                required
                aria-invalid={Boolean(loginErr)}
                aria-describedby={loginErr ? errId : undefined}
                className="w-full rounded-xl border border-white/10 bg-[#080D11] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#EA5B18]"
                placeholder="teacher"
              />
            </div>
            <div>
              <label htmlFor={passId} className="mb-1.5 block text-xs font-semibold text-slate-300">密码</label>
              <input
                id={passId}
                name="password"
                type="password"
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
                autoComplete="current-password"
                enterKeyHint="done"
                required
                aria-invalid={Boolean(loginErr)}
                aria-describedby={loginErr ? errId : undefined}
                className="w-full rounded-xl border border-white/10 bg-[#080D11] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#EA5B18]"
              />
            </div>
            <button
              type="submit"
              disabled={loggingIn}
              className="w-full rounded-xl bg-gradient-to-r from-[#EA5B18] to-[#F46B2B] py-3 text-sm font-bold text-white shadow-lg shadow-[#EA5B18]/25 transition hover:brightness-110 disabled:opacity-50 cursor-pointer"
            >
              {loggingIn ? '正在连接...' : '进入大屏展演'}
            </button>
          </form>
          <button
            type="button"
            onClick={onGoHome}
            className="mt-3 w-full rounded-xl border border-white/10 py-2.5 text-xs font-semibold text-slate-400 hover:bg-white/5 hover:text-white cursor-pointer"
          >
            返回首页
          </button>
        </div>
      </main>
  );
};
