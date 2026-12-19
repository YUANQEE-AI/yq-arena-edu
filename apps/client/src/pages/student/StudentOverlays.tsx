import React from 'react';
import { Monitor, Lock, EyeOff } from 'lucide-react';

export const PauseOverlay: React.FC<{
  seatLocked?: boolean;
  blackScreen?: boolean;
  blackScreenMessage?: string;
  inputLocked?: boolean;
  powerNotice?: { mode: 'reboot' | 'shutdown'; delayS: number } | null;
}> = ({ seatLocked = false, blackScreen = false, blackScreenMessage = '', inputLocked = false, powerNotice = null }) => {
  if (blackScreen) {
    return (
      <div className="yq-fade-in fixed inset-0 z-[70] flex flex-col items-center justify-center bg-[#020617] p-8 text-center text-white select-none cursor-none">
        <div className="yq-scale-in flex max-w-2xl flex-col items-center gap-5">
          <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-white/15 bg-white/8 text-amber-300 shadow-2xl">
            <EyeOff className="h-10 w-10" />
          </div>
          <h2 className="text-[38px] font-black tracking-tight text-white md:text-[46px]">
            {blackScreenMessage.trim() || '请抬头看老师讲课'}
          </h2>
          <p className="text-lg font-medium text-slate-400">
            老师正在肃静演示，结束后屏幕会自动恢复
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="yq-fade-in fixed inset-0 z-[60] flex flex-col items-center justify-center bg-[#0B1220]/94 p-8 text-center text-white backdrop-blur-md select-none">
      <div className="yq-scale-in flex max-w-xl flex-col items-center gap-4">
        <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-white/20 bg-white/10 text-white shadow-xl">
          {seatLocked || inputLocked || powerNotice ? (
            <Lock className="h-10 w-10" />
          ) : (
            <Monitor className="h-10 w-10" />
          )}
        </div>
        <h2 className="text-[38px] font-black tracking-tight">
          {powerNotice
            ? powerNotice.mode === 'shutdown'
              ? '机房即将关机'
              : '设备即将重启'
            : seatLocked
              ? '老师已锁定本座，请举手示意'
              : inputLocked
                ? '老师已暂停本机键盘与鼠标操作'
                : '请先看大屏幕听老师讲课'}
        </h2>
        <p className="text-lg text-slate-300">
          {powerNotice
            ? `老师已下发远程${powerNotice.mode === 'shutdown' ? '关机' : '重启'}指令（约 ${powerNotice.delayS} 秒后执行），作品进度已自动保存。`
            : seatLocked
              ? '老师查看并解锁后，页面会自动恢复，积木不会丢失。'
              : inputLocked
                ? '当前处于课堂演示锁键模式，解除后即可继续操作。'
                : '老师恢复上课后会自动回到原画面，积木进度不会丢失。'}
        </p>
      </div>
    </div>
  );
};

export const PhotoLightbox: React.FC<{
  photo: { label: string; t: number; url: string };
  onClose: () => void;
}> = ({ photo, onClose }) => (
  <div
    className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-xs"
    onClick={onClose}
  >
    <div className="yq-scale-in max-w-2xl overflow-hidden rounded-3xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
      <img src={photo.url} alt={photo.label} className="max-h-[70vh] w-full object-contain bg-[#0F172A]" />
      <div className="flex items-center justify-between px-5 py-3">
        <span className="text-base font-extrabold text-[#0F172A]">
          📷 机器人前置相机 · {photo.label}（第 {photo.t} 秒）
        </span>
        <button
          type="button"
          onClick={onClose}
          className="yq-btn-secondary yq-btn-sm rounded-xl px-4 py-1.5 text-sm font-bold cursor-pointer"
        >
          关闭
        </button>
      </div>
    </div>
  </div>
);

export const ExitConfirmModal: React.FC<{
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ onCancel, onConfirm }) => (
  <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
    <div className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E8F0] bg-white p-6 text-center shadow-2xl">
      <h3 className="text-[22px] font-black text-[#0F172A]">要离开当前座位吗？</h3>
      <p className="mt-2 text-sm text-[#475569]">
        积木草稿已自动保存，退出后将回到选座页面。
      </p>
      <div className="mt-6 flex gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="yq-btn-secondary student-btn flex-1 rounded-2xl font-bold cursor-pointer"
        >
          继续上课
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="yq-btn-danger student-btn flex-1 rounded-2xl font-bold cursor-pointer"
        >
          退出座位
        </button>
      </div>
    </div>
  </div>
);
