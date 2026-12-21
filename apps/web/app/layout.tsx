'use client';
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
      <body style={{ fontFamily: 'system-ui', margin: '2rem', maxWidth: 1000 }}>
        <nav
          aria-label="Main navigation"
          style={{ display: 'flex', gap: 16, marginBottom: 24 }}
        >
          {routes.map((route) => (
            <Link href={route.href} key={route.id}>
              {route.label}
            </Link>
          ))}
        </nav>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
