import type { Metadata } from 'next';
import { Figtree, Geist_Mono, Instrument_Sans } from 'next/font/google';
import { Shell } from '@/components/shell';
import './globals.css';

// Typography from the MotionSites "Crypto Vault" pairing:
// Figtree for display headings, Instrument Sans for UI copy and figures,
// Geist Mono strictly for hashes and contract addresses.
const display = Figtree({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-display-face',
  display: 'swap',
});

const text = Instrument_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-text',
  display: 'swap',
});

const mono = Geist_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-figures',
  display: 'swap',
  preload: false,
});

const description =
  'Cross-chain shared exposure guard and Uniswap v4 delta-neutral hedging engine powered by Reactive Network across Base Sepolia (200ms), Reactive Lasna (~1s), and Unichain Sepolia (1s).';

export const metadata: Metadata = {
  title: { default: 'reTrade · Cross-Chain Exposure Guard & Uniswap v4 Delta Neutral', template: '%s · reTrade' },
  description,
  openGraph: {
    title: 'reTrade · Cross-Chain Exposure Guard & Uniswap v4 Delta Neutral',
    description,
    type: 'website',
    siteName: 'reTrade',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'reTrade · Cross-Chain Exposure Guard & Uniswap v4 Delta Neutral',
    description,
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="dark"
      className={`${display.variable} ${text.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
