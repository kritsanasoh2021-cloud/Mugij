import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';

export const PwaUpdatePrompt: React.FC = () => {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const [swUpdated, setSwUpdated] = useState(false);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      registrationRef.current = registration;

      // Check immediately after startup so installed PWA/APK detects newly deployed versions
      window.setTimeout(() => {
        void registration.update().catch(() => {});
      }, 1500);
    },
    onRegisterError() {
      // Ignore registration failures in restricted embedded frames
    },
  });

  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;

    const hadController = Boolean(sw.controller);
    const onControllerChange = () => {
      if (hadController) {
        setSwUpdated(true);
      }
    };
    sw.addEventListener('controllerchange', onControllerChange);
    return () => {
      sw.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  useEffect(() => {
    const checkNow = () => {
      const reg = registrationRef.current;
      if (reg && navigator.onLine) {
        void reg.update().catch(() => {});
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkNow();
      }
    };

    const intervalId = window.setInterval(checkNow, 2 * 60 * 1000);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', checkNow);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', checkNow);
    };
  }, []);

  const showPrompt = needRefresh || swUpdated;
  if (!showPrompt) return null;

  const handleApplyUpdate = () => {
    if (needRefresh) {
      void updateServiceWorker(true);
    } else {
      window.location.reload();
    }
  };

  return (
    <div className="fixed bottom-3 right-3 z-50 max-w-sm rounded-xl bg-[#111723] border border-cyan-500/60 px-3.5 py-2.5 shadow-2xl flex items-center gap-3">
      <div className="flex-1 min-w-0">
        <div className="text-xs font-bold text-white">มีอัปเดตเวอร์ชันใหม่แล้ว</div>
        <div className="text-[11px] text-slate-300 mt-0.5">
          กดรีโหลดเพื่อใช้งานการแก้ไขล่าสุดทันที
        </div>
      </div>
      <button
        type="button"
        onClick={handleApplyUpdate}
        className="h-8 px-3 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white flex items-center gap-1.5 shrink-0 cursor-pointer"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        <span>อัปเดตทันที</span>
      </button>
      <button
        type="button"
        onClick={() => {
          setNeedRefresh(false);
          setSwUpdated(false);
        }}
        className="p-1 rounded hover:bg-[#1E273B] text-slate-400 hover:text-white shrink-0 cursor-pointer"
        aria-label="ปิดการแจ้งเตือนอัปเดต"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
