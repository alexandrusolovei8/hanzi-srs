import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { themeControl } from './platform/theme.ts';
// Latin + pinyin typeface (OFL), bundled so it works offline (woff2 is precached).
import '@fontsource-variable/atkinson-hyperlegible-next';
import './index.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found');
}

// Before the first render, so a forced theme does not flash the system's one.
themeControl.set(themeControl.read());

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
