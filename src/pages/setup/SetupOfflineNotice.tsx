import { useLayoutEffect, useRef } from 'react';
import { Alert } from '@/shared/ui';

const protectedElements =
  'nav, h1, h1 + p, button, a[href], label, input, select, textarea, [contenteditable="true"], .setup-price-notice, [role="alert"]';
const message =
  'Sin conexión. Puedes seguir preparando tu selección, pero necesitas conexión para guardarla en tu catálogo.';

/** Local, non-interactive notice. Its only announcement is independent of visual placement. */
export function SetupOfflineNotice({ active }: { active: boolean }) {
  const railRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const rail = railRef.current;
    const notice = noticeRef.current;
    const setup = rail?.parentElement;
    if (!active || !rail || !notice || !setup) return;

    const viewport = window.visualViewport;
    const gap = 8; // Keep the focus outline clear as well as the control itself.
    const place = () => {
      const bounds = rail.getBoundingClientRect();
      const activeElement = document.activeElement;
      const visibleTop = viewport ? viewport.offsetTop + gap : bounds.top;
      const visibleBottom = viewport ? viewport.offsetTop + viewport.height - gap : bounds.bottom;
      const visibleLeft = viewport ? viewport.offsetLeft + gap : bounds.left;
      const visibleRight = viewport ? viewport.offsetLeft + viewport.width - gap : bounds.right;
      let top = Math.max(bounds.top, visibleTop);
      const height = notice.offsetHeight;
      const right = Math.min(bounds.right, visibleRight);
      const left = right - notice.offsetWidth;
      const blockers = [...setup.querySelectorAll(protectedElements), activeElement]
        .flatMap((element) => (element ? [element.getBoundingClientRect()] : []))
        .filter(
          (rect) =>
            rect.width &&
            rect.height &&
            rect.bottom > top - gap &&
            rect.top < visibleBottom + gap &&
            rect.right > left - gap &&
            rect.left < right + gap,
        )
        .sort((a, b) => a.top - b.top);
      for (const rect of blockers) {
        if (top + height + gap <= rect.top) break;
        if (top < rect.bottom + gap) top = rect.bottom + gap;
      }
      const fits =
        left >= Math.max(bounds.left, visibleLeft) &&
        top + height <= Math.min(bounds.bottom, visibleBottom);
      notice.style.visibility =
        fits && !activeElement?.closest('[aria-modal="true"]') ? 'visible' : 'hidden';
      notice.style.transform = `translate(${right - bounds.right}px, ${top - bounds.top}px)`;
    };

    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(setup);
    observer.observe(notice);
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    place();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('focusout', schedule);
      viewport?.removeEventListener('resize', schedule);
      viewport?.removeEventListener('scroll', schedule);
    };
  }, [active]);

  return (
    <>
      <p id="setup-offline-status" role="status" aria-atomic="true" className="sr-only">
        {active ? message : ''}
      </p>
      {active && (
        <div
          ref={railRef}
          aria-hidden="true"
          className="pointer-events-none fixed inset-[calc(0.75rem+env(safe-area-inset-top))_calc(0.75rem+env(safe-area-inset-right))_calc(0.75rem+env(safe-area-inset-bottom))_calc(0.75rem+env(safe-area-inset-left))] z-(--z-toast) overflow-hidden no-print"
        >
          <div
            ref={noticeRef}
            className="setup-offline-notice invisible absolute top-0 right-0 w-max max-w-full"
          >
            <Alert tone="warning" role="none" className="items-center gap-2 px-3 py-2 text-xs">
              <span className="font-semibold">Sin conexión</span>
              {' · Guardado en pausa'}
            </Alert>
          </div>
        </div>
      )}
    </>
  );
}
