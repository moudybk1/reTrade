import type { Metadata } from 'next';
import { Geist_Mono } from 'next/font/google';
import localFont from 'next/font/local';
import { Shell } from '@/components/shell';
import './globals.css';

// Official reTrade Estuary Brand Typography:
// Inika for brand name, headings, and editorial display titles;
// Oxygen for UI body, prices, quantities, percentages, and tabular figures (.num);
// Geist Mono strictly for hashes and contract addresses.
const inika = localFont({
  src: [
    { path: './fonts/Inika-Regular.ttf', weight: '400', style: 'normal' },
    { path: './fonts/Inika-Bold.ttf', weight: '700', style: 'normal' },
  ],
  variable: '--font-display',
  display: 'swap',
});

const oxygen = localFont({
  src: [
    { path: './fonts/Oxygen-Regular.ttf', weight: '400', style: 'normal' },
    { path: './fonts/Oxygen-Bold.ttf', weight: '700', style: 'normal' },
  ],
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
  'One shared long exposure cap across every trading bot, enforced cross-chain through Reactive Network. Testnet pilot.';

export const metadata: Metadata = {
  title: { default: 'reTrade · Cross-Chain Exposure Guard', template: '%s · reTrade' },
  description,
};

// Synchronously apply persisted Estuary theme (Light default per brand guide, optional Dark Ink mode)
const THEME_INIT = `try{var t=localStorage.getItem('retrade-theme');document.documentElement.setAttribute('data-theme',t==='dark'?'dark':'light')}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="light"
      className={`${inika.variable} ${oxygen.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
