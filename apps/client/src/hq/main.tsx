import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/archivo/latin-600.css';
import '@fontsource/archivo/latin-700.css';
import '@fontsource/archivo/latin-800.css';
import '../index.css';
import { HqAdminApp } from './HqAdminApp';

const HqPublicCheckoutPage = React.lazy(() =>
  import('./HqPublicCheckoutPage').then((m) => ({ default: m.HqPublicCheckoutPage })),
);

function resolveCheckoutPaymentId(): string | null {
  const m = /\/pay\/([^/?#]+)/.exec(window.location.pathname);
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

const checkoutPaymentId = resolveCheckoutPaymentId();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {checkoutPaymentId ? (
      <Suspense fallback={<div className="p-12 text-center text-sm text-[#64748B]">正在加载安全收银台…</div>}>
        <HqPublicCheckoutPage paymentId={checkoutPaymentId} />
      </Suspense>
    ) : (
      <HqAdminApp />
    )}
  </React.StrictMode>,
);
