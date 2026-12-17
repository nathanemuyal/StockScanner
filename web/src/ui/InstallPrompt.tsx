import { useEffect, useState } from "react";

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "installPromptDismissed";

const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

/**
 * "Install the app" helper. Android/Chrome: a button that fires the browser's own install prompt.
 * iPhone/iPad (no such API): a short how-to (Share -> Add to Home Screen). Hidden once installed or dismissed.
 */
export default function InstallPrompt() {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  const [hidden, setHidden] = useState(() => isStandalone() || localStorage.getItem(DISMISS_KEY) === "1");

  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setEvt(e as InstallEvent); };
    const onInstalled = () => { setEvt(null); setHidden(true); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);

  const dismiss = () => { localStorage.setItem(DISMISS_KEY, "1"); setHidden(true); };
  if (hidden || (!evt && !isIos())) return null;

  return (
    <div className="notice notice-info install-prompt" role="status">
      <strong>התקנת האפליקציה בטלפון</strong>
      {evt ? (
        <div>
          <button type="button" onClick={async () => { await evt.prompt(); const r = await evt.userChoice; if (r.outcome === "accepted") setHidden(true); setEvt(null); }}>
            התקן עכשיו
          </button>
        </div>
      ) : (
        <div>בספארי: לחצו על כפתור השיתוף (הריבוע עם החץ) ואז "הוסף למסך הבית".</div>
      )}
      <button type="button" onClick={dismiss} aria-label="סגור">לא עכשיו</button>
    </div>
  );
}
