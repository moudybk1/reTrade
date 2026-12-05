import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export { cx };

/* ==========================================================================
   Estuary Tactile Buttons
   ========================================================================== */

const BTN =
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg font-button font-bold whitespace-nowrap transition-[background-color,color,border-color,transform,box-shadow,filter] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-40 disabled:active:scale-100';

const VARIANT = {
  primary:
    'bg-accent text-accent-fg shadow-[0_6px_18px_-6px_color-mix(in_oklab,var(--accent)_52%,transparent)] not-disabled:hover:brightness-106',
  buy:
    'bg-bid text-(--bid-ink) shadow-[0_8px_20px_-6px_color-mix(in_oklab,var(--bid)_55%,transparent)] not-disabled:hover:brightness-106',
  ghost:
    'border border-line-2 bg-canvas text-fg shadow-[0_1px_2px_rgb(32_57_75/0.06)] not-disabled:hover:border-accent/55 not-disabled:hover:bg-raised',
  subtle:
    'border border-line bg-raised/75 text-fg-2 not-disabled:hover:border-line-2 not-disabled:hover:bg-raised-2 not-disabled:hover:text-fg',
  quiet:
    'text-fg-2 not-disabled:hover:bg-raised not-disabled:hover:text-fg',
  danger:
    'border border-ask/45 bg-ask/10 text-ask-fg not-disabled:hover:border-ask not-disabled:hover:bg-ask-deep not-disabled:hover:text-white',
  inverse:
    'bg-fg text-canvas not-disabled:hover:opacity-92',
} as const;

const SIZE = {
  xs: 'h-7 px-2.5 text-[11.5px] rounded-md',
  sm: 'h-8 px-3 text-[12.5px]',
  md: 'h-9 px-3.5 text-[13px]',
  lg: 'h-11 px-4.5 text-[14px] rounded-xl',
} as const;

type BtnProps = {
  variant?: keyof typeof VARIANT;
  size?: keyof typeof SIZE;
  className?: string;
  children: ReactNode;
};

export function Button({ variant = 'primary', size = 'md', className, ...p }: BtnProps & ComponentProps<'button'>) {
  return <button type="button" {...p} className={cx(BTN, VARIANT[variant], SIZE[size], className)} />;
}

export function ButtonLink({ variant = 'primary', size = 'md', className, ...p }: BtnProps & ComponentProps<typeof Link>) {
  return <Link {...p} className={cx(BTN, VARIANT[variant], SIZE[size], className)} />;
}

/* ==========================================================================
   Semantic Status Tags / Badges
   ========================================================================== */

const TONE = {
  neutral: 'border-line-2/80 bg-raised text-fg-2',
  accent: 'border-accent/35 bg-accent/10 text-bid-fg',
  solid: 'border-transparent bg-fg text-canvas dark:bg-raised-3 dark:text-fg font-bold',
  bid: 'border-bid/35 bg-bid/10 text-bid-fg',
  ask: 'border-ask/40 bg-ask/12 text-ask-fg',
  warn: 'border-warn/40 bg-warn/12 text-ask-fg',
} as const;

export function Tag({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: keyof typeof TONE;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex h-5 items-center gap-1 rounded-md border px-2 capitalize text-[11px] font-bold leading-none whitespace-nowrap',
        TONE[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/* ==========================================================================
   OFFICIAL reTrade ESTUARY BRAND IDENTITY
   "Dua arus, satu batas"
   - Upper arrow & wordmark: #20394B (Biru tinta)
   - Lower arrow:            #007C76 (Estuary Teal)
   - Center cap bar:         #D9683B (Jingga bakar)
   Guideline: Transparent on all surfaces; navy strokes switch to soft ivory in dark mode.
   ========================================================================== */

const ARROW_PATH = 'M5 49V43C5 22 21 9 41 9H59V2L78 17L59 32V25H42C30 25 21 33 21 44V49Z';
const LIMIT_BAR_PATH = 'M32 43h42l-8 14H24Z';

export function Mark({ size = 26, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-lg',
        className,
      )}
      aria-hidden
    >
      <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label="reTrade">
        <path className="fill-[#20394B] dark:fill-[#E8E6E1]" d={ARROW_PATH} />
        <path fill="#007C76" transform="rotate(180 50 50)" d={ARROW_PATH} />
        <path fill="#D9683B" d={LIMIT_BAR_PATH} />
      </svg>
    </span>
  );
}

export function BrandWordmark({ href = '/', height = 26 }: { href?: string; height?: number }) {
  const width = Math.round((417 / 100) * height);
  return (
    <Link
      href={href}
      className="group inline-flex items-center rounded-lg transition-opacity duration-200 hover:opacity-90"
      aria-label="reTrade home"
    >
      <svg width={width} height={height} viewBox="0 0 417 100" role="img" aria-label="reTrade">
        <path className="fill-[#20394B] dark:fill-[#E8E6E1]" d={ARROW_PATH} />
        <path fill="#007C76" transform="rotate(180 50 50)" d={ARROW_PATH} />
        <path fill="#D9683B" d={LIMIT_BAR_PATH} />
        <g className="fill-[#20394B] dark:fill-[#E8E6E1]" transform="translate(120 78) scale(.084)">
          <path d="M326.0 -412Q324.0 -417 306.0 -417.0Q288.0 -417 244.0 -390Q240.0 -194 239.0 -96L317.0 -86Q317.0 -43 294.0 0H45.0L36.0 -55Q98.0 -78 126.0 -85L115.0 -409Q63.0 -413 28.0 -424L35.0 -496Q62.0 -508 230.0 -512Q239.0 -503 239.0 -477Q327.0 -520 350.5 -520.0Q374.0 -520 408.5 -508.5Q443.0 -497 461.0 -484V-467Q461.0 -385 441.0 -315Q424.0 -308 396.0 -308.0Q368.0 -308 344.0 -311Q341.0 -324 326.0 -412Z" />
          <path d="M711.0 -86Q745.0 -86 849.0 -133Q871.0 -101 882.0 -59Q827.0 -25 774.5 -6.5Q722.0 12 700.0 12Q579.0 12 516.5 -55.0Q454.0 -122 454.0 -245.5Q454.0 -369 516.0 -444.5Q578.0 -520 700.0 -520Q797.0 -520 848.0 -457.0Q899.0 -394 899.0 -293Q899.0 -272 875.0 -245L587.0 -250Q589.0 -170 617.0 -128.0Q645.0 -86 711.0 -86ZM691.0 -437Q653.0 -437 620.0 -422Q597.0 -374 591.0 -333Q669.0 -336 768.0 -337Q763.0 -437 691.0 -437Z" />
          <path d="M927.0 -518Q911.0 -587 911.0 -627.0Q911.0 -667 914.0 -700H1495.0Q1499.0 -652 1499.0 -635Q1499.0 -592 1483.0 -518Q1454.0 -510 1388.0 -510L1365.0 -611H1280.0Q1279.0 -573 1271.0 -96L1343.0 -87Q1343.0 -41 1320.0 0H1077.0L1068.0 -55Q1137.0 -81 1155.0 -84Q1155.0 -88 1143.0 -610H1044.0L1022.0 -512Q963.0 -512 927.0 -518Z" />
          <path d="M1803.0 -412Q1801.0 -417 1783.0 -417.0Q1765.0 -417 1721.0 -390Q1717.0 -194 1716.0 -96L1794.0 -86Q1794.0 -43 1771.0 0H1522.0L1513.0 -55Q1575.0 -78 1603.0 -85L1592.0 -409Q1540.0 -413 1505.0 -424L1512.0 -496Q1539.0 -508 1707.0 -512Q1716.0 -503 1716.0 -477Q1804.0 -520 1827.5 -520.0Q1851.0 -520 1885.5 -508.5Q1920.0 -497 1938.0 -484V-467Q1938.0 -385 1918.0 -315Q1901.0 -308 1873.0 -308.0Q1845.0 -308 1821.0 -311Q1818.0 -324 1803.0 -412Z" />
          <path d="M2110.0 12Q2025.0 12 1978.5 -23.0Q1932.0 -58 1932.0 -141Q1932.0 -220 1987.0 -270Q2019.0 -299 2076.0 -304.0Q2133.0 -309 2233.0 -309V-325Q2233.0 -386 2213.5 -414.5Q2194.0 -443 2145.0 -443Q2120.0 -443 2100.0 -433L2076.0 -346L2002.0 -348Q1977.0 -386 1975.0 -469Q1995.0 -479 2069.0 -499.5Q2143.0 -520 2164.0 -520Q2272.0 -520 2321.0 -475.5Q2370.0 -431 2370.0 -334.5Q2370.0 -238 2361.0 -80Q2418.0 -75 2449.0 -63Q2450.0 -51 2450.0 -34L2449.0 -12Q2377.0 12 2304.0 12Q2285.0 12 2276.0 11Q2261.0 -19 2258.0 -61H2253.0Q2234.0 -43 2186.5 -15.5Q2139.0 12 2110.0 12ZM2247.0 -137 2242.0 -229Q2163.0 -225 2123.0 -214Q2060.0 -201 2060.0 -135Q2060.0 -102 2080.5 -86.5Q2101.0 -71 2127.0 -71.0Q2153.0 -71 2189.0 -94.5Q2225.0 -118 2247.0 -137Z" />
          <path d="M2874.0 -743Q2893.0 -743 2898.0 -742Q2898.0 -690 2885.0 -651Q2881.0 -543 2875.5 -343.5Q2870.0 -144 2868.0 -80Q2927.0 -72 2956.0 -63V-15Q2893.0 12 2783.0 12Q2777.0 1 2767.0 -42Q2675.0 8 2634.0 12Q2532.0 12 2481.5 -62.0Q2431.0 -136 2431.0 -252.5Q2431.0 -369 2482.0 -448.5Q2533.0 -528 2633.0 -528Q2688.0 -528 2749.0 -494L2744.0 -640Q2697.0 -645 2665.0 -655Q2665.0 -680 2672.0 -727Q2731.0 -743 2874.0 -743ZM2649.0 -430Q2563.0 -430 2563.0 -264Q2563.0 -169 2597.0 -121Q2616.0 -93 2646.0 -93Q2697.0 -93 2761.0 -128L2752.0 -386Q2695.0 -430 2649.0 -430Z" />
          <path d="M3222.0 -86Q3256.0 -86 3360.0 -133Q3382.0 -101 3393.0 -59Q3338.0 -25 3285.5 -6.5Q3233.0 12 3211.0 12Q3090.0 12 3027.5 -55.0Q2965.0 -122 2965.0 -245.5Q2965.0 -369 3027.0 -444.5Q3089.0 -520 3211.0 -520Q3308.0 -520 3359.0 -457.0Q3410.0 -394 3410.0 -293Q3410.0 -272 3386.0 -245L3098.0 -250Q3100.0 -170 3128.0 -128.0Q3156.0 -86 3222.0 -86ZM3202.0 -437Q3164.0 -437 3131.0 -422Q3108.0 -374 3102.0 -333Q3180.0 -336 3279.0 -337Q3274.0 -437 3202.0 -437Z" />
        </g>
      </svg>
    </Link>
  );
}

export function Wordmark({ href = '/', size = 26 }: { href?: string; size?: number }) {
  return <BrandWordmark href={href} height={size} />;
}

/* ==========================================================================
   Panels, Inputs & Notices
   ========================================================================== */

export function Panel({
  id,
  title,
  subtitle,
  aside,
  children,
  className,
  bodyClassName,
}: {
  id?: string;
  title?: ReactNode;
  subtitle?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section id={id} className={cx('panel', className)}>
      {title || aside ? (
        <header className="flex min-h-11 flex-none flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line bg-raised/45 px-4 py-2.5 sm:px-5">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            {title ? <h2 className="font-display truncate text-[14px] font-bold tracking-[-0.01em] text-fg">{title}</h2> : null}
            {subtitle ? <span className="hidden truncate text-[12px] text-fg-3 sm:inline">{subtitle}</span> : null}
          </div>
          {aside ? <div className="flex flex-none items-center gap-2 text-[12px] text-fg-2">{aside}</div> : null}
        </header>
      ) : null}
      <div className={cx('scroll min-h-0 flex-1', bodyClassName)}>{children}</div>
    </section>
  );
}

export function Field({
  label,
  labelRight,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  labelRight?: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  htmlFor: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={htmlFor} className="text-[12px] font-bold text-fg-2">
          {label}
        </label>
        {labelRight}
      </div>
      {children}
      {error ? (
        <p role="alert" className="text-[11.5px] font-bold text-ask-fg">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[11.5px] text-fg-3">{hint}</p>
      ) : null}
    </div>
  );
}

export const INPUT =
  'h-10 w-full rounded-xl border border-line-2 bg-void/75 px-3.5 text-[14px] text-fg shadow-(--shadow-inset) placeholder:text-fg-3 transition-[border-color,background-color,box-shadow] duration-150 focus:border-accent focus:bg-canvas focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent)_18%,transparent)] focus:outline-none';

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('rounded-lg bg-raised-2/75 motion-safe:animate-pulse', className)} aria-hidden />;
}

export function Notice({
  tone = 'neutral',
  children,
  action,
  className,
}: {
  tone?: 'neutral' | 'bid' | 'accent' | 'warn' | 'ask';
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const t = {
    neutral: 'border-line-2 bg-raised/80 text-fg-2',
    bid: 'border-bid/35 bg-bid/10 text-bid-fg',
    accent: 'border-accent/35 bg-accent/10 text-fg',
    warn: 'border-warn/40 bg-warn/10 text-ask-fg',
    ask: 'border-ask/45 bg-ask/12 text-ask-fg',
  }[tone];
  return (
    <div
      role={tone === 'neutral' || tone === 'bid' || tone === 'accent' ? 'status' : 'alert'}
      className={cx(
        'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border px-3.5 py-2.5 text-[12px] leading-relaxed',
        t,
        className,
      )}
    >
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}
