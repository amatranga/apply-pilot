'use client';
import './globals.css';
import type { ReactNode } from 'react';
import Link from 'next/link';
import AppProviders from './contexts/AppProviders';
import { redirect, usePathname } from 'next/navigation';

const routes = [
  { href: '/discover', label: 'Discovery', id: 'discover' },
  { href: '/career', label: 'Career history', id: 'career_history' },
  { href: '/resumes', label: 'Resumes', id: 'resumes' },
];

export default function RootLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const validPath = routes.filter((route) => route.href === pathname);

  if (!validPath.length) {
    redirect('/discover');
  }

  return (
    <html lang="en">
      <body>
        <header className="app-header">
          <div className="header-inner">
            <Link
              href="/discover"
              className="brand"
              aria-label="ApplyPilot home"
            >
              <span className="brand-mark" aria-hidden="true">
                A
              </span>
              ApplyPilot
            </Link>
            <nav aria-label="Main navigation">
              {routes.map((route) => (
                <Link
                  href={route.href}
                  key={route.id}
                  aria-current={pathname === route.href ? 'page' : undefined}
                >
                  {route.label}
                </Link>
              ))}
            </nav>
          </div>
        </header>
        <div className="app-shell">
          <AppProviders>{children}</AppProviders>
        </div>
      </body>
    </html>
  );
}
