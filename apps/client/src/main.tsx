import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/archivo/latin-500.css';
import '@fontsource/archivo/latin-600.css';
import '@fontsource/archivo/latin-700.css';
import '@fontsource/archivo/latin-800.css';
import '@fontsource/archivo/latin-900.css';
import App from './App';
import { initTauriDesktopBridge } from './api/tauri-bridge';
import './index.css';

initTauriDesktopBridge();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
