import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { DisplayZoneProvider } from './displayZone';
import { LangProvider, ThemeProvider } from './i18n';
import './style.css';

const root = document.getElementById('root');
if (!root) {
  throw new Error('missing #root element');
}

createRoot(root).render(
  <React.StrictMode>
    <ThemeProvider>
      <LangProvider>
        <DisplayZoneProvider>
          <App />
        </DisplayZoneProvider>
      </LangProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
