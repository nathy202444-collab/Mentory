import { useCallback, useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __mentoryDeferredInstallPrompt?: BeforeInstallPromptEvent | null;
    __mentoryPwaInstalled?: boolean;
  }
}

function checkIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    Boolean(window.__mentoryPwaInstalled) ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    nav.standalone === true
  );
}

function checkIsEmbeddedFrame(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    typeof window !== 'undefined' ? window.__mentoryDeferredInstallPrompt || null : null,
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(checkIsStandalone);
  const [isEmbeddedFrame] = useState<boolean>(checkIsEmbeddedFrame);

  useEffect(() => {
    // Sync in case global listener captured the prompt between initial render and effect
    if (window.__mentoryDeferredInstallPrompt && !deferredPrompt) {
      setDeferredPrompt(window.__mentoryDeferredInstallPrompt);
    }
    if (checkIsStandalone()) {
      setIsInstalled(true);
    }

    const media = window.matchMedia('(display-mode: standalone)');
    const handleMediaChange = () => setIsInstalled(checkIsStandalone());

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__mentoryDeferredInstallPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handleGlobalPromptReady = () => {
      setDeferredPrompt(window.__mentoryDeferredInstallPrompt || null);
    };

    const handleAppInstalled = () => {
      window.__mentoryDeferredInstallPrompt = null;
      window.__mentoryPwaInstalled = true;
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    media.addEventListener('change', handleMediaChange);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('mentory:pwa-prompt-ready', handleGlobalPromptReady);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('mentory:pwa-installed', handleAppInstalled);

    return () => {
      media.removeEventListener('change', handleMediaChange);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('mentory:pwa-prompt-ready', handleGlobalPromptReady);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('mentory:pwa-installed', handleAppInstalled);
    };
  }, [deferredPrompt]);

  const promptInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const activePrompt = deferredPrompt || window.__mentoryDeferredInstallPrompt || null;
    if (!activePrompt) return 'unavailable';
    try {
      await activePrompt.prompt();
      const { outcome } = await activePrompt.userChoice;
      window.__mentoryDeferredInstallPrompt = null;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        window.__mentoryPwaInstalled = true;
        setIsInstalled(true);
      }
      return outcome;
    } catch {
      window.__mentoryDeferredInstallPrompt = null;
      setDeferredPrompt(null);
      return 'unavailable';
    }
  }, [deferredPrompt]);

  return {
    isInstalled,
    isEmbeddedFrame,
    canPromptInstall: Boolean(deferredPrompt || (typeof window !== 'undefined' && window.__mentoryDeferredInstallPrompt)) && !isInstalled,
    promptInstall,
  };
}
