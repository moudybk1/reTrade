'use client';

// Guard's own components, derived from the Monday design system (docs/07-design-system.md).
import { ArrowUpRight, Check, Copy } from '@phosphor-icons/react';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { CHAIN, explorer } from '@/lib/config';
import { Button, Notice, Tag, cx } from './ui';

/** A figure that flashes when it changes, never on first paint. */
export function Num({ value, className }: { value: string | number; className?: string }) {
  const prev = useRef(value);
  const changed = prev.current !== value;
  useEffect(() => {
    prev.current = value;
  });
  return (
    <span key={String(value)} className={cx('num', changed && 'flash-num', className)}>
      {value}
    </span>
  );
}

export function Stat({ label, value, unit }: { label: string; value: string | number; unit?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="label">{label}</span>
      <span className="flex items-baseline gap-1.5">
        <Num value={value} className="rounded-sm text-[28px] leading-8 font-medium" />
        {unit ? <span className="text-[13px] text-fg-2">{unit}</span> : null}
      </span>
    </div>
  );
}

/** Filled (bid), then open (accent), against the limit line. Anything past the limit is ask. */
export function ExposureBar({ limit, filled, open, className }: { limit: number; filled: number; open: number; className?: string }) {
  const used = filled + open;
  const scale = Math.max(limit, used, 1);
  const pct = (n: number) => `${(n / scale) * 100}%`;
  const filledIn = Math.min(filled, limit);
  const openIn = Math.max(0, Math.min(used, limit) - filledIn);
  const over = Math.max(0, used - limit);
  return (
    <div className={className}>
      <div
        role="img"
        aria-label={`Filled ${filled}, open ${open}, limit ${limit} contracts${over ? `, ${over} above the limit` : ''}`}
        className="relative h-3"
      >
        <div className="flex h-full overflow-hidden rounded-sm bg-raised-2">
          <div className="bg-bid transition-[width] duration-150" style={{ width: pct(filledIn) }} />
          <div className="bg-accent transition-[width] duration-150" style={{ width: pct(openIn) }} />
          <div className="bg-ask transition-[width] duration-150" style={{ width: pct(over) }} />
        </div>
        {limit > 0 ? <div className="absolute -inset-y-1 w-px bg-fg" style={{ left: `calc(${pct(limit)} - 1px)` }} /> : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <Legend color="bg-bid" label={`Filled ${filled}`} />
        <Legend color="bg-accent" label={`Open ${open}`} />
        {over ? <Legend color="bg-ask" label={`Above Limit ${over}`} /> : null}
        <span className="label ml-auto">Limit {limit}</span>
      </div>
    </div>
  );
}
function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="label flex items-center gap-1.5">
      <span className={cx('size-2 rounded-[2px]', color)} aria-hidden />
      {label}
    </span>
  );
}

export const short = (hash: string) => `${hash.slice(0, 6)}…${hash.slice(-4)}`;

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="quiet"
      size="xs"
      className="px-1"
      aria-label={done ? 'Copied' : label}
      onClick={() => navigator.clipboard.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); })}
    >
      {done ? <Check size={14} /> : <Copy size={14} />}
    </Button>
  );
}

/** A transaction hash: opens the right explorer in a new tab (plain text on local anvil). */
export function TxLink({ chainId, hash, tag, copy }: { chainId: number; hash: string; tag?: boolean; copy?: boolean }) {
  const href = explorer(chainId, 'tx', hash);
  const text = (
    <>
      {short(hash)}
      {tag ? <span className="font-sans text-fg-3"> ({CHAIN[chainId].short})</span> : null}
    </>
  );
  return (
    <span className="inline-flex items-center gap-0.5 font-mono text-[13px] whitespace-nowrap text-fg-2">
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" title={`${hash} on ${CHAIN[chainId].name}`} className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg">
          {text}
          <ArrowUpRight size={12} aria-hidden />
        </a>
      ) : (
        <span title={hash}>{text}</span>
      )}
      {copy ? <CopyButton value={hash} label="Copy transaction hash" /> : null}
    </span>
  );
}

type Step = { title: string; chainId: number; hash?: string | null; state: 'done' | 'running' | 'todo' };
/** Origin, Reactive, Callback: one node per transaction of a loop. */
export function LoopStepper({ steps }: { steps: Step[] }) {
  return (
    <ol className="flex flex-col">
      {steps.map((s, i) => (
        <li key={s.title} className="relative flex gap-3 pb-5 last:pb-0">
          {i < steps.length - 1 ? <span className="absolute top-5 bottom-0 left-[9px] w-px bg-line-2" aria-hidden /> : null}
          <span
            className={cx(
              'mt-0.5 flex size-[19px] flex-none items-center justify-center rounded-full border',
              s.state === 'done' && 'border-bid-fg text-bid-fg',
              s.state === 'running' && 'border-warn text-warn',
              s.state === 'todo' && 'border-line-2 text-fg-3',
            )}
          >
            {s.state === 'done' ? <Check size={11} weight="bold" /> : <span className={cx('size-1.5 rounded-full bg-current', s.state === 'running' && 'live-dot')} />}
          </span>
          <div className="flex min-w-0 flex-col gap-0.5 text-[13px]">
            <span>
              <span className="font-medium">{s.title}</span>
              <span className="text-fg-2"> · {CHAIN[s.chainId].name}</span>
              <span className="sr-only">: {s.state === 'done' ? 'done' : s.state === 'running' ? 'in progress' : 'not started'}</span>
            </span>
            {s.hash ? <TxLink chainId={s.chainId} hash={s.hash} copy /> : <span className="text-fg-3">{s.state === 'running' ? 'Waiting…' : 'Not yet'}</span>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Cross-chain limit status, always spelled out: never colour alone. */
export function LimitStatus({ status, seconds }: { status: 'unset' | 'pending' | 'applied'; seconds?: number | null }) {
  if (status === 'unset') return <Tag>No limit yet</Tag>;
  if (status === 'pending') {
    return (
      <Tag tone="warn" className="gap-1.5 normal-case">
        <span className="live-dot size-1.5 rounded-full bg-warn" aria-hidden />
        Pending callback{seconds != null ? <span className="num">· {seconds} s</span> : null}
      </Tag>
    );
  }
  return (
    <Tag tone="bid" className="normal-case">
      Applied{seconds != null ? <span className="num">&nbsp;in {seconds} s</span> : null}
    </Tag>
  );
}

const DECISION_TONE = { trimmed: 'accent', rejected: 'ask', reserved: 'neutral', released: 'neutral', fill: 'neutral', limit: 'bid' } as const;
const DECISION_WORD = { trimmed: 'Trimmed', rejected: 'Rejected', reserved: 'Reserved', released: 'Released', fill: 'Fill', limit: 'Applied' } as const;
export function DecisionTag({ type }: { type: keyof typeof DECISION_TONE }) {
  return <Tag tone={DECISION_TONE[type]}>{DECISION_WORD[type]}</Tag>;
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 p-4">
      <p className="text-[13px] text-fg-2">{children}</p>
      {action}
    </div>
  );
}

export function ApiDown({ retry }: { retry: () => void }) {
  return (
    <Notice tone="warn" action={<Button variant="ghost" size="xs" onClick={retry}>Retry</Button>}>
      Can&apos;t reach the indexer. Numbers may be stale.
    </Notice>
  );
}

// ---------------------------------------------------------------- toast

type Toast = { id: number; text: string; tone: 'neutral' | 'warn' };
const ToastContext = createContext<(text: string, tone?: Toast['tone']) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast['tone'] = 'neutral') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="rise pointer-events-auto shadow-[0_12px_32px_-12px_rgb(0_0_0/0.7)]">
            <Notice tone={t.tone}>{t.text}</Notice>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
