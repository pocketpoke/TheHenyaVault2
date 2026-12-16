'use client';

import { useEffect, useRef } from 'react';

export function NewYearCursor() {
  const layer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const particles = Array.from(layer.current?.children ?? []) as HTMLElement[];
    if (!particles.length) return;
    let index = 0;
    let lastSpark = 0;

    function sparkle(event: PointerEvent) {
      if (event.pointerType !== 'mouse' || event.timeStamp - lastSpark < 36) return;
      lastSpark = event.timeStamp;

      const spark = particles[index];
      index = (index + 1) % particles.length;
      spark.getAnimations().forEach(animation => animation.cancel());

      const x = event.clientX + 4;
      const y = event.clientY + 5;
      const drift = (Math.random() - .5) * 24;
      spark.animate([
        { opacity: .95, transform: `translate(${x}px, ${y}px) scale(.85)` },
        { opacity: .65, offset: .35 },
        { opacity: 0, transform: `translate(${x + drift}px, ${y + 18}px) rotate(45deg) scale(.25)` },
      ], { duration: 360, easing: 'ease-out' });
    }

    window.addEventListener('pointermove', sparkle, { passive: true });
    return () => {
      window.removeEventListener('pointermove', sparkle);
      particles.forEach(spark => spark.getAnimations().forEach(animation => animation.cancel()));
    };
  }, []);

  return <div ref={layer} className="new-year-cursor" aria-hidden="true">
    {Array.from({ length: 10 }, (_, index) => <i key={index} />)}
  </div>;
}
