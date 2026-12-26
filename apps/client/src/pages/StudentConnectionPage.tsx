import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import {
  getDesktopBridge,
  getRawConfiguredServerUrl,
  normalizeServerUrl,
  setRuntimeMode,
  setServerBaseUrl,
  type DesktopAutoLaunchStatus,
  type DesktopDiscoveryResult,
} from '../api/client';
import { useI18n } from '../i18n';
import { LanguageSwitcher } from '../components/LanguageSwitcher';

export const StudentConnectionPage: React.FC<{ onEnter: () => void; autoEnter?: boolean }> = ({
  onEnter,
  autoEnter = false,
}) => {
  const { tx, tDyn } = useI18n();
  const desktop = getDesktopBridge();
  const shouldAutoEnter = Boolean(
    autoEnter && (desktop?.launchedAtLogin || desktop?.watchdogRelaunched || desktop?.configuredSeatNo),
  );
  const [address, setAddress] = useState(() => getRawConfiguredServerUrl() || desktop?.defaultServerUrl || '');
  const [server, setServer] = useState<DesktopDiscoveryResult | null>(null);
  const [connecting, setConnecting] = useState(true);
  const [errorKind, setErrorKind] = useState<'none' | 'not_found' | 'not_ready' | 'failed'>('none');
  const [autoRetryPaused, setAutoRetryPaused] = useState(false);
  const [autoLaunch, setAutoLaunch] = useState<DesktopAutoLaunchStatus | null>(null);
  const [savingAutoLaunch, setSavingAutoLaunch] = useState(false);
  const inFlight = useRef(false);
  const autoEnteredRef = useRef(false);
  const initialAddress = useRef(address);
  const onEnterRef = useRef(onEnter);
  onEnterRef.current = onEnter;

  const connect = useCallback(async (input: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setConnecting(true);
    setErrorKind('none');
    setServer(null);
    try {
      const bridge = getDesktopBridge();
      const target = normalizeServerUrl(input);
      const found = target ? await bridge?.probeSchoolServer?.(target) : await bridge?.discoverServer();
      if (found?.service !== 'yq-arena-os-edu' || !found.url) {
        setErrorKind('not_found');
        return;
      }
      setAddress(found.url);
      setServerBaseUrl(found.url);
      setRuntimeMode(found.runtime_mode === 'demo' ? 'demo' : 'production');
      setServer(found);
      if (!found.setup_completed || !found.has_valid_license) {
        setErrorKind('not_ready');
        return;
      }
      if (shouldAutoEnter && !autoEnteredRef.current) {
        autoEnteredRef.current = true;
        onEnterRef.current();
      }
    } catch {
      setErrorKind('failed');
    } finally {
      setConnecting(false);
      inFlight.current = false;
    }
  }, [shouldAutoEnter]);

  useEffect(() => {
    void connect(initialAddress.current);
  }, [connect]);

  useEffect(() => {
    if (!shouldAutoEnter || autoRetryPaused || autoEnteredRef.current) return;
    if (server?.setup_completed && server.has_valid_license) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !inFlight.current && !autoEnteredRef.current) {
        void connect(address);
      }
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [shouldAutoEnter, autoRetryPaused, server, address, connect]);

  useEffect(() => {
    if (!desktop?.getAutoLaunch) return;
    void desktop
      .getAutoLaunch()
      .then((st) => setAutoLaunch(st))
      .catch(() => {});
  }, [desktop]);

  const handleToggleAutoLaunch = async () => {
    if (!desktop?.setAutoLaunch || !autoLaunch || savingAutoLaunch) return;
    setSavingAutoLaunch(true);
    try {
      const next = await desktop.setAutoLaunch(!autoLaunch.openAtLogin);
      setAutoLaunch(next);
    } finally {
      setSavingAutoLaunch(false);
    }
  };

  const ready = Boolean(server?.setup_completed && server.has_valid_license);
  const message =
    errorKind === 'not_found'
      ? tx(
          '未找到教师主机，请确认老师已打开教师端，并检查主机地址或局域网连接。',
          'Servidor docente não encontrado. Confirma se o professor abriu a aplicação e verifica a rede local.',
          'Teacher host not found. Make sure the teacher app is open and check the LAN connection.',
        )
      : errorKind === 'not_ready'
        ? tx(
            '教师主机尚未完成建档或激活，请联系老师。',
            'O servidor docente ainda não está configurado ou ativado. Avisa o professor.',
            'Teacher host is not yet configured or activated. Please notify your teacher.',
          )
        : errorKind === 'failed'
          ? tx(
              '连接教师主机失败，请检查地址或稍后重试。',
              'Falha ao ligar ao servidor docente. Verifica o endereço ou tenta mais tarde.',
              'Failed to connect to teacher host. Check the URL or retry shortly.',
            )
          : '';

  return (
    <main className="flex h-full items-center justify-center overflow-y-auto bg-[#F3F6FA] px-5 py-8">
      <section className="w-full max-w-lg rounded-3xl border border-[#DCE3EC] bg-white p-8 shadow-sm">
        <div className="mb-5 flex items-center justify-between gap-3">
          <img src={`${import.meta.env.BASE_URL}logo.png`} alt="YQ Arena" width={1892} height={546} decoding="async" className="h-9 w-auto" />
          <LanguageSwitcher variant="compact" />
        </div>
        <h1 className="text-2xl font-black text-[#0F172A]">
          {tx('连接教师主机', 'Ligar ao Servidor Docente', 'Connect to Teacher Host')}
        </h1>
        <div className="mt-3 min-h-10 text-sm text-[#475569]" role="status">
          {connecting ? tx('正在查找教师主机…', 'A procurar servidor docente…', 'Searching for teacher host…') : server && (
            <p className="font-semibold text-[#0E3386]">
              {[server.school_name, server.venue_name].filter(Boolean).map((s) => tDyn(s)).join(' · ')}
            </p>
          )}
          {message && <p className="mt-1 text-[#9A3412]">{message}</p>}
          {shouldAutoEnter && !ready && !autoRetryPaused && (
            <p className="mt-1 text-xs text-[#64748B]">
              {tx(
                '机房自动重连已启用，教师主机就绪后将自动进入实训课堂。',
                'Reconexão automática ativa; a entrada na aula será automática quando o servidor estiver pronto.',
                'Lab auto-reconnect enabled; you will enter the classroom automatically once ready.',
              )}
            </p>
          )}
        </div>
        <form
          className="mt-4 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            setAutoRetryPaused(false);
            void connect(address);
          }}
        >
          <label htmlFor="teacher-server-address" className="block text-sm font-semibold text-[#334155]">
            {tx('教师主机地址', 'Endereço do servidor docente', 'Teacher Host Address')}
          </label>
          <input
            id="teacher-server-address"
            name="server_url"
            inputMode="url"
            autoComplete="url"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="go"
            value={address}
            onChange={(event) => {
              setAutoRetryPaused(true);
              setAddress(event.target.value);
              setServer(null);
              setErrorKind('none');
            }}
            placeholder={tx('例如 http://192.168.1.100:8780', 'Ex.: http://192.168.1.100:8780', 'e.g. http://192.168.1.100:8780')}
            disabled={connecting}
            className="w-full rounded-xl border border-[#CBD5E1] px-4 py-3 text-sm text-[#0F172A]"
          />
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={connecting || !address.trim()} className="yq-btn-secondary disabled:opacity-50">
              {tx('检查连接', 'Testar ligação', 'Check Connection')}
            </button>
            <button
              type="button"
              disabled={connecting}
              onClick={() => {
                setAutoRetryPaused(false);
                void connect('');
              }}
              className="yq-btn-secondary inline-flex items-center gap-2 disabled:opacity-50"
            >
              <RefreshCw className="size-4" /> {tx('重新发现', 'Redetetar', 'Rediscover')}
            </button>
          </div>
        </form>
        {autoLaunch?.supported && (
          <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#0F172A]">
                {tx('开机自动启动', 'Arranque automático', 'Launch at Login')}
              </div>
              <div className="mt-0.5 text-[11px] text-[#475569]">
                {autoLaunch.openAtLogin
                  ? tx('已开启：Windows 登录后自动打开学生端并接入课堂', 'Ativo: abre automaticamente o portal do aluno ao entrar no Windows', 'Enabled: auto-opens student portal on Windows sign-in')
                  : tx('已关闭：仅手动通过桌面图标启动', 'Inativo: iniciar apenas manualmente', 'Disabled: manual launch only')}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoLaunch.openAtLogin}
              disabled={savingAutoLaunch}
              onClick={() => void handleToggleAutoLaunch()}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition cursor-pointer disabled:opacity-50 ${
                autoLaunch.openAtLogin ? 'bg-[#1D5C3B]' : 'bg-[#CBD5E1]'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition ${
                  autoLaunch.openAtLogin ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        )}
        <button
          type="button"
          disabled={!ready}
          onClick={onEnter}
          className="yq-btn-primary mt-6 inline-flex w-full items-center justify-center gap-2 disabled:opacity-50"
        >
          {tx('进入学生实训', 'Entrar no Treino', 'Enter Student Lab')} <ArrowRight className="size-4" />
        </button>
      </section>
    </main>
  );
};
