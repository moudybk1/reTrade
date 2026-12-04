import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Prod serves the landing page and the app from separate hosts:
//   NEXT_PUBLIC_SITE_URL (degentel.xyz)     -> landing page only; app paths redirect to the app host
//   NEXT_PUBLIC_APP_URL  (app.degentel.xyz) -> the app; "/" opens the terminal
// With either unset (local dev) this does nothing and one origin serves everything.
const site = process.env.NEXT_PUBLIC_SITE_URL ? new URL(process.env.NEXT_PUBLIC_SITE_URL) : null;
const app = process.env.NEXT_PUBLIC_APP_URL ? new URL(process.env.NEXT_PUBLIC_APP_URL) : null;

export function proxy(req: NextRequest) {
  if (!site || !app) return;
  const host = req.headers.get('host');
  const { pathname, search } = req.nextUrl;
  if (host === app.host && pathname === '/') return NextResponse.redirect(new URL('/trade' + search, app));
  if (host === site.host && pathname !== '/') return NextResponse.redirect(new URL(pathname + search, app));
}

// Pages only: API routes, Next internals and files (icon.svg, fonts) are served on both hosts.
export const config = { matcher: ['/((?!api/|_next/|.*\\..*).*)'] };
