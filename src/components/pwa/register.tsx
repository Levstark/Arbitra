'use client';
import { useEffect } from 'react';
export function RegisterPwa() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !window.isSecureContext || !('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {
      // Offline support is optional; registration failure must not stop the application.
    });
  }, []);
  return null;
}
