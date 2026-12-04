'use client';

import { ArrowRight, ArrowUpRight } from '@phosphor-icons/react';
import { gsap } from 'gsap';
import Link from 'next/link';
import { appHref } from '@/lib/config';
import { useEffect, useRef } from 'react';
import { useApi } from '@/lib/api';
import type { Health } from '@/lib/api';

const STATS = [
  { k: 'Median relay', v: '~2 s', sub: 'Base → Lasna → Unichain' },
  { k: 'Verified loops', v: '39', sub: 'limit · fill · cancel' },
  { k: 'Keepers', v: '0', sub: 'pure Reactive callbacks' },
  { k: 'Foundry tests', v: '24', sub: 'incl. 256-run fuzz' },
];

/** Full-viewport cinematic hero. The particle globe sits to the right (see three/scenes.ts). */
export function LandingHero() {
  const root = useRef<HTMLElement>(null);
  const cta = useRef<HTMLAnchorElement>(null);
  const { data: health } = useApi<Health>('/health', 15_000);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: 'expo.out' }, delay: 0.25 });
      tl.from('[data-hero="eyebrow"]', { y: 16, opacity: 0, duration: 0.8 })
        .from('.hero-title .line > span', { yPercent: 110, rotate: 4, duration: 1.3, stagger: 0.12 }, '-=0.5')
        .from('[data-hero="copy"]', { y: 24, opacity: 0, duration: 1 }, '-=0.9')
        .from('[data-hero="cta"] > *', { y: 20, opacity: 0, duration: 0.9, stagger: 0.08 }, '-=0.8')
        .from('[data-hero="stat"]', { y: 30, opacity: 0, duration: 0.9, stagger: 0.07 }, '-=0.7')
        .from('[data-hero="cue"]', { opacity: 0, duration: 1 }, '-=0.4');
      gsap.to('[data-hero="cue-line"]', { scaleY: 0.3, transformOrigin: 'top', repeat: -1, yoyo: true, duration: 1.2, ease: 'sine.inOut' });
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

  const live = health?.status === 'ok';

  return (
    <section ref={root} className="relative flex min-h-[calc(100dvh-74px)] flex-col justify-center overflow-hidden">
      <div className="mx-auto w-full max-w-[1480px] px-5 pt-10 pb-24 sm:px-8 lg:px-12">
        <div className="max-w-[820px]">
          <div data-hero="eyebrow" className="inline-flex items-center gap-2.5 rounded-full border border-line-2 bg-void/50 px-3.5 py-1.5 backdrop-blur-md">
            <span className={live ? 'live-dot size-1.5 rounded-full bg-accent shadow-[0_0_10px_var(--accent)]' : 'size-1.5 rounded-full bg-fg-3'} aria-hidden />
            <span className="eyebrow !text-fg-2">Reactive Omni · Every Second Counts</span>
          </div>

          <h1 className="hero-title mt-7 text-fg">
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
            Market Maker, TWAP and Agentic bots share one long-exposure ceiling. The cap is set on{' '}
            <span className="text-fg">Base Sepolia</span>, relayed by <span className="text-fg">Reactive Network</span>, and
            enforced on <span className="text-fg">Unichain Sepolia</span> — no keeper, no server in the path.
          </p>

          <div data-hero="cta" className="mt-9 flex flex-wrap items-center gap-3">
            <Link
              ref={cta}
              href={appHref('/trade')}
              className="glow-ring group inline-flex h-13 items-center gap-3 rounded-full bg-accent py-3 pr-2 pl-6 text-[14.5px] font-semibold text-accent-fg transition-[filter] hover:brightness-110"
            >
              Launch Terminal
              <span className="inline-flex size-9 items-center justify-center rounded-full bg-black/15 transition-transform duration-500 group-hover:rotate-[-45deg]">
                <ArrowRight size={15} weight="bold" aria-hidden />
              </span>
            </Link>
            <Link
              href={appHref('/loop')}
              className="inline-flex h-13 items-center gap-2 rounded-full border border-line-2 bg-void/40 px-5 py-3 text-[14px] font-medium text-fg backdrop-blur-md transition-colors hover:border-accent/50"
            >
              See the 3-hop proof
              <ArrowUpRight size={15} className="text-accent" aria-hidden />
            </Link>
          </div>
        </div>

        <dl className="mt-16 grid max-w-[900px] grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-4">
          {STATS.map((s) => (
            <div key={s.k} data-hero="stat" className="bg-void/70 px-5 py-4 backdrop-blur-md">
              <dt className="eyebrow">{s.k}</dt>
              <dd className="mt-1.5 font-display text-[30px] leading-none font-medium tracking-[-0.04em] text-fg">{s.v}</dd>
              <dd className="mt-1.5 text-[11.5px] text-fg-3">{s.sub}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div data-hero="cue" className="pointer-events-none absolute bottom-6 left-1/2 flex -translate-x-1/2 flex-col items-center gap-2">
        <span className="eyebrow">Scroll</span>
        <span data-hero="cue-line" className="scroll-cue" />
      </div>
    </section>
  );
}
