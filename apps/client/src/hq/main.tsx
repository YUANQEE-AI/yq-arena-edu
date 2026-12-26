import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/archivo/latin-600.css';
import '@fontsource/archivo/latin-700.css';
import '@fontsource/archivo/latin-800.css';
import '../index.css';
import { HqAdminApp } from './HqAdminApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HqAdminApp />
  </React.StrictMode>,
);
