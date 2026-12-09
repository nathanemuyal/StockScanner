/**
 * Short confirmation when a code is accepted: a vibration where supported (Android) and a beep (iPhone has no
 * vibration API). The beep is synthesised with Web Audio: no sound file, works offline. iOS only lets audio start
 * from a user gesture, so the audio context is unlocked on the first tap anywhere in the app.
 */
let ctx: AudioContext | null = null;

function unlock() {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx ??= new Ctor();
    if (ctx.state === "suspended") void ctx.resume();
  } catch { /* no audio */ }
}

if (typeof window !== "undefined") window.addEventListener("pointerdown", unlock, { capture: true, passive: true });

export function scanFeedback(): void {
  try { navigator.vibrate?.(60); } catch { /* not supported */ }
  try {
    if (!ctx || ctx.state !== "running") return;
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.frequency.value = 1760;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.1);
  } catch { /* no audio */ }
}
