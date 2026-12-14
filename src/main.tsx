import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        // Periodically check for updated app bundles when online
        window.setInterval(() => {
          if (navigator.onLine) {
            void registration.update().catch(() => {});
          }
        }, 60 * 60 * 1000);
      }
    },
    onRegisterError(err) {
      console.warn('Service worker registration skipped:', err);
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
