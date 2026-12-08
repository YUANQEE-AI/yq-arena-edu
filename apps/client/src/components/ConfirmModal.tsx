import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger' | 'warn';
  /** 若提供，需输入匹配文本或新密码 */
  inputConfig?: {
    label: string;
    placeholder?: string;
    defaultValue?: string;
    type?: 'text' | 'password';
    mustMatch?: string;
    minLength?: number;
  };
  onConfirm: (inputValue?: string) => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'primary',
  inputConfig,
  onConfirm,
  onCancel,
}) => {
  const [val, setVal] = useState(inputConfig?.defaultValue ?? '');
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setVal(inputConfig?.defaultValue ?? '');
      setBusy(false);
      setErrMsg(null);
    }
  }, [open, inputConfig?.defaultValue]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const isPassword = inputConfig?.type === 'password';
  const compareVal = isPassword ? val : val.trim();
  const disabledConfirm =
    busy ||
    (inputConfig?.mustMatch !== undefined && compareVal !== inputConfig.mustMatch) ||
    (inputConfig?.minLength !== undefined && compareVal.length < inputConfig.minLength);

  const btnCls =
    tone === 'danger'
      ? 'bg-[#B91C1C] hover:bg-[#991B1B] text-white'
      : tone === 'warn'
        ? 'bg-[#E65A1C] hover:bg-[#C2450E] text-white'
        : 'bg-[#0E3386] hover:bg-[#0A2666] text-white';

  const iconWrap =
    tone === 'danger'
      ? 'bg-[#FEECEB] text-[#B91C1C]'
      : tone === 'warn'
        ? 'bg-[#FDF0E9] text-[#C2450E]'
        : 'bg-[#EAF0FB] text-[#0E3386]';

  return (
    <div
      className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#1B222A]/45 p-4 backdrop-blur-xs"
      onClick={() => !busy && onCancel()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="yq-scale-in w-full max-w-md rounded-2xl border border-[#DCD9CF] bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3.5">
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconWrap}`}>
            {tone === 'primary' ? <Info className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-black text-[#1B222A]">{title}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[#52606D]">{description}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg p-1 text-[#616E7C] hover:bg-[#EFECE5] cursor-pointer"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {inputConfig && (
          <div className="mt-4">
            <label className="block text-xs font-bold text-[#334155]">{inputConfig.label}</label>
            <input
              type={inputConfig.type ?? 'text'}
              value={val}
              onChange={(e) => setVal(e.target.value)}
              placeholder={inputConfig.placeholder}
              autoFocus
              className="mt-1.5 w-full rounded-xl border border-[#DCD9CF] bg-[#FAF9F6] px-3.5 py-2.5 text-sm font-medium outline-none focus:border-[#0E3386] focus:bg-white"
            />
          </div>
        )}

        {errMsg && (
          <div className="mt-3 rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3 py-2 text-xs font-semibold text-[#B91C1C]">
            {errMsg}
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-xl border border-[#DCD9CF] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-[#EFECE5] cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={disabledConfirm}
            onClick={async () => {
              setBusy(true);
              setErrMsg(null);
              try {
                await onConfirm(inputConfig ? (isPassword ? val : val.trim()) : undefined);
              } catch (err) {
                setErrMsg(err instanceof Error ? err.message : '操作失败，请重试');
              } finally {
                setBusy(false);
              }
            }}
            className={`rounded-xl px-5 py-2 text-sm font-bold shadow-xs transition disabled:opacity-40 cursor-pointer ${btnCls}`}
          >
            {busy ? '处理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export const ToastBanner: React.FC<{
  text: string;
  tone: 'ok' | 'warn' | 'info' | 'err';
  position?: 'bottom-center' | 'bottom-right';
  large?: boolean;
  onClose?: () => void;
}> = ({ text, tone, position = 'bottom-right', large = false, onClose }) => {
  const palette =
    tone === 'ok'
      ? 'bg-[#1D5C3B] border-emerald-400/30'
      : tone === 'warn'
        ? 'bg-[#B83E0A] border-orange-300/30'
        : tone === 'err'
          ? 'bg-[#991B1B] border-red-300/30'
          : 'bg-[#252C34] border-white/15';
  const Icon = tone === 'ok' ? CheckCircle2 : tone === 'warn' || tone === 'err' ? AlertTriangle : Info;
  const pos =
    position === 'bottom-center'
      ? 'bottom-6 left-1/2 -translate-x-1/2'
      : 'bottom-5 right-5';

  return (
    <div
      role="status"
      className={`yq-toast-in fixed z-50 flex items-center gap-2.5 rounded-2xl border text-white shadow-xl backdrop-blur-sm ${palette} ${pos} ${
        large ? 'px-5 py-3 text-[17px] font-bold' : 'px-4 py-2.5 text-sm font-semibold'
      }`}
    >
      <Icon className="h-4.5 w-4.5 shrink-0" />
      <span>{text}</span>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="ml-1 rounded-md p-0.5 text-white/75 hover:bg-white/15 hover:text-white cursor-pointer"
          aria-label="关闭提示"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
};
