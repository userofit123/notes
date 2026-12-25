// A small tap of the phone's vibration (a long press that opened a menu). Nothing where there is none.
let last = 0;
export function haptic() {
  const now = Date.now();
  if (now - last < 60) return;
  last = now;
  try { navigator.vibrate?.(10); } catch { /* not allowed here */ }
}
