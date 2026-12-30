'use client';
import './globals.css';
import type { ReactNode } from 'react';
import Link from 'next/link';
import AppProviders from './contexts/AppProviders';
import { redirect, usePathname } from 'next/navigation';

const routes = [
  { href: '/discover', label: 'Discovery', id: 'discover' },
  { href: '/applications', label: 'Applications', id: 'applications' },
  { href: '/career', label: 'Career history', id: 'career_history' },
  { href: '/resumes', label: 'Resumes', id: 'resumes' },
];

export default function RootLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const active = (href: string) =>
    pathname === href ||
    (href === '/applications' && pathname.startsWith('/applications/'));
  const validPath = routes.filter((route) => active(route.href));

  if (!validPath.length && pathname !== '/profile') {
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
                  aria-current={active(route.href) ? 'page' : undefined}
                >
                  {route.label}
                </Link>
              ))}
            </nav>
            <nav className="profile-navigation" aria-label="Profile navigation">
              <Link
                href="/profile"
                aria-current={active('/profile') ? 'page' : undefined}
              >
                <span className="profile-nav-icon" aria-hidden="true">
                  ●
                </span>{' '}
                Profile
              </Link>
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
