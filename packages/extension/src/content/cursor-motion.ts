export interface Point2D {
  x: number;
  y: number;
}

export interface CursorMotionHandle {
  cancel: () => void;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// 二次贝塞尔弧线 + 轻量过冲收敛轨迹，模拟真实人工光标移动
export function animateCursorBezier(
  from: Point2D,
  to: Point2D,
  options: {
    durationMs?: number;
    onUpdate: (pos: Point2D) => void;
    onComplete?: () => void;
  }
): CursorMotionHandle {
  const duration = options.durationMs ?? 420;
  if (prefersReducedMotion() || Math.hypot(to.x - from.x, to.y - from.y) < 4) {
    options.onUpdate(to);
    options.onComplete?.();
    return { cancel: () => {} };
  }

  let rafId = 0;
  let cancelled = false;
  const startTime = performance.now();

  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const ctrlX = (from.x + to.x) * 0.5 + dy * 0.16;
  const ctrlY = (from.y + to.y) * 0.5 - Math.abs(dx) * 0.18 - 18;

  // 轻微过冲点，增加自然惯性感
  const dist = Math.max(1, Math.hypot(dx, dy));
  const overshootDist = Math.min(8, dist * 0.04);
  const overshootTarget: Point2D = {
    x: to.x + (dx / dist) * overshootDist,
    y: to.y + (dy / dist) * overshootDist
  };

  const step = (now: number) => {
    if (cancelled) return;
    const rawT = Math.min(1, (now - startTime) / duration);

    if (rawT < 0.85) {
      const localT = rawT / 0.85;
      const ease = 1 - Math.pow(1 - localT, 3);
      const inv = 1 - ease;
      const x =
        inv * inv * from.x +
        2 * inv * ease * ctrlX +
        ease * ease * overshootTarget.x;
      const y =
        inv * inv * from.y +
        2 * inv * ease * ctrlY +
        ease * ease * overshootTarget.y;
      options.onUpdate({ x, y });
      rafId = requestAnimationFrame(step);
    } else if (rawT < 1) {
      const settleT = (rawT - 0.85) / 0.15;
      const ease = 1 - Math.pow(1 - settleT, 2);
      const x = overshootTarget.x + (to.x - overshootTarget.x) * ease;
      const y = overshootTarget.y + (to.y - overshootTarget.y) * ease;
      options.onUpdate({ x, y });
      rafId = requestAnimationFrame(step);
    } else {
      options.onUpdate(to);
      options.onComplete?.();
    }
  };

  rafId = requestAnimationFrame(step);

  return {
    cancel: () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    }
  };
}
