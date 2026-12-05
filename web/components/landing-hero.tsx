'use client';

import { ArrowRight, ArrowUpRight } from '@phosphor-icons/react';
import { gsap } from 'gsap';
import Link from 'next/link';
import { appHref } from '@/lib/config';
import { useEffect, useRef } from 'react';

/** Full-viewport cinematic hero. The particle globe sits to the right (see three/scenes.ts). */
export function LandingHero() {
  const root = useRef<HTMLElement>(null);
  const cta = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: 'expo.out' }, delay: 0.25 });
      tl.from('.hero-title .line > span', { yPercent: 110, rotate: 4, duration: 1.3, stagger: 0.12 })
        .from('[data-hero="copy"]', { y: 24, opacity: 0, duration: 1 }, '-=0.9')
        .from('[data-hero="cta"] > *', { y: 20, opacity: 0, duration: 0.9, stagger: 0.08 }, '-=0.8');
    }, el);
    return () => ctx.revert();
  }, []);

  // magnetic primary CTA
  useEffect(() => {
    const b = cta.current;
    if (!b || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const xTo = gsap.quickTo(b, 'x', { duration: 0.5, ease: 'power3.out' });
    const yTo = gsap.quickTo(b, 'y', { duration: 0.5, ease: 'power3.out' });
    function move(e: PointerEvent) {
      const r = b!.getBoundingClientRect();
      xTo((e.clientX - (r.left + r.width / 2)) * 0.28);
      yTo((e.clientY - (r.top + r.height / 2)) * 0.4);
    }
    function leave() {
      xTo(0);
      yTo(0);
    }
    b.addEventListener('pointermove', move);
    b.addEventListener('pointerleave', leave);
    return () => {
      b.removeEventListener('pointermove', move);
      b.removeEventListener('pointerleave', leave);
    };
  }, []);

  return (
    <section ref={root} className="relative flex min-h-[calc(100dvh-76px)] flex-col justify-center overflow-hidden">
      <div className="mx-auto w-full max-w-[1480px] px-5 pt-10 pb-24 sm:px-8 lg:px-12">
        <div className="max-w-[820px]">
          <h1 className="hero-title text-fg">
            <span className="line">
              <span>One risk cap.</span>
            </span>
            <span className="line">
              <span>Every bot.</span>
            </span>
            <span className="line">
              <span className="text-mint">Two seconds.</span>
            </span>
          </h1>

          <p data-hero="copy" className="mt-7 max-w-[56ch] text-[16px] leading-[1.7] text-fg-2 sm:text-[17px]">
            Market Maker, TWAP and Agentic bots share one long exposure ceiling. The cap is set on{' '}
            <span className="text-fg">Base Sepolia</span>, relayed by <span className="text-fg">Reactive Network</span>, and
            enforced on <span className="text-fg">Unichain Sepolia</span> with no keeper or server in the path.
          </p>

          <div data-hero="cta" className="mt-9 flex flex-wrap items-center gap-3">
            <Link
              ref={cta}
              href={appHref('/trade')}
              className="glow-ring group inline-flex h-13 items-center gap-3 rounded-full bg-accent py-3 pr-2 pl-6 font-button text-[14.5px] font-semibold text-accent-fg transition-[filter] hover:brightness-110"
            >
              Launch Terminal
              <span className="inline-flex size-9 items-center justify-center rounded-full bg-black/15 transition-transform duration-500 group-hover:rotate-[-45deg]">
                <ArrowRight size={15} weight="bold" aria-hidden />
              </span>
            </Link>
            <Link
              href={appHref('/loop')}
              className="inline-flex h-13 items-center gap-2 rounded-full border border-line-2 bg-void/40 px-5 py-3 font-button text-[14px] font-medium text-fg backdrop-blur-md transition-colors hover:border-accent/50"
            >
              See the 3 hop proof
              <ArrowUpRight size={15} className="text-accent" aria-hidden />
            </Link>
          </div>
        </div>

      </div>
    </section>
  );
}
