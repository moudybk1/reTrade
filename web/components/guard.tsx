'use client';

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

const STAT_TONE = {
  default: 'text-fg',
  bid: 'text-bid-fg',
  accent: 'text-accent',
  warn: 'text-warn',
  ask: 'text-ask-fg',
} as const;

export function Stat({
  label,
  value,
  unit,
  hint,
  tone = 'default',
  size = 'md',
}: {
  label: string;
  value: string | number;
  unit?: string;
  hint?: string;
  tone?: keyof typeof STAT_TONE;
  size?: 'md' | 'lg';
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="label">{label}</span>
      <span className="flex items-baseline gap-1.5">
        <Num
          value={value}
          className={cx(
            'rounded-sm font-semibold tracking-[-0.02em]',
            size === 'lg' ? 'text-[34px] leading-9 sm:text-[38px] sm:leading-10' : 'text-[26px] leading-8 sm:text-[28px]',
            STAT_TONE[tone],
          )}
        />
        {unit ? <span className="text-[12px] text-fg-3">{unit}</span> : null}
      </span>
      {hint ? <span className="text-[12px] text-fg-3">{hint}</span> : null}
    </div>
  );
}

/** Filled (bid), then open (accent), against the limit line. Anything past the limit is ask. */
export function ExposureBar({
  limit,
  filled,
  open,
  proposedLimit,
  className,
}: {
  limit: number;
  filled: number;
  open: number;
  proposedLimit?: number | null;
  className?: string;
}) {
  const used = filled + open;
  const scale = Math.max(limit, used, proposedLimit ?? 0, 1);
  const pct = (n: number) => `${Math.min(100, Math.max(0, (n / scale) * 100))}%`;
  const filledIn = Math.min(filled, limit);
  const openIn = Math.max(0, Math.min(used, limit) - filledIn);
  const over = Math.max(0, used - limit);
  const utilPct = limit > 0 ? Math.round((used / limit) * 100) : used > 0 ? 100 : 0;

  return (
    <div className={className}>
      <div
        role="img"
        aria-label={`Filled ${filled}, open ${open}, limit ${limit} contracts${over ? `, ${over} above the limit` : ''}`}
        className="relative h-3.5"
      >
        <div className="flex h-full overflow-hidden rounded-md bg-raised-2 ring-1 ring-line">
          <div className="bg-bid transition-[width] duration-200 ease-out" style={{ width: pct(filledIn) }} />
          <div className="bg-accent transition-[width] duration-200 ease-out" style={{ width: pct(openIn) }} />
          <div className="bg-ask transition-[width] duration-200 ease-out" style={{ width: pct(over) }} />
        </div>
        {limit > 0 ? (
          <div
            title={`Active limit: ${limit}`}
            className="absolute -inset-y-1 w-0.5 rounded-full bg-fg shadow-[0_0_8px_rgb(255_255_255/0.5)]"
            style={{ left: `calc(${pct(limit)} - 1px)` }}
          />
        ) : null}
        {proposedLimit != null && proposedLimit !== limit ? (
          <div
            title={`Proposed limit: ${proposedLimit}`}
            className="absolute -inset-y-1.5 w-0.5 border-l-2 border-dashed border-warn"
            style={{ left: `calc(${pct(proposedLimit)} - 1px)` }}
          />
        ) : null}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <Legend color="bg-bid" label={`Filled ${filled}`} />
        <Legend color="bg-accent" label={`Open ${open}`} />
        {over ? <Legend color="bg-ask" label={`Over Cap ${over}`} /> : null}
        {proposedLimit != null && proposedLimit !== limit ? <Legend color="bg-warn" label={`New Cap ${proposedLimit}`} /> : null}
        <span className="label num ml-auto text-fg-2">
          {limit > 0 ? `${utilPct}% of ${limit} cap` : 'No cap active'}
        </span>
      </div>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="label flex items-center gap-1.5 text-fg-2">
      <span className={cx('size-2 rounded-[3px]', color)} aria-hidden />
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
      className="h-6 px-1.5"
      aria-label={done ? 'Copied' : label}
      onClick={() =>
        navigator.clipboard.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        })
      }
    >
      {done ? <Check size={13} className="text-bid-fg" /> : <Copy size={13} />}
    </Button>
  );
}

export function TxLink({ chainId, hash, tag, copy }: { chainId: number; hash: string; tag?: boolean; copy?: boolean }) {
  const href = explorer(chainId, 'tx', hash);
  const text = (
    <>
      {short(hash)}
      {tag ? <span className="font-sans text-fg-3"> · {CHAIN[chainId].short}</span> : null}
    </>
  );
  return (
    <span className="inline-flex items-center gap-0.5 font-mono text-[12px] whitespace-nowrap text-fg-2">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={`${hash} on ${CHAIN[chainId].name}`}
          className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors duration-150 hover:bg-raised-2 hover:text-fg"
        >
          {text}
          <ArrowUpRight size={12} aria-hidden />
        </a>
      ) : (
        <span title={hash} className="px-1 py-0.5">{text}</span>
      )}
      {copy ? <CopyButton value={hash} label="Copy transaction hash" /> : null}
    </span>
  );
}

type Step = { title: string; subtitle?: string; chainId: number; hash?: string | null; state: 'done' | 'running' | 'todo' };

export function LoopStepper({ steps }: { steps: Step[] }) {
  return (
    <ol className="flex flex-col">
      {steps.map((s, i) => (
        <li key={s.title} className="relative flex gap-3.5 pb-5 last:pb-0">
          {i < steps.length - 1 ? (
            <span
              className={cx('absolute top-6 bottom-0 left-[11px] w-px', s.state === 'done' ? 'bg-bid/50' : 'bg-line-2')}
              aria-hidden
            />
          ) : null}
          <span
            className={cx(
              'mt-0.5 flex size-6 flex-none items-center justify-center rounded-full border text-[11px] font-semibold',
              s.state === 'done' && 'border-bid/60 bg-bid/15 text-bid-fg',
              s.state === 'running' && 'border-warn/70 bg-warn/12 text-warn',
              s.state === 'todo' && 'border-line-2 bg-raised text-fg-3',
            )}
          >
            {s.state === 'done' ? <Check size={12} weight="bold" /> : <span className={cx('size-1.5 rounded-full bg-current', s.state === 'running' && 'live-dot')} />}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-fg">{s.title}</span>
              <span className="rounded bg-raised-2 px-1.5 py-0.5 text-[11px] text-fg-2">{CHAIN[s.chainId].name}</span>
              <span className="sr-only">: {s.state === 'done' ? 'done' : s.state === 'running' ? 'in progress' : 'not started'}</span>
            </div>
            {s.subtitle ? <p className="text-[12px] text-fg-3">{s.subtitle}</p> : null}
            <div>
              {s.hash ? (
                <TxLink chainId={s.chainId} hash={s.hash} copy />
              ) : (
                <span className={cx('text-[12px]', s.state === 'running' ? 'text-warn' : 'text-fg-3')}>
                  {s.state === 'running' ? 'Waiting for confirmation…' : 'Not started'}
                </span>
              )}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function LimitStatus({ status, seconds }: { status: 'unset' | 'pending' | 'applied'; seconds?: number | null }) {
  if (status === 'unset') return <Tag>No cap set</Tag>;
  if (status === 'pending') {
    return (
      <Tag tone="warn" className="gap-1.5 normal-case">
        <span className="live-dot size-1.5 rounded-full bg-warn" aria-hidden />
        Syncing across chains{seconds != null ? <span className="num">· {seconds} s</span> : null}
      </Tag>
    );
  }
  return (
    <Tag tone="bid" className="gap-1.5 normal-case">
      <span className="size-1.5 rounded-full bg-bid-fg" aria-hidden />
      Active{seconds != null ? <span className="num">· {seconds} s sync</span> : null}
    </Tag>
  );
}

const DECISION_TONE = { trimmed: 'accent', rejected: 'ask', reserved: 'bid', released: 'neutral', fill: 'neutral', limit: 'bid' } as const;
const DECISION_WORD = { trimmed: 'Trimmed', rejected: 'Rejected', reserved: 'Accepted', released: 'Released', fill: 'Filled', limit: 'Cap Set' } as const;
export function DecisionTag({ type }: { type: keyof typeof DECISION_TONE }) {
  return <Tag tone={DECISION_TONE[type]}>{DECISION_WORD[type]}</Tag>;
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 p-6">
      <p className="max-w-[46ch] text-[13px] text-fg-2">{children}</p>
      {action}
    </div>
  );
}

export function ApiDown({ retry }: { retry: () => void }) {
  return (
    <Notice tone="warn" action={<Button variant="ghost" size="xs" onClick={retry}>Retry</Button>}>
      Can&apos;t reach the indexer API right now. On-chain contract reads still work directly from RPC.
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
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-20 z-50 flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2 lg:bottom-5">
        {toasts.map((t) => (
          <div key={t.id} className="rise pointer-events-auto shadow-[0_18px_40px_-14px_rgb(0_0_0/0.85)]">
            <Notice tone={t.tone}>{t.text}</Notice>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
