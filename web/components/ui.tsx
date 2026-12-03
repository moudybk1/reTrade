import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export { cx };

/* ==========================================================================
   Tactile Machined Buttons
   ========================================================================== */

const BTN =
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-[background-color,color,border-color,transform,box-shadow,filter] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-40 disabled:active:scale-100';

const VARIANT = {
  primary:
    'bg-accent text-accent-fg font-semibold shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_6px_20px_-6px_color-mix(in_oklab,var(--accent)_50%,transparent)] not-disabled:hover:brightness-108',
  buy:
    'bg-bid text-[#031811] font-semibold shadow-[inset_0_1px_0_rgb(255_255_255/0.32),0_8px_22px_-6px_color-mix(in_oklab,var(--bid)_55%,transparent)] not-disabled:hover:brightness-108',
  ghost:
    'border border-line-2 bg-raised/90 text-fg shadow-[inset_0_1px_0_rgb(255_255_255/0.05)] not-disabled:hover:border-accent/45 not-disabled:hover:bg-raised-2',
  subtle:
    'border border-line bg-canvas/80 text-fg-2 not-disabled:hover:border-line-2 not-disabled:hover:bg-raised not-disabled:hover:text-fg',
  quiet:
    'text-fg-2 not-disabled:hover:bg-raised not-disabled:hover:text-fg',
  danger:
    'border border-ask/45 bg-ask/10 text-ask-fg not-disabled:hover:border-ask not-disabled:hover:bg-ask-deep not-disabled:hover:text-white',
  inverse:
    'bg-accent-fg text-accent not-disabled:hover:opacity-90',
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
  accent: 'border-accent/35 bg-accent/12 text-accent',
  solid: 'border-transparent bg-fg text-canvas font-semibold',
  bid: 'border-bid/35 bg-bid/12 text-bid-fg',
  ask: 'border-ask/40 bg-ask/12 text-ask-fg',
  warn: 'border-warn/40 bg-warn/12 text-warn',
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
        'inline-flex h-5 items-center gap-1 rounded-md border px-2 capitalize text-[11px] font-medium leading-none whitespace-nowrap',
        TONE[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/* ==========================================================================
   CENTRALIZED BRAND IDENTITY (Drop-in replacement ready for new Brand Logo)
   ========================================================================== */

export const DUSK_SUN = 'M10 30A22 22 0 0 1 54 30Z';
export const DUSK_BARS: [number, number, number, number][] = [
  [10.7, 33.5, 42.6, 0.9],
  [13.9, 40.5, 36.21, 0.6],
  [21.81, 47.5, 20.37, 0.35],
];

function DuskShapes() {
  return (
    <>
      <path d={DUSK_SUN} />
      {DUSK_BARS.map(([x, y, w, o]) => (
        <rect key={y} x={x} y={y} width={w} height={4} rx={2} opacity={o} />
      ))}
    </>
  );
}

export function Mark({ size = 22, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-lg border border-accent/30 bg-accent/12 p-1 shadow-[inset_0_1px_0_rgb(255_255_255/0.12)]',
        className,
      )}
      style={{ width: size + 8, height: size + 8 }}
      aria-hidden
    >
      <svg width={size - 2} height={size - 2} viewBox="8 6 48 48" fill="var(--accent)">
        <DuskShapes />
      </svg>
    </span>
  );
}

export function BrandWordmark({ href = '/' }: { href?: string }) {
  return (
    <Link
      href={href}
      className="group inline-flex items-center gap-2.5 transition-opacity duration-200 hover:opacity-95"
      aria-label="reTrade home"
    >
      <Mark size={20} />
      <div className="flex items-center gap-2">
        <span className="text-[16px] font-bold tracking-[-0.03em] text-fg">reTrade</span>
        <span className="hidden rounded-md border border-accent/25 bg-accent/10 px-1.5 py-0.5 text-[9.5px] font-semibold tracking-[0.08em] text-accent uppercase sm:inline-flex">
          Guard
        </span>
      </div>
    </Link>
  );
}

export const LETTERS =
  'M5.46875 0.0H17.7734375V-30.76171875C17.7734375 -38.134765625 22.509765625 -42.138671875 28.076171875 -42.138671875C33.544921875 -42.138671875 37.451171875 -38.4765625 37.451171875 -32.861328125V0.0H49.4140625V-31.640625C49.4140625 -37.79296875 53.271484375 -42.138671875 59.521484375 -42.138671875C64.794921875 -42.138671875 69.091796875 -39.111328125 69.091796875 -32.275390625V0.0H81.4453125V-34.033203125C81.4453125 -46.142578125 73.92578125 -52.587890625 64.16015625 -52.587890625C56.640625 -52.587890625 50.48828125 -48.779296875 47.75390625 -42.822265625C45.60546875 -48.73046875 39.892578125 -52.587890625 32.91015625 -52.587890625C26.416015625 -52.587890625 20.5078125 -49.267578125 17.3828125 -42.626953125V-51.5625H5.46875Z M111.880859375 1.171875C127.06640625 1.171875 137.3203125 -9.716796875 137.3203125 -25.732421875C137.3203125 -41.748046875 127.06640625 -52.734375 111.880859375 -52.734375C96.6953125 -52.734375 86.44140625 -41.748046875 86.44140625 -25.732421875C86.44140625 -9.716796875 96.6953125 1.171875 111.880859375 1.171875ZM111.880859375 -9.130859375C103.921875 -9.130859375 98.892578125 -15.4296875 98.892578125 -25.732421875C98.892578125 -36.083984375 103.970703125 -42.431640625 111.880859375 -42.431640625C119.7421875 -42.431640625 124.8203125 -36.03515625 124.8203125 -25.732421875C124.8203125 -15.478515625 119.791015625 -9.130859375 111.880859375 -9.130859375Z M154.62109375 -29.150390625C154.62109375 -37.939453125 159.455078125 -41.796875 165.900390625 -41.796875C172.4921875 -41.796875 176.30078125 -37.841796875 176.30078125 -30.2734375V0.0H188.654296875V-32.2265625C188.654296875 -45.458984375 181.037109375 -52.587890625 170.24609375 -52.587890625C163.166015625 -52.587890625 157.94140625 -49.462890625 154.42578125 -43.65234375V-51.5625H142.31640625V0.0H154.62109375Z M216.013671875 1.025390625C222.751953125 1.025390625 228.416015625 -1.904296875 231.638671875 -7.861328125H231.736328125V0.0H243.845703125V-72.75390625H231.541015625V-44.23828125H231.443359375C228.123046875 -49.90234375 222.60546875 -52.587890625 215.916015625 -52.587890625C202.68359375 -52.587890625 193.69921875 -41.69921875 193.69921875 -25.830078125C193.69921875 -9.765625 202.537109375 1.025390625 216.013671875 1.025390625ZM218.89453125 -9.27734375C211.27734375 -9.27734375 206.150390625 -15.13671875 206.150390625 -25.830078125C206.150390625 -36.474609375 211.27734375 -42.3828125 218.89453125 -42.3828125C226.951171875 -42.3828125 232.224609375 -35.83984375 232.224609375 -25.830078125C232.224609375 -15.771484375 226.951171875 -9.27734375 218.89453125 -9.27734375Z M267.005859375 0.830078125C275.404296875 0.830078125 279.75 -2.685546875 282.19140625 -7.275390625H282.38671875V0.0H294.49609375V-35.15625C294.49609375 -45.8984375 286.537109375 -52.587890625 273.109375 -52.587890625C259.6328125 -52.587890625 251.234375 -45.80078125 250.6484375 -35.546875H262.513671875C262.85546875 -39.892578125 266.859375 -43.017578125 272.865234375 -43.017578125C278.7734375 -43.017578125 282.2890625 -39.892578125 282.2890625 -35.498046875V-35.107421875C282.2890625 -31.591796875 279.017578125 -31.4453125 269.447265625 -30.37109375C258.802734375 -29.248046875 249.18359375 -26.3671875 249.18359375 -14.6484375C249.18359375 -4.345703125 256.751953125 0.830078125 267.005859375 0.830078125ZM270.033203125 -8.30078125C264.662109375 -8.30078125 261.1953125 -10.693359375 261.1953125 -14.74609375C261.1953125 -19.43359375 265.6875 -21.337890625 270.9609375 -22.119140625C276.0390625 -22.900390625 280.82421875 -23.681640625 282.337890625 -24.658203125V-19.091796875C282.337890625 -13.0859375 278.08984375 -8.30078125 270.033203125 -8.30078125Z M302.8125 20.41015625H310.869140625C318.33984375 20.41015625 323.41796875 16.552734375 326.494140625 8.49609375L349.541015625 -51.5625H336.650390625L327.2265625 -24.70703125C325.908203125 -20.8984375 324.6875 -17.08984375 323.515625 -13.28125C322.34375 -17.08984375 321.07421875 -20.8984375 319.8046875 -24.70703125L310.33203125 -51.5625H297.294921875L317.16796875 -0.29296875L315.263671875 4.6875C313.798828125 8.740234375 312.236328125 10.400390625 308.916015625 10.400390625H302.8125Z';

export function Wordmark({ href = '/', size = 20 }: { href?: string; size?: number }) {
  return <BrandWordmark href={href} />;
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
        <header className="flex min-h-11 flex-none flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line bg-void/30 px-4 py-2.5 sm:px-5">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            {title ? <h2 className="truncate text-[13.5px] font-semibold tracking-[-0.01em] text-fg">{title}</h2> : null}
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
        <label htmlFor={htmlFor} className="text-[12px] font-medium text-fg-2">
          {label}
        </label>
        {labelRight}
      </div>
      {children}
      {error ? (
        <p role="alert" className="text-[11.5px] font-medium text-ask-fg">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[11.5px] text-fg-3">{hint}</p>
      ) : null}
    </div>
  );
}

export const INPUT =
  'h-10 w-full rounded-xl border border-line-2 bg-void/80 px-3.5 text-[14px] text-fg shadow-[inset_0_1px_2px_rgb(0_0_0/0.45)] placeholder:text-fg-3 transition-[border-color,background-color,box-shadow] duration-150 focus:border-accent focus:bg-raised focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent)_16%,transparent)] focus:outline-none';

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('rounded-lg bg-raised-2/70 motion-safe:animate-pulse', className)} aria-hidden />;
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
    neutral: 'border-line-2 bg-raised/90 text-fg-2',
    bid: 'border-bid/35 bg-bid/10 text-bid-fg',
    accent: 'border-accent/35 bg-accent/10 text-fg',
    warn: 'border-warn/40 bg-warn/10 text-warn',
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
