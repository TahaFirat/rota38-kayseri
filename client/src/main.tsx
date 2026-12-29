import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/theme.css';
import App from './App';

// Clear any stale V1 Service Worker / Workbox precaches once so V2 updates always render immediately
const SW_CLEAN_KEY = 'rota38_sw_v2_cleaned';
if (typeof window !== 'undefined' && !localStorage.getItem(SW_CLEAN_KEY)) {
  localStorage.setItem(SW_CLEAN_KEY, '1');
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
  }
  if ('caches' in window) {
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .catch(() => {});
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
