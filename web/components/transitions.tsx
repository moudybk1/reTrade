'use client';

import { gsap } from 'gsap';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { labelFor } from './three/scenes';

const BARS = 6;
const ORDER = ['/', '/trade', '/delta', '/markets', '/limit', '/loop', '/history'];

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * GSAP page transitions for the App Router.
 *
 * Every internal link click is intercepted (capture phase, so Next's <Link> sees
 * `defaultPrevented` and stands down). A curtain of bars wipes up, the route is
 * pushed, and once the new page has mounted the curtain wipes away while the
 * page's own blocks rise into place.
 */
export function PageTransitions({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const page = useRef<HTMLDivElement>(null);
  const curtain = useRef<HTMLDivElement>(null);
  const covering = useRef(false);
  const busy = useRef(false);
  const firstPaint = useRef(true);
  const [dest, setDest] = useState('');
  const pathRef = useRef(path);
  pathRef.current = path;

  // ---------- leave: intercept internal navigation ----------
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || !a.href) return;
      if ((a.target && a.target !== '_self') || a.hasAttribute('download') || a.dataset.noTransition !== undefined) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === pathRef.current) return; // same page (hash jumps, re-clicks)

      e.preventDefault();
      if (busy.current) return;
      const href = url.pathname + url.search + url.hash;

      if (reducedMotion() || !curtain.current) {
        router.push(href);
        return;
      }
      busy.current = true;
      setDest(url.pathname);
      const bars = curtain.current.querySelectorAll<HTMLElement>('[data-bar]');
      const label = curtain.current.querySelectorAll<HTMLElement>('[data-curtain-label]');
      gsap.killTweensOf([bars, label]);
      gsap.set(curtain.current, { visibility: 'visible' });
      const tl = gsap.timeline({
        onComplete: () => {
          covering.current = true;
          router.push(href);
          // safety net: never leave the curtain down if the route never changes
          window.setTimeout(() => {
            if (covering.current) reveal();
          }, 6000);
        },
      });
      if (page.current) {
        tl.to(page.current, { y: -36, opacity: 0, filter: 'blur(6px)', duration: 0.5, ease: 'power3.in' }, 0);
      }
      tl.fromTo(
        bars,
        { scaleY: 0, transformOrigin: '50% 100%' },
        { scaleY: 1, duration: 0.62, ease: 'expo.inOut', stagger: { each: 0.055, from: 'start' } },
        0,
      );
      tl.fromTo(label, { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'power3.out', stagger: 0.06 }, 0.32);
    }
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  // ---------- enter: the new route has rendered ----------
  function reveal() {
    const el = page.current;
    const reduce = reducedMotion();
    if (el) {
      gsap.killTweensOf(el);
      // Clear, don't set: GSAP leaves `transform: translate(0, 0)` behind, which would make this
      // wrapper the containing block of every position:fixed element inside the page.
      gsap.set(el, { clearProps: 'transform,opacity,filter' });
      const blocks = el.querySelectorAll<HTMLElement>('[data-reveal]');
      const root = el.children.length === 1 ? el.children[0] : el;
      const targets = blocks.length > 0 ? blocks : root.children;
      if (!reduce) {
        gsap.fromTo(
          targets,
          { y: 48, opacity: 0, rotateX: -8, transformPerspective: 900 },
          {
            y: 0,
            opacity: 1,
            rotateX: 0,
            duration: 0.95,
            ease: 'power4.out',
            stagger: 0.075,
            delay: covering.current ? 0.28 : 0.05,
            clearProps: 'transform,opacity',
          },
        );
      }
    }
    const c = curtain.current;
    if (c && covering.current) {
      const bars = c.querySelectorAll<HTMLElement>('[data-bar]');
      const label = c.querySelectorAll<HTMLElement>('[data-curtain-label]');
      gsap.to(label, { y: -30, opacity: 0, duration: 0.35, ease: 'power2.in' });
      gsap.to(bars, {
        scaleY: 0,
        transformOrigin: '50% 0%',
        duration: 0.7,
        ease: 'expo.inOut',
        stagger: { each: 0.05, from: 'end' },
        delay: 0.1,
        onComplete: () => {
          gsap.set(c, { visibility: 'hidden' });
        },
      });
    }
    covering.current = false;
    busy.current = false;
  }

  useLayoutEffect(() => {
    if (firstPaint.current) {
      firstPaint.current = false;
      // first load: just let the page rise in under the arriving particle field
      reveal();
      return;
    }
    reveal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  const idx = Math.max(0, ORDER.indexOf(dest));

  return (
    <>
      <div ref={page} data-page className="relative flex w-full flex-1 flex-col">
        {children}
      </div>
      <div ref={curtain} className="curtain" aria-hidden>
        <div className="curtain-bars">
          {Array.from({ length: BARS }, (_, i) => (
            <span key={i} data-bar className="curtain-bar" />
          ))}
        </div>
        <div className="curtain-label">
          <span data-curtain-label className="curtain-index">
            {String(idx + 1).padStart(2, '0')} / {String(ORDER.length).padStart(2, '0')}
          </span>
          <span data-curtain-label className="curtain-title">
            {labelFor(dest)}
          </span>
        </div>
      </div>
    </>
  );
}
