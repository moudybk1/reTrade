import type { Metadata } from 'next';
import { Geist_Mono, Host_Grotesk, Public_Sans } from 'next/font/google';
import { Shell } from '@/components/shell';
import './globals.css';

// Same three fonts as the Monday app: Host Grotesk for text, Public Sans for figures (.num),
// Geist Mono only for hashes and addresses.
const sans = Host_Grotesk({ subsets: ['latin'], variable: '--font-text', display: 'swap' });
const numbers = Public_Sans({ subsets: ['latin'], variable: '--font-numbers', display: 'swap' });
const mono = Geist_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-figures', display: 'swap', preload: false });

const description = 'One shared long exposure cap across every trading bot, enforced cross-chain through Reactive Network. Testnet pilot.';
export const metadata: Metadata = {
  title: { default: 'reTrade · Cross-Chain Exposure Guard', template: '%s · reTrade' },
  description,
};

// Always dark, like Monday.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" className={`${sans.variable} ${numbers.variable} ${mono.variable}`} suppressHydrationWarning>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
