// Small confetti burst with no library: coloured pieces fly out from a point
// and fall, then are removed. Skipped for people who ask for reduced motion.
const COLORS = ['#f59e0b', '#ef4444', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#facc15'];

export function confettiBurst(originX: number, originY: number, pieces = 90): void {
  if (typeof document === 'undefined') return;
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  } catch {
    // matchMedia unavailable: go ahead with the burst.
  }

  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  Object.assign(layer.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '3000', overflow: 'hidden' });
  document.body.appendChild(layer);

  let longest = 0;
  for (let i = 0; i < pieces; i++) {
    const piece = document.createElement('span');
    const size = 6 + Math.random() * 6;
    const round = Math.random() < 0.3;
    Object.assign(piece.style, {
      position: 'absolute',
      left: `${originX}px`,
      top: `${originY}px`,
      width: `${size}px`,
      height: `${round ? size : size * 0.45}px`,
      background: COLORS[i % COLORS.length],
      borderRadius: round ? '50%' : '2px',
      willChange: 'transform, opacity'
    });
    layer.appendChild(piece);

    // Fly out in all directions, mostly upward, then fall under "gravity".
    const angle = (Math.random() * Math.PI * 2);
    const speed = 120 + Math.random() * 260;
    const dx = Math.cos(angle) * speed;
    const up = Math.sin(angle) * speed - 140;
    const fall = 320 + Math.random() * 260;
    const spin = (Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 720);
    const duration = 1100 + Math.random() * 700;
    longest = Math.max(longest, duration);

    piece.animate([
      { transform: 'translate(-50%, -50%) rotate(0deg)', opacity: 1 },
      { transform: `translate(calc(-50% + ${dx * 0.7}px), calc(-50% + ${up}px)) rotate(${spin * 0.5}deg)`, opacity: 1, offset: 0.35 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${up + fall}px)) rotate(${spin}deg)`, opacity: 0 }
    ], { duration, easing: 'cubic-bezier(0.2, 0.7, 0.4, 1)', fill: 'forwards' });
  }

  window.setTimeout(() => layer.remove(), longest + 100);
}
