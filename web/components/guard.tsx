'use client';

import {
  ArrowUpRight,
  Check,
  CheckCircle,
  Copy,
  Tray,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { CHAIN, explorer } from '@/lib/config';
import { Button, Tag, cx } from './ui';

/** A figure that flashes when it changes, never on first paint. */
export function Num({ value, className }: { value: string | number; className?: string }) {
  const prev = useRef(value);
  const changed = prev.current !== value;
  useEffect(() => {
    prev.current = value;
  });
  return (
    <span key={String(value)} className={cx('num rounded-xs', changed && 'flash-num', className)}>
      {value}
    </span>
  );
}

const STAT_TONE = {
  default: 'text-fg',
  bid: 'text-bid-fg',
  accent: 'text-accent',
  warn: 'text-ask-fg',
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
            'font-bold tracking-[-0.025em]',
            size === 'lg' ? 'text-[32px] leading-9 sm:text-[36px]' : 'text-[24px] leading-7 sm:text-[26px]',
            STAT_TONE[tone],
          )}
        />
        {unit ? <span className="text-[12px] text-fg-3">{unit}</span> : null}
      </span>
      {hint ? <span className="text-[12px] text-fg-3">{hint}</span> : null}
    </div>
  );
}

/**
 * Estuary Shared Exposure Gauge ("Dua arus, satu batas"):
 * - Filled exposure:     Estuary Teal (#007C76)
 * - Open resting bids:   Biru Tinta (#20394B)
 * - Max Cap limit bar:   Jingga Bakar (#D9683B)
 * Supports real-time ghost preview for incoming order size AND proposed cap changes.
 */
export function ExposureBar({
  limit,
  filled,
  open,
  proposedLimit,
  previewOrderQty,
  compact = false,
  className,
}: {
  limit: number;
  filled: number;
  open: number;
  proposedLimit?: number | null;
  previewOrderQty?: number | null;
  compact?: boolean;
  className?: string;
}) {
  const used = filled + open;
  const incoming = previewOrderQty != null && previewOrderQty > 0 ? previewOrderQty : 0;
  const room = Math.max(0, limit - used);
  const previewAccepted = limit > 0 ? Math.min(incoming, room) : 0;
  const previewTrimmed = limit > 0 ? Math.max(0, incoming - room) : incoming;

  const scale = Math.max(
    limit,
    used + (previewTrimmed > 0 ? Math.min(previewTrimmed, Math.max(15, limit * 0.2)) : previewAccepted),
    proposedLimit ?? 0,
    1,
  );
  const pct = (n: number) => `${Math.min(100, Math.max(0, (n / scale) * 100))}%`;

  const filledIn = limit > 0 ? Math.min(filled, limit) : filled;
  const openIn = limit > 0 ? Math.max(0, Math.min(used, limit) - filledIn) : open;
  const over = limit > 0 ? Math.max(0, used - limit) : 0;
  const utilPct = limit > 0 ? Math.round((used / limit) * 100) : used > 0 ? 100 : 0;

  return (
    <div className={className}>
      <div
        role="img"
        aria-label={`Filled ${filled}, open ${open}, limit ${limit} contracts${over ? `, ${over} above the limit` : ''}`}
        className={cx('relative', compact ? 'h-2.5' : 'h-4')}
      >
        <div className="flex h-full overflow-hidden rounded-full bg-raised ring-1 ring-line-2/70 shadow-(--shadow-inset)">
          {/* 1. Filled exposure (Estuary Teal) */}
          <div
            className="bg-bid transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ width: pct(filledIn) }}
          />
          {/* 2. Live open bids (Biru Tinta) */}
          <div
            className="bg-open-bar transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ width: pct(openIn) }}
          />
          {/* 3. Live ghost preview of accepted portion of incoming order */}
          {previewAccepted > 0 ? (
            <div
              title={`Preview +${previewAccepted} accepted`}
              className="bg-bid/25 ring-1 ring-inset ring-bid/60 transition-[width] duration-200"
              style={{
                width: pct(previewAccepted),
                backgroundImage:
                  'repeating-linear-gradient(-45deg, transparent, transparent 4px, color-mix(in oklab, var(--bid) 32%, transparent) 4px, color-mix(in oklab, var(--bid) 32%, transparent) 8px)',
              }}
            />
          ) : null}
          {/* 4. Over-cap or Auto Trimmed overflow (Jingga Bakar) */}
          {over > 0 ? (
            <div className="bg-ask transition-[width] duration-300" style={{ width: pct(over) }} />
          ) : previewTrimmed > 0 && limit > 0 ? (
            <div
              title={`${previewTrimmed} will be auto trimmed by ExposureGuard`}
              className="bg-ask/25 transition-[width] duration-200"
              style={{
                width: pct(Math.min(previewTrimmed, Math.max(15, limit * 0.2))),
                backgroundImage:
                  'repeating-linear-gradient(-45deg, transparent, transparent 4px, color-mix(in oklab, var(--ask) 38%, transparent) 4px, color-mix(in oklab, var(--ask) 38%, transparent) 8px)',
              }}
            />
          ) : null}
        </div>

        {/* Active Cap Marker: Jingga Bakar ("Garis di tengah") */}
        {limit > 0 ? (
          <div
            title={`Active Max Cap: ${limit}`}
            className="pointer-events-none absolute -inset-y-1 w-[3px] rounded-full bg-cap-line ring-2 ring-canvas transition-[left] duration-300"
            style={{ left: `calc(${pct(limit)} - 1.5px)` }}
          />
        ) : null}

        {/* Proposed Cap Marker */}
        {proposedLimit != null && proposedLimit !== limit ? (
          <div
            title={`Proposed Cap: ${proposedLimit}`}
            className="pointer-events-none absolute -inset-y-1.5 w-0.5 border-l-2 border-dashed border-fg transition-[left] duration-200"
            style={{ left: `calc(${pct(proposedLimit)} - 1px)` }}
          />
        ) : null}
      </div>

      {!compact ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px]">
          <Legend color="bg-bid" label="Filled" value={filled} />
          <Legend color="bg-open-bar" label="Open Bids" value={open} />
          <Legend color="bg-cap-line" label="Max Cap" value={limit} />
          {previewAccepted > 0 ? (
            <Legend color="bg-bid/40 ring-1 ring-bid" label="Order Preview" value={`+${previewAccepted}`} />
          ) : null}
          {previewTrimmed > 0 && limit > 0 ? <Legend color="bg-ask" label="Auto Trim" value={previewTrimmed} /> : null}
          {over > 0 ? <Legend color="bg-ask" label="Over Cap" value={over} /> : null}
          {proposedLimit != null && proposedLimit !== limit ? (
            <Legend color="bg-fg" label="Target Cap" value={proposedLimit} />
          ) : null}
          <span className="num ml-auto text-[11.5px] font-bold text-fg-2">
            {limit > 0 ? (
              <>
                <strong className="text-fg">{utilPct}%</strong> utilized ({used}/{limit})
              </>
            ) : (
              <span className="text-ask-fg">Cap unset · Fail closed</span>
            )}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function Legend({ color, label, value }: { color: string; label: string; value: string | number }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-fg-3">
      <span className={cx('size-2 rounded-[3px]', color)} aria-hidden />
      <span>{label}</span>
      <strong className="num font-bold text-fg">{value}</strong>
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
      className="h-6 w-6 p-0"
      aria-label={done ? 'Copied' : label}
      onClick={() =>
        navigator.clipboard.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        })
      }
    >
      {done ? <Check size={12} className="text-bid-fg" /> : <Copy size={12} />}
    </Button>
  );
}

export function TxLink({ chainId, hash, tag, copy }: { chainId: number; hash: string; tag?: boolean; copy?: boolean }) {
  const href = explorer(chainId, 'tx', hash);
  const text = (
    <>
      {short(hash)}
      {tag ? <span className="font-sans text-[10.5px] text-fg-3"> · {CHAIN[chainId].short}</span> : null}
    </>
  );
  return (
    <span className="inline-flex items-center gap-0.5 font-mono text-[11.5px] whitespace-nowrap text-fg-2">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={`${hash} on ${CHAIN[chainId].name}`}
          className="inline-flex items-center gap-1 rounded-md border border-transparent px-1.5 py-0.5 transition-colors duration-150 hover:border-line-2 hover:bg-raised hover:text-fg"
        >
          {text}
          <ArrowUpRight size={11} className="text-fg-3" aria-hidden />
        </a>
      ) : (
        <span title={hash} className="px-1 py-0.5">
          {text}
        </span>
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
        <li key={s.title} className="relative flex gap-3 pb-4 last:pb-0">
          {i < steps.length - 1 ? (
            <span
              className={cx(
                'absolute top-6 bottom-0 left-[11px] w-px transition-colors duration-300',
                s.state === 'done' ? 'bg-bid/55' : s.state === 'running' ? 'bg-warn/55' : 'bg-line-2',
              )}
              aria-hidden
            />
          ) : null}
          <span
            className={cx(
              'mt-0.5 flex size-6 flex-none items-center justify-center rounded-full border text-[11px] font-bold transition-all duration-300',
              s.state === 'done' && 'border-bid/55 bg-bid/12 text-bid-fg',
              s.state === 'running' && 'border-warn/65 bg-warn/14 text-ask-fg',
              s.state === 'todo' && 'border-line-2 bg-raised text-fg-3',
            )}
          >
            {s.state === 'done' ? (
              <Check size={12} weight="bold" />
            ) : (
              <span className={cx('size-1.5 rounded-full bg-current', s.state === 'running' && 'live-dot')} />
            )}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-[12.5px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-fg">{s.title}</span>
              <span className="rounded-md border border-line bg-raised px-1.5 py-0.5 text-[10px] font-bold text-fg-3">
                {CHAIN[s.chainId].name}
              </span>
            </div>
            {s.subtitle ? <p className="text-[11.5px] text-fg-3">{s.subtitle}</p> : null}
            <div className="mt-0.5">
              {s.hash ? (
                <TxLink chainId={s.chainId} hash={s.hash} copy />
              ) : (
                <span className={cx('text-[11.5px]', s.state === 'running' ? 'font-bold text-ask-fg' : 'text-fg-3')}>
                  {s.state === 'running' ? 'Awaiting block confirmation…' : 'Idle'}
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
  if (status === 'unset') {
    return (
      <Tag tone="warn" className="gap-1.5 normal-case">
        <span className="size-1.5 rounded-full bg-warn" aria-hidden />
        Cap Unset
      </Tag>
    );
  }
  if (status === 'pending') {
    return (
      <Tag tone="warn" className="gap-1.5 normal-case">
        <span className="live-dot size-1.5 rounded-full bg-warn" aria-hidden />
        Syncing{seconds != null ? <span className="num">· {seconds}s</span> : null}
      </Tag>
    );
  }
  return (
    <Tag tone="bid" className="gap-1.5 normal-case">
      <span className="size-1.5 rounded-full bg-bid" aria-hidden />
      Enforced{seconds != null ? <span className="num">· ~{seconds}s</span> : null}
    </Tag>
  );
}

const DECISION_TONE = {
  trimmed: 'warn',
  rejected: 'ask',
  reserved: 'bid',
  released: 'neutral',
  fill: 'bid',
  limit: 'solid',
} as const;

const DECISION_WORD = {
  trimmed: 'Auto Trimmed',
  rejected: 'Rejected',
  reserved: 'Accepted',
  released: 'Released',
  fill: 'Filled',
  limit: 'Cap Synced',
} as const;

export function DecisionTag({ type }: { type: keyof typeof DECISION_TONE }) {
  return <Tag tone={DECISION_TONE[type]}>{DECISION_WORD[type]}</Tag>;
}

export function Empty({
  title,
  children,
  action,
}: {
  title?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-xl border border-line bg-raised text-fg-3">
        <Tray size={18} aria-hidden />
      </span>
      <div className="flex max-w-[44ch] flex-col gap-1">
        {title ? <p className="font-display text-[14px] font-bold text-fg">{title}</p> : null}
        <p className="text-[12.5px] leading-relaxed text-fg-3">{children}</p>
      </div>
      {action ? <div className="mt-1 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
    </div>
  );
}

// `next dev` is development, `next build` is production. The `npm run indexer` hint only helps someone
// running the repo; a visitor of the deployed site gets a plain status line instead.
const DEV = process.env.NODE_ENV !== 'production';
const PROD_DOWN = 'The history service is not responding right now and retries on its own. Live onchain reads and trading still work.';

/** Body of an empty state when the indexer API is unreachable: the setup hint in dev, a status line in production. */
export function IndexerDown({ dev, prod = PROD_DOWN }: { dev: ReactNode; prod?: ReactNode }) {
  return <>{DEV ? dev : prod}</>;
}

export function ApiDown({ retry }: { retry: () => void }) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-2 bg-canvas px-3.5 py-2 text-[12px] text-fg-2 shadow-(--shadow-panel)"
    >
      <div className="flex items-center gap-2">
        <WarningCircle size={15} className="shrink-0 text-ask-fg" aria-hidden />
        <span>
          <strong className="font-bold text-fg">History unavailable:</strong>{' '}
          <IndexerDown
            dev={
              <>
                Historical tables require{' '}
                <code className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-fg">npm run indexer</code>. Live onchain RPC reads &amp; trading remain active.
              </>
            }
          />
        </span>
      </div>
      <Button variant="ghost" size="xs" onClick={retry}>
        Reconnect
      </Button>
    </div>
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

  const dismiss = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-20 z-50 flex w-[min(400px,calc(100vw-2rem))] flex-col gap-2.5 lg:bottom-5">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === 'warn' ? 'alert' : 'status'}
            className={cx(
              'rise pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-canvas/96 p-3.5 text-[12.5px] leading-snug backdrop-blur-xl shadow-(--shadow-elevated)',
              t.tone === 'warn' ? 'border-warn/50 text-ask-fg' : 'border-accent/40 text-fg',
            )}
          >
            {t.tone === 'warn' ? (
              <WarningCircle size={16} className="mt-0.5 shrink-0 text-ask-fg" aria-hidden />
            ) : (
              <CheckCircle size={16} className="mt-0.5 shrink-0 text-bid-fg" aria-hidden />
            )}
            <span className="min-w-0 flex-1">{t.text}</span>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => dismiss(t.id)}
              className="rounded p-0.5 text-fg-3 transition-colors hover:bg-raised hover:text-fg"
            >
              <X size={13} aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
