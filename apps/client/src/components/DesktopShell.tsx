import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, FolderOpen, Loader2, Minus, Server, Square, X } from 'lucide-react';
import { APP_VERSION } from '@yq-edu/shared';
import {
  apiRequest,
  getDesktopBridge,
  getServerBaseUrl,
  type DesktopDownloadEvent,
  type DesktopHostStatus,
} from '../api/client';

const ROUTE_TITLES: Record<string, string> = {
  landing: '工作台首页',
  wizard: '初始化引导',
  admin: '学校管理端',
  teacher: '教师控制台',
  student: '学生实训端',
  showcase: '大屏展演看板',
};

export const DesktopTitleBar: React.FC<{
  route: string;
  maximized: boolean;
  onMaximizedChange: (max: boolean) => void;
  hidden?: boolean;
}> = ({ route, maximized, onMaximizedChange, hidden = false }) => {
  const desktop = getDesktopBridge();
  const [hostMode, setHostMode] = useState<'host' | 'client' | null>(null);

  useEffect(() => {
    if (!desktop?.getHostStatus) return;
    void desktop
      .getHostStatus()
      .then((hs) => setHostMode(hs.mode))
      .catch(() => {});
  }, [desktop]);

  if (!desktop || hidden) return null;

  const pageLabel = desktop.edition === 'student' && route === 'landing' ? '连接教师主机' : (ROUTE_TITLES[route] ?? '工作台');
  const applicationName = desktop.edition === 'student' ? 'YQ Arena 学生端' : desktop.edition === 'teacher' ? 'YQ Arena 教师端' : 'YQ Arena 具身智能教育实训平台';

  const handleDragMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.detail !== 1) return;
    void desktop.startWindowDragging?.();
  };

  const handleDoubleClick = () => {
    void desktop.toggleMaximizeWindow?.().then((m) => onMaximizedChange(Boolean(m)));
  };

  return (
    <div
      className="no-print flex h-9 shrink-0 select-none items-center justify-between border-b border-[#E2E8F0] bg-[#FFFFFF]/95 pl-3 text-[#0F172A] backdrop-blur-md"
      data-testid="desktop-titlebar"
    >
      {/* Left: app brand mark + current workspace pill + drag trigger */}
      <div
        className="flex h-full min-w-0 flex-1 items-center gap-2 pr-3"
        onMouseDown={handleDragMouseDown}
        onDoubleClick={handleDoubleClick}
      >
        <img
          src={`${import.meta.env.BASE_URL}logo.png`}
          alt="YQ Arena"
          className="h-4 w-auto shrink-0 object-contain pointer-events-none"
        />
        <span className="h-3 w-px shrink-0 bg-[#CBD5E1]" aria-hidden="true" />
        <span className="truncate text-[12px] font-bold tracking-tight text-[#0F172A] pointer-events-none">
          {applicationName}
        </span>
        <span className="hidden rounded-md bg-[#EAEFFA] px-2 py-0.5 text-[10.5px] font-bold text-[#0E3386] sm:inline-block pointer-events-none">
          {pageLabel}
        </span>
        {hostMode && (
          <span className="hidden rounded-md bg-[#F1F5F9] px-1.5 py-0.5 text-[10px] font-semibold text-[#475569] md:inline-block pointer-events-none">
            {hostMode === 'host' ? '教师主机模式' : '学生终端模式'}
          </span>
        )}
      </div>

      {/* Right: Windows 11 native caption buttons */}
      <div className="flex h-full shrink-0 items-center">
        <button
          type="button"
          onClick={() => void desktop.minimizeWindow?.()}
          className="flex h-full w-11 items-center justify-center text-[#475569] transition-colors hover:bg-[#EFF3F8] hover:text-[#0F172A] cursor-pointer"
          title="最小化"
          aria-label="最小化"
        >
          <Minus className="h-3.5 w-3.5" strokeWidth={2} />
        </button>
        <button
          type="button"
          onClick={() => void desktop.toggleMaximizeWindow?.().then((m) => onMaximizedChange(Boolean(m)))}
          className="flex h-full w-11 items-center justify-center text-[#475569] transition-colors hover:bg-[#EFF3F8] hover:text-[#0F172A] cursor-pointer"
          title={maximized ? '还原' : '最大化'}
          aria-label={maximized ? '还原' : '最大化'}
        >
          {maximized ? (
            <Copy className="h-3 w-3 -scale-x-100" strokeWidth={2} />
          ) : (
            <Square className="h-3 w-3" strokeWidth={2} />
          )}
        </button>
        <button
          type="button"
          onClick={() => void desktop.closeWindow?.()}
          className="flex h-full w-11 items-center justify-center text-[#475569] transition-colors hover:bg-[#E81123] hover:text-white cursor-pointer"
          title="关闭"
          aria-label="关闭"
        >
          <X className="h-4 w-4" strokeWidth={2} />
        </button>
      </div>
    </div>
  );
};

interface StatusBarDiscovery {
  server_serial?: string;
  setup_completed?: boolean;
  has_valid_license?: boolean;
  sku?: string;
  seat_capacity?: number;
  runtime_mode?: string;
  lan_ips?: string[];
}

export const DesktopStatusBar: React.FC<{
  route: string;
  hidden?: boolean;
}> = ({ route, hidden = false }) => {
  const desktop = getDesktopBridge();
  const [host, setHost] = useState<DesktopHostStatus | null>(null);
  const [disc, setDisc] = useState<StatusBarDiscovery | null>(null);
  const [copiedKey, setCopiedKey] = useState<'lan' | 'serial' | null>(null);
  const [lastDownload, setLastDownload] = useState<{ fileName: string; path: string } | null>(null);

  const refresh = useCallback(async () => {
    if (!desktop) return;
    if (desktop.getHostStatus) {
      try {
        setHost(await desktop.getHostStatus());
      } catch {
        // ignore transient ipc error
      }
    }
    try {
      const info = await apiRequest<StatusBarDiscovery>('/api/v1/discovery', {
        allowWhenSimOffline: true,
        priority: 'low',
      });
      setDisc(info);
    } catch {
      setDisc(null);
    }
  }, [desktop]);

  useEffect(() => {
    if (!desktop || hidden || route === 'showcase') return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    const onRefresh = () => void refresh();
    window.addEventListener('yq:license-updated', onRefresh);
    window.addEventListener('yq:server-changed', onRefresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('yq:license-updated', onRefresh);
      window.removeEventListener('yq:server-changed', onRefresh);
    };
  }, [desktop, hidden, route, refresh]);

  useEffect(() => {
    if (!desktop?.onDownloadEvent) return;
    return desktop.onDownloadEvent((ev) => {
      if (ev.phase === 'finished' && ev.success !== false && ev.path) {
        setLastDownload({ fileName: ev.fileName, path: ev.path });
      }
    });
  }, [desktop]);

  if (!desktop || hidden || route === 'showcase') return null;

  const copyText = (val: string, key: 'lan' | 'serial') => {
    if (!val) return;
    void navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  };

  const student = desktop.edition === 'student';
  const lanUrl = student ? '' : host?.lanUrl || (disc?.lan_ips?.[0] ? `http://${disc.lan_ips[0]}:8780` : '');
  const runningOk = Boolean(disc) || (!student && Boolean(host?.running));
  const licLabel = !disc
    ? '连接中'
    : !disc.setup_completed
      ? '待初始化'
      : !disc.has_valid_license
        ? '待激活许可'
        : `${disc.sku || 'EDU-H1'} · ${disc.seat_capacity ?? 45} 席`;

  const licColor = !disc
    ? 'text-[#64748B]'
    : !disc.setup_completed || !disc.has_valid_license
      ? 'text-[#B45309]'
      : 'text-[#1D5C3B]';

  return (
    <footer
      className="no-print flex h-[26px] shrink-0 select-none items-center justify-between gap-4 border-t border-[#DCE3EC] bg-[#EEF2F6] px-3 text-[11px] text-[#475569]"
      data-testid="desktop-statusbar"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-[#334155]">
          <span
            className={`h-2 w-2 rounded-full ${runningOk ? 'bg-[#16A34A]' : 'bg-[#F59E0B]'}`}
            aria-hidden="true"
          />
          <Server className="h-3 w-3 text-[#64748B]" />
          {student || host?.mode === 'client'
            ? (disc ? '已连接教师主机' : '等待连接教师主机')
            : `教师主机 · 本机服务 :${host?.port ?? 8780} ${runningOk ? '运行中' : '启动中'}`}
        </span>
        {student && disc && <span className="truncate font-mono">{getServerBaseUrl()}</span>}
        {lanUrl && (
          <button
            type="button"
            onClick={() => copyText(lanUrl, 'lan')}
            className="hidden items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] text-[#475569] transition hover:bg-[#E2E8F0] hover:text-[#0F172A] sm:inline-flex cursor-pointer"
            title="点击复制局域网学生端接入地址"
          >
            <span>局域网 {lanUrl}</span>
            {copiedKey === 'lan' ? <Check className="h-3 w-3 text-[#16A34A]" /> : null}
          </button>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-3">
        {lastDownload && (
          <button
            type="button"
            onClick={() => void desktop.revealInFolder?.(lastDownload.path)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-semibold text-[#0E3386] transition hover:bg-[#DCE7FA] cursor-pointer"
            title="点击打开下载文件所在文件夹"
          >
            <FolderOpen className="h-3 w-3 shrink-0" />
            <span className="max-w-[160px] truncate">{lastDownload.fileName}</span>
          </button>
        )}
        {!student && disc?.server_serial && (
          <button
            type="button"
            onClick={() => copyText(disc.server_serial!, 'serial')}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#334155] transition hover:bg-[#E2E8F0] cursor-pointer"
            title="点击复制本机硬件序列号"
          >
            <span>{disc.server_serial}</span>
            {copiedKey === 'serial' ? <Check className="h-3 w-3 text-[#16A34A]" /> : null}
          </button>
        )}
        {!student && <span className={`font-bold ${licColor}`}>{licLabel}</span>}
        <span className="font-mono text-[10.5px] text-[#64748B]">v{APP_VERSION}</span>
      </div>
    </footer>
  );
};

function getParentFolder(filePath: string | null): string {
  if (!filePath) return '';
  const idx = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'));
  return idx > 0 ? filePath.slice(0, idx) : filePath;
}

export const DesktopDownloadToast: React.FC<{
  hidden?: boolean;
}> = ({ hidden = false }) => {
  const desktop = getDesktopBridge();
  const [downloadState, setDownloadState] = useState<DesktopDownloadEvent | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!desktop?.onDownloadEvent) return;
    const clearHideTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    const off = desktop.onDownloadEvent((ev) => {
      clearHideTimer();
      setDownloadState(ev);
      if (ev.phase === 'finished') {
        timerRef.current = window.setTimeout(() => {
          setDownloadState(null);
          timerRef.current = null;
        }, 15_000);
      }
    });
    return () => {
      clearHideTimer();
      off();
    };
  }, [desktop]);

  if (!desktop || hidden || !downloadState) return null;

  const isStarted = downloadState.phase === 'started';
  const isSuccess = downloadState.phase === 'finished' && downloadState.success !== false;
  const folder = getParentFolder(downloadState.path);

  const dismiss = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setDownloadState(null);
  };

  return (
    <div
      className="no-print fixed bottom-9 right-4 z-[95] w-[360px] max-w-[calc(100vw-2rem)] rounded-2xl border border-[#CBD5E1] bg-white/98 p-3.5 shadow-[0_18px_42px_-16px_rgba(15,23,42,0.28)] backdrop-blur-md"
      role="status"
      aria-live="polite"
      data-testid="desktop-download-toast"
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 shrink-0">
          {isStarted ? (
            <Loader2 className="h-5 w-5 animate-spin text-[#0E3386]" />
          ) : isSuccess ? (
            <CheckCircle2 className="h-5 w-5 text-[#16A34A]" />
          ) : (
            <AlertTriangle className="h-5 w-5 text-[#D97706]" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-black text-[#0F172A]">
            {isStarted ? '正在下载文件' : isSuccess ? '已保存至下载目录' : '下载未完成或已取消'}
          </div>
          <div className="mt-0.5 truncate text-[12px] font-semibold text-[#334155]" title={downloadState.fileName}>
            {downloadState.fileName}
          </div>
          {isSuccess && folder && (
            <div className="mt-0.5 truncate font-mono text-[10.5px] text-[#64748B]" title={folder}>
              {folder}
            </div>
          )}
          {isSuccess && downloadState.path && (
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => void desktop.revealInFolder?.(downloadState.path!)}
                className="yq-btn-primary yq-btn-sm inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                打开所在文件夹
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="关闭下载提示"
          title="关闭"
          className="shrink-0 rounded-lg p-1 text-[#94A3B8] transition hover:bg-[#EFF3F8] hover:text-[#475569] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};
