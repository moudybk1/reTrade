import type { Metadata } from 'next';
import { Be_Vietnam_Pro, Figtree, Newsreader } from 'next/font/google';
import localFont from 'next/font/local';
import { Shell } from '@/components/shell';
import './globals.css';

// Figtree for display headings, Inika (local files, 400/700) for UI copy and figures,
// Be Vietnam Pro for eyebrows, hashes and contract addresses.
const display = Figtree({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-display-face',
  display: 'swap',
});

const text = localFont({
  src: [
    { path: './fonts/Inika-Regular.ttf', weight: '400', style: 'normal' },
    { path: './fonts/Inika-Bold.ttf', weight: '700', style: 'normal' },
  ],
  variable: '--font-text',
  display: 'swap',
});

const mono = Be_Vietnam_Pro({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-figures',
  display: 'swap',
  preload: false,
});

// Newsreader for buttons and CTA links (variable weight; opsz keeps 11 to 14px labels crisp).
const button = Newsreader({
  subsets: ['latin'],
  axes: ['opsz'],
  variable: '--font-button-face',
  display: 'swap',
});

const description =
  'Cross chain shared exposure guard and Uniswap v4 delta neutral hedging engine powered by Reactive Network across Base Sepolia (200ms), Reactive Lasna (~1s), and Unichain Sepolia (1s).';

export const metadata: Metadata = {
  title: { default: 'reTrade · Cross Chain Exposure Guard & Uniswap v4 Delta Neutral', template: '%s · reTrade' },
  description,
  openGraph: {
    title: 'reTrade · Cross Chain Exposure Guard & Uniswap v4 Delta Neutral',
    description,
    type: 'website',
    siteName: 'reTrade',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'reTrade · Cross Chain Exposure Guard & Uniswap v4 Delta Neutral',
    description,
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="dark"
      data-scroll-behavior="smooth"
      className={`${display.variable} ${text.variable} ${mono.variable} ${button.variable}`}
      suppressHydrationWarning
    >
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
