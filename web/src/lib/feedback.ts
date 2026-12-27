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

function beep(hz: number, seconds: number, after = 0, volume = 0.15) {
  try {
    if (!ctx || ctx.state !== "running") return;
    const osc = ctx.createOscillator(), gain = ctx.createGain(), t = ctx.currentTime + after;
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + seconds + 0.01);
  } catch { /* no audio */ }
}

export function scanFeedback(): void {
  try { navigator.vibrate?.(60); } catch { /* not supported */ }
  beep(1760, 0.09);
}

/** An alert for the admin: longer and louder than a scan. */
export function alertFeedback(): void {
  try { navigator.vibrate?.([250, 120, 250]); } catch { /* not supported */ }
  [0, 0.35, 0.7].forEach((after) => beep(880, 0.25, after, 0.4));
}
