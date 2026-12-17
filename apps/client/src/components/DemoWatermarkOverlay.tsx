import React, { useEffect, useRef } from 'react';

/**
 * PRD V2.0 3.1 / 3.3：DEMO-KIT 便携演示盒防移除斜向半透明水印
 * 使用 Canvas 纹理平铺 + 防死循环 MutationObserver（仅在被删除或样式被篡改时断连恢复）防 F12 删除或隐藏。
 */
export const DemoWatermarkOverlay: React.FC<{
  text?: string | null;
  dark?: boolean;
}> = ({ text, dark = false }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const clean = (text ?? '').trim();
    const host = hostRef.current;
    if (!clean || !host) return;

    const buildBgDataUrl = (): string => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 420;
        canvas.height = 240;
        const ctx = canvas.getContext('2d');
        if (!ctx) return '';
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((-24 * Math.PI) / 180);
        ctx.font = '700 16px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillStyle = dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.11)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(clean, 0, -10);
        ctx.font = '600 11px monospace';
        ctx.fillText('DEMO-KIT · NOT FOR RESALE', 0, 14);
        return canvas.toDataURL('image/png');
      } catch {
        return '';
      }
    };

    const dataUrl = buildBgDataUrl();
    const layerId = 'yq-demo-watermark-layer';
    const expectedCss =
      [
        'position:fixed',
        'inset:0',
        'z-index:9998',
        'pointer-events:none',
        'user-select:none',
        'display:block',
        'visibility:visible',
        'opacity:1',
        'width:100vw',
        'height:100vh',
        dataUrl ? `background-image:url("${dataUrl}")` : '',
        'background-repeat:repeat',
        'background-size:420px 240px',
      ]
        .filter(Boolean)
        .join(' !important;') + ' !important;';

    const observerInit: MutationObserverInit = {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden'],
    };

    const isHostTampered = (): boolean => {
      if (host.hidden) return true;
      const cs = window.getComputedStyle(host);
      return cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.9;
    };

    const isLayerTampered = (el: HTMLDivElement | null): boolean => {
      if (!el || !host.contains(el)) return true;
      if (el.hidden) return true;
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.9) return true;
      if (dataUrl && (!el.style.backgroundImage || el.style.backgroundImage === 'none')) return true;
      return false;
    };

    let disposed = false;
    const observer = new MutationObserver(() => {
      if (!disposed) ensureLayer();
    });

    const ensureLayer = () => {
      if (disposed || !host) return;
      const existing = host.querySelector(`[data-yq-wm="${layerId}"]`) as HTMLDivElement | null;
      const needHostFix = isHostTampered();
      const needLayerFix = isLayerTampered(existing);
      if (!needHostFix && !needLayerFix) return;

      observer.disconnect();
      try {
        if (needHostFix) {
          host.hidden = false;
          host.style.setProperty('display', 'block', 'important');
          host.style.setProperty('visibility', 'visible', 'important');
          host.style.setProperty('opacity', '1', 'important');
        }
        let el = existing;
        if (!el || !host.contains(el)) {
          el = document.createElement('div');
          el.setAttribute('data-yq-wm', layerId);
          el.setAttribute('aria-hidden', 'true');
          host.appendChild(el);
        }
        if (needLayerFix) {
          el.hidden = false;
          el.style.cssText = expectedCss;
        }
      } finally {
        observer.takeRecords();
        if (!disposed) observer.observe(host, observerInit);
      }
    };

    ensureLayer();
    observer.observe(host, observerInit);
    const interval = window.setInterval(ensureLayer, 2000);

    return () => {
      disposed = true;
      observer.disconnect();
      window.clearInterval(interval);
      const existing = host.querySelector(`[data-yq-wm="${layerId}"]`);
      existing?.remove();
    };
  }, [text, dark]);

  if (!text?.trim()) return null;

  return (
    <div
      ref={hostRef}
      data-testid="demo-watermark-host"
      className="pointer-events-none fixed inset-0 z-[9998] select-none"
    />
  );
};
