import { useCallback, useEffect, useState } from 'react';

interface WebkitDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

function getFullscreenElement(): Element | null {
  const doc = document as WebkitDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function detectIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export interface FullscreenState {
  isFullscreen: boolean;
  canFullscreen: boolean;
  isIosSafari: boolean;
  iosHintVisible: boolean;
  dismissIosHint: () => void;
  toggleFullscreen: () => Promise<void>;
}

export function useFullscreen(): FullscreenState {
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(getFullscreenElement()) : false
  );
  const [iosHintVisible, setIosHintVisible] = useState(false);

  const isIosSafari = detectIosSafari();
  const canFullscreen =
    typeof document !== 'undefined' &&
    Boolean(
      document.fullscreenEnabled ||
        (document as WebkitDocument).webkitFullscreenEnabled ||
        typeof document.documentElement.requestFullscreen === 'function' ||
        typeof (document.documentElement as WebkitElement).webkitRequestFullscreen === 'function'
    );

  useEffect(() => {
    const sync = () => {
      setIsFullscreen(Boolean(getFullscreenElement()));
      window.setTimeout(() => {
        window.dispatchEvent(new Event('resize'));
      }, 120);
    };

    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  const dismissIosHint = useCallback(() => setIosHintVisible(false), []);

  const toggleFullscreen = useCallback(async () => {
    const doc = document as WebkitDocument;
    const root = document.documentElement as WebkitElement;

    if (!canFullscreen) {
      if (isIosSafari) setIosHintVisible(true);
      return;
    }

    try {
      if (getFullscreenElement()) {
        if (typeof doc.exitFullscreen === 'function') {
          await doc.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          await doc.webkitExitFullscreen();
        }
      } else {
        if (typeof root.requestFullscreen === 'function') {
          await root.requestFullscreen({ navigationUI: 'hide' });
        } else if (typeof root.webkitRequestFullscreen === 'function') {
          await root.webkitRequestFullscreen();
        }
        const orientationApi = screen.orientation as ScreenOrientation & {
          lock?: (orientation: string) => Promise<void>;
        };
        if (typeof orientationApi?.lock === 'function') {
          try {
            await orientationApi.lock('landscape');
          } catch {
            // Ignora em desktop ou navegadores sem suporte
          }
        }
      }
    } catch {
      if (isIosSafari) setIosHintVisible(true);
    }
  }, [canFullscreen, isIosSafari]);

  return {
    isFullscreen,
    canFullscreen,
    isIosSafari,
    iosHintVisible,
    dismissIosHint,
    toggleFullscreen,
  };
}
