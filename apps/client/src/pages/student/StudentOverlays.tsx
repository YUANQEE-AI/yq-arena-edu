import React from 'react';
import { Monitor, Lock, EyeOff } from 'lucide-react';
import { useI18n } from '../../i18n';

export const PauseOverlay: React.FC<{
  seatLocked?: boolean;
  blackScreen?: boolean;
  blackScreenMessage?: string;
  inputLocked?: boolean;
  powerNotice?: { mode: 'reboot' | 'shutdown'; delayS: number } | null;
}> = ({ seatLocked = false, blackScreen = false, blackScreenMessage = '', inputLocked = false, powerNotice = null }) => {
  const { tx, tDyn } = useI18n();

  if (blackScreen) {
    const trimmed = blackScreenMessage.trim();
    const isDefaultBlackMsg =
      !trimmed || trimmed === '请抬头看老师 · 课堂肃静模式' || trimmed === '请抬头看老师讲课';
    return (
      <div className="yq-fade-in fixed inset-0 z-[70] flex flex-col items-center justify-center bg-[#020617] p-8 text-center text-white select-none cursor-none">
        <div className="yq-scale-in flex max-w-2xl flex-col items-center gap-5">
          <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-white/15 bg-white/8 text-amber-300 shadow-2xl">
            <EyeOff className="h-10 w-10" />
          </div>
          <h2 className="text-[38px] font-black tracking-tight text-white md:text-[46px]">
            {isDefaultBlackMsg
              ? tx('请抬头看老师讲课', 'Olha para o professor', 'Look up at the teacher')
              : tDyn(trimmed)}
          </h2>
          <p className="text-lg font-medium text-slate-400">
            {tx(
              '老师正在肃静演示，结束后屏幕会自动恢复',
              'O professor está a fazer uma demonstração. O ecrã volta automaticamente no final.',
              'Teacher demonstration in progress. Your screen will restore automatically.',
              '老師正在肅靜演示，結束後螢幕會自動恢復',
            )}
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
              ? tx('机房即将关机', 'O computador vai desligar', 'Computer shutting down soon')
              : tx('设备即将重启', 'O computador vai reiniciar', 'Computer restarting soon', '設備即將重新啟動')
            : seatLocked
              ? tx('老师已锁定本座，请举手示意', 'Lugar bloqueado pelo professor. Levanta a mão.', 'Seat locked by teacher. Raise your hand.')
              : inputLocked
                ? tx('老师已暂停本机键盘与鼠标操作', 'Teclado e rato bloqueados pelo professor', 'Keyboard & mouse locked by teacher', '老師已暫停本機鍵盤與滑鼠操作')
                : tx('请先看大屏幕听老师讲课', 'Olha para o ecrã principal e ouve o professor', 'Look at the screen and listen to the teacher', '請先看大螢幕聽老師講課')}
        </h2>
        <p className="text-lg text-slate-300">
          {powerNotice
            ? powerNotice.mode === 'shutdown'
              ? tx(
                  `老师已下发远程关机指令（约 ${powerNotice.delayS} 秒后执行），作品进度已自动保存。`,
                  `O professor agendou o encerramento em ~${powerNotice.delayS} s. O teu progresso foi guardado.`,
                  `The teacher scheduled a shutdown in ~${powerNotice.delayS}s. Your progress has been saved.`,
                  `老師已下發遠程關機指令（約 ${powerNotice.delayS} 秒後執行），作品進度已自動儲存。`,
                )
              : tx(
                  `老师已下发远程重启指令（约 ${powerNotice.delayS} 秒后执行），作品进度已自动保存。`,
                  `O professor agendou o reinício em ~${powerNotice.delayS} s. O teu progresso foi guardado.`,
                  `The teacher scheduled a restart in ~${powerNotice.delayS}s. Your progress has been saved.`,
                  `老師已下發遠程重新啟動指令（約 ${powerNotice.delayS} 秒後執行），作品進度已自動儲存。`,
                )
            : seatLocked
              ? tx(
                  '老师查看并解锁后，页面会自动恢复，积木不会丢失。',
                  'O ecrã volta automaticamente assim que o professor desbloquear. Os teus blocos estão seguros.',
                  'Your workspace will return once unlocked by the teacher. Your blocks are safe.',
                )
              : inputLocked
                ? tx(
                    '当前处于课堂演示锁键模式，解除后即可继续操作。',
                    'Modo de demonstração com entrada bloqueada. Poderás continuar assim que for libertado.',
                    'Input is locked during teacher demo. You can continue once unlocked.',
                  )
                : tx(
                    '老师恢复上课后会自动回到原画面，积木进度不会丢失。',
                    'Voltaremos ao teu ecrã assim que a aula retomar. Os teus blocos estão seguros.',
                    'Your workspace will return when class resumes. Your blocks are safe.',
                  )}
        </p>
      </div>
    </div>
  );
};

export const PhotoLightbox: React.FC<{
  photo: { label: string; t: number; url: string };
  onClose: () => void;
}> = ({ photo, onClose }) => {
  const { tx, tAnchor } = useI18n();
  const label = tAnchor(photo.label);
  return (
    <div
      className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="yq-scale-in max-w-2xl overflow-hidden rounded-3xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <img src={photo.url} alt={label} width={800} height={600} decoding="async" className="max-h-[70vh] w-full object-contain bg-[#0F172A]" />
        <div className="flex items-center justify-between px-5 py-3">
          <span className="text-base font-extrabold text-[#0F172A]">
            📷 {tx('机器人前置相机', 'Câmara Frontal do Robô', 'Robot Front Camera')} · {label}
            {tx(`（第 ${photo.t} 秒）`, ` (${photo.t}s)`, ` (${photo.t}s)`)}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="yq-btn-secondary yq-btn-sm rounded-xl px-4 py-1.5 text-sm font-bold cursor-pointer"
          >
            {tx('关闭', 'Fechar', 'Close')}
          </button>
        </div>
      </div>
    </div>
  );
};

export const ExitConfirmModal: React.FC<{
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ onCancel, onConfirm }) => {
  const { tx } = useI18n();
  return (
    <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={tx('要离开当前座位吗？', 'Queres sair deste lugar?', 'Leave this seat?')}
        className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E8F0] bg-white p-6 text-center shadow-2xl"
      >
        <h3 className="text-[22px] font-black text-[#0F172A]">
          {tx('要离开当前座位吗？', 'Queres sair deste lugar?', 'Leave this seat?')}
        </h3>
        <p className="mt-2 text-sm text-[#475569]">
          {tx(
            '积木草稿已自动保存，退出后将回到选座页面。',
            'O rascunho de blocos foi guardado automaticamente. Vais voltar à escolha de lugar.',
            'Your block draft is saved automatically. You will return to seat check-in.',
            '積木草稿已自動儲存，退出後將回到選座頁面。',
          )}
        </p>
        <div className="mt-6 flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="yq-btn-secondary student-btn flex-1 rounded-2xl font-bold cursor-pointer"
          >
            {tx('继续上课', 'Continuar Aula', 'Stay in Class')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="yq-btn-danger student-btn flex-1 rounded-2xl font-bold cursor-pointer"
          >
            {tx('退出座位', 'Sair do Lugar', 'Leave Seat')}
          </button>
        </div>
      </div>
    </div>
  );
};
