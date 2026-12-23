import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useI18n } from '../i18n';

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
  confirmLabel,
  cancelLabel,
  tone = 'primary',
  inputConfig,
  onConfirm,
  onCancel,
}) => {
  const { t } = useI18n();
  const resolvedConfirm = confirmLabel ?? t('common.confirm');
  const resolvedCancel = cancelLabel ?? t('common.cancel');
  const [val, setVal] = useState(inputConfig?.defaultValue ?? '');
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const dialogId = useId();
  const titleId = `${dialogId}-title`;
  const descId = `${dialogId}-desc`;
  const inputId = `${dialogId}-input`;
  const errId = `${dialogId}-err`;

  useEffect(() => {
    if (open) {
      prevFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setVal(inputConfig?.defaultValue ?? '');
      setBusy(false);
      setErrMsg(null);
    } else if (prevFocusRef.current) {
      const target = prevFocusRef.current;
      prevFocusRef.current = null;
      if (target.isConnected) target.focus();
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

  const iconWrap =
    tone === 'danger'
      ? 'bg-[#FEECEB] text-[#B91C1C]'
      : tone === 'warn'
        ? 'bg-[#FFF3EC] text-[#9A3412]'
        : 'bg-[#EAEFFA] text-[#0E3386]';

  return (
    <div
      className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs"
      onClick={() => !busy && onCancel()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="yq-scale-in w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3.5">
          <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconWrap}`}>
            {tone === 'primary' ? <Info className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <h3 id={titleId} className="text-lg font-black text-[#0F172A]">{title}</h3>
            <p id={descId} className="mt-1.5 text-sm leading-relaxed text-[#475569]">{description}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg p-1 text-[#616E7C] hover:bg-[#EFF3F8] cursor-pointer"
            aria-label={t('common.close')}
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        {inputConfig && (
          <div className="mt-4">
            <label htmlFor={inputId} className="block text-xs font-bold text-[#334155]">{inputConfig.label}</label>
            <input
              id={inputId}
              type={inputConfig.type ?? 'text'}
              value={val}
              onChange={(e) => setVal(e.target.value)}
              placeholder={inputConfig.placeholder}
              autoComplete={isPassword ? 'new-password' : 'off'}
              enterKeyHint="done"
              aria-invalid={Boolean(errMsg)}
              aria-describedby={errMsg ? errId : undefined}
              autoFocus
              className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm font-medium outline-none focus:border-[#0E3386] focus:bg-white"
            />
          </div>
        )}

        {errMsg && (
          <div id={errId} role="alert" className="mt-3 rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3 py-2 text-xs font-semibold text-[#B91C1C]">
            {errMsg}
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            autoFocus={!inputConfig && tone === 'danger'}
            className="yq-btn-secondary rounded-xl border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-[#EFF3F8] cursor-pointer"
          >
            {resolvedCancel}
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
                setErrMsg(err instanceof Error ? err.message : t('common.opFailed'));
              } finally {
                setBusy(false);
              }
            }}
            className={`rounded-xl px-5 py-2 text-sm font-bold transition disabled:opacity-40 cursor-pointer ${
              tone === 'danger' ? 'yq-btn-danger' : 'yq-btn-primary'
            }`}
          >
            {busy ? t('common.processing') : resolvedConfirm}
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
  const { t } = useI18n();
  const palette =
    tone === 'ok'
      ? 'bg-[#1D5C3B] border-emerald-400/30'
      : tone === 'warn'
        ? 'bg-[#9A3412] border-orange-300/30'
        : tone === 'err'
          ? 'bg-[#991B1B] border-red-300/30'
          : 'bg-[#16202A] border-white/15';
  const Icon = tone === 'ok' ? CheckCircle2 : tone === 'warn' || tone === 'err' ? AlertTriangle : Info;
  const pos =
    position === 'bottom-center'
      ? 'bottom-6 left-1/2 -translate-x-1/2'
      : 'bottom-5 right-5';

  return (
    <div
      role={tone === 'err' ? 'alert' : 'status'}
      aria-live={tone === 'err' ? 'assertive' : 'polite'}
      className={`yq-toast-in fixed z-50 flex items-center gap-2.5 rounded-2xl border text-white shadow-xl backdrop-blur-sm ${palette} ${pos} ${
        large ? 'px-5 py-3 text-[17px] font-bold' : 'px-4 py-2.5 text-sm font-semibold'
      }`}
    >
      <Icon aria-hidden="true" className="h-4.5 w-4.5 shrink-0" />
      <span>{text}</span>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="ml-1 rounded-md p-0.5 text-white/75 hover:bg-white/15 hover:text-white cursor-pointer"
          aria-label={t('common.closeToast')}
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
};
