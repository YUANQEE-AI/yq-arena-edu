import React, { useId, useMemo, useState } from 'react';
import { ChevronRight, Cpu, Eye, EyeOff, Lock, User, Zap } from 'lucide-react';
import { getSceneDefinition } from '@yq-edu/curriculum';
import type { RobotModelId } from '@yq-edu/shared';
import { isDesktopClient } from '../api/client';
import { AppTopBar } from './AppChrome';
import { SceneIllustration } from './SceneIllustration';
import { useI18n } from '../i18n';

const LOGIN_SCENES: Record<'teacher' | 'admin', { sceneId: string; modelId: RobotModelId }> = {
  teacher: { sceneId: 'SCN-XIAOQU-01', modelId: 'QUAD-GO2' },
  admin: { sceneId: 'SCN-WAREHOUSE-ARM-01', modelId: 'ARM-SO101' },
};

export interface AuthLoginPageProps {
  variant: 'teacher' | 'admin';
  topBarRoleLabel: string;
  onGoHome: () => void;
  roleTitle: string;
  roleMeta: string;
  formTitle: string;
  formHint: string;
  usernameLabel: string;
  usernamePlaceholder: string;
  username: string;
  onUsernameChange: (v: string) => void;
  password: string;
  onPasswordChange: (v: string) => void;
  submitLabel: string;
  submitting?: boolean;
  errorMsg: string | null;
  onSubmit: (e: React.FormEvent) => void;
  demoUser?: string;
  demoPass?: string;
  onFillDemo?: () => void;
}

export const AuthLoginPage: React.FC<AuthLoginPageProps> = ({
  variant,
  topBarRoleLabel,
  onGoHome,
  roleTitle,
  roleMeta,
  formTitle,
  formHint,
  usernameLabel,
  usernamePlaceholder,
  username,
  onUsernameChange,
  password,
  onPasswordChange,
  submitLabel,
  submitting = false,
  errorMsg,
  onSubmit,
  demoUser,
  demoPass,
  onFillDemo,
}) => {
  const { t } = useI18n();
  const [showPass, setShowPass] = useState(false);
  const formId = useId();
  const userInputId = `${formId}-username`;
  const passInputId = `${formId}-password`;
  const errId = `${formId}-error`;
  const desktopMode = isDesktopClient();

  const previewScene = useMemo(() => {
    const cfg = LOGIN_SCENES[variant];
    const scene = getSceneDefinition(cfg.sceneId);
    const anchors = Object.values(scene.defaultAnchors).slice(0, 4);
    return { scene, anchors, modelId: cfg.modelId };
  }, [variant]);

  return (
    <div
      className={
        desktopMode
          ? 'relative flex h-full flex-col overflow-hidden bg-white'
          : 'relative flex min-h-screen flex-col overflow-hidden yq-page-canvas'
      }
    >
      <AppTopBar roleLabel={topBarRoleLabel} onGoHome={onGoHome} />

      {!desktopMode && (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          <div className="absolute -left-24 bottom-[-80px] h-[440px] w-[440px] rounded-full bg-[radial-gradient(circle,rgba(96,165,250,0.12)_0%,transparent_72%)] blur-3xl" />
          <div className="absolute -right-24 top-8 h-[420px] w-[420px] rounded-full bg-[radial-gradient(circle,rgba(251,146,60,0.1)_0%,transparent_72%)] blur-3xl" />
        </div>
      )}

      <div
        className={
          desktopMode
            ? 'relative z-10 flex min-h-0 flex-1 overflow-hidden'
            : 'relative z-10 flex flex-1 items-center justify-center px-5 py-8 sm:px-8'
        }
      >
        <div
          className={
            desktopMode
              ? 'grid h-full w-full overflow-hidden bg-white md:grid-cols-[1.18fr_1fr]'
              : 'yq-auth-shell grid w-full max-w-[960px] overflow-hidden rounded-[28px] border border-[#E2E8F0] bg-white md:min-h-[540px] md:grid-cols-[1.2fr_1fr]'
          }
        >
          <div className="yq-login-vista relative hidden flex-col justify-between gap-4 overflow-hidden bg-gradient-to-br from-[#F4F8FF] via-[#F8FAFC] to-[#FFF7F2] p-6 md:flex md:border-r md:border-[#E2E8F0]/80 lg:p-7">
            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EAEFFA] px-3 py-1 text-[11px] font-extrabold text-[#0E3386]">
                {t('auth.systemBadge')}
              </span>
              <span className="text-[11px] font-bold text-[#64748B]">{t('auth.systemMeta')}</span>
            </div>

            <div className="relative z-10 overflow-hidden rounded-2xl border border-white bg-white p-2 shadow-[0_14px_34px_-18px_rgba(15,23,42,0.18)]">
              <div className="aspect-[340/216] w-full overflow-hidden rounded-xl bg-[#F1F5FA]">
                <SceneIllustration
                  sceneId={previewScene.scene.sceneId}
                  modelId={previewScene.modelId}
                  anchors={previewScene.anchors}
                />
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-1 rounded-xl bg-[#F8FAFC] px-3 py-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#1D4ED8]">
                  <Eye className="h-3.5 w-3.5" />
                  {t('auth.loopSee')}
                </span>
                <ChevronRight className="h-3 w-3 text-[#CBD5E1]" />
                <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#6D28D9]">
                  <Cpu className="h-3.5 w-3.5" />
                  {t('auth.loopThink')}
                </span>
                <ChevronRight className="h-3 w-3 text-[#CBD5E1]" />
                <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#C2410C]">
                  <Zap className="h-3.5 w-3.5" />
                  {t('auth.loopAct')}
                </span>
              </div>
            </div>

            <div className="relative z-10 flex items-center justify-between gap-3 px-1">
              <div>
                <div className="text-[19px] font-black tracking-tight text-[#0F172A]">{roleTitle}</div>
                <div className="mt-0.5 text-xs font-medium text-[#475569]">{roleMeta}</div>
              </div>
              <div className="h-1 w-8 shrink-0 rounded-full bg-[#EA5B18]" />
            </div>
          </div>

          <form onSubmit={onSubmit} className="flex flex-col justify-center px-7 py-10 sm:px-10">
            <div className="mx-auto w-full max-w-[332px]">
              <h1 className="text-[26px] font-black tracking-tight text-[#0F172A]">{formTitle}</h1>
              <p className="mt-1.5 text-[13px] text-[#64748B]">{formHint}</p>

              <div className="mt-7 space-y-4">
                <div>
                  <label htmlFor={userInputId} className="mb-1.5 block text-xs font-bold text-[#334155]">
                    {usernameLabel}
                  </label>
                  <div className="relative">
                    <User aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                    <input
                      id={userInputId}
                      name="username"
                      value={username}
                      onChange={(e) => onUsernameChange(e.target.value)}
                      placeholder={usernamePlaceholder}
                      autoComplete="username"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      enterKeyHint="next"
                      aria-invalid={Boolean(errorMsg)}
                      aria-describedby={errorMsg ? errId : undefined}
                      className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-10 pr-3.5 text-sm font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/12"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor={passInputId} className="mb-1.5 block text-xs font-bold text-[#334155]">
                    {t('auth.password')}
                  </label>
                  <div className="relative">
                    <Lock aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                    <input
                      id={passInputId}
                      name="password"
                      type={showPass ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => onPasswordChange(e.target.value)}
                      autoComplete="current-password"
                      enterKeyHint="done"
                      aria-invalid={Boolean(errorMsg)}
                      aria-describedby={errorMsg ? errId : undefined}
                      className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-10 pr-10 text-sm font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/12"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      aria-pressed={showPass}
                      aria-label={showPass ? t('auth.hidePassword') : t('auth.showPassword')}
                      title={showPass ? t('auth.hidePassword') : t('auth.showPassword')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[#94A3B8] transition hover:bg-[#EFF3F8] hover:text-[#475569] cursor-pointer"
                    >
                      {showPass ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {errorMsg && (
                  <div id={errId} role="alert" className="rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3.5 py-2.5 text-sm font-semibold text-[#B91C1C]">
                    {errorMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="yq-btn-primary !mt-6 h-11 w-full text-[15px] font-bold cursor-pointer disabled:cursor-not-allowed disabled:opacity-65"
                >
                  {submitting ? t('auth.verifying') : submitLabel}
                </button>
              </div>

              {demoUser && demoPass && onFillDemo && (
                <div className="mt-6 flex items-center justify-between gap-2 border-t border-[#F1F5F9] pt-4 text-xs text-[#64748B]">
                  <span className="truncate">
                    {t('auth.demoPrefix')}
                    <code className="font-mono font-semibold text-[#334155]">
                      {demoUser} / {demoPass}
                    </code>
                  </span>
                  <button
                    type="button"
                    onClick={onFillDemo}
                    className="shrink-0 whitespace-nowrap font-bold text-[#0E3386] transition hover:text-[#EA5B18] cursor-pointer"
                  >
                    {t('auth.fillDemo')}
                  </button>
                </div>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
