import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Ledgerly',
  description: 'Invoicing for small teams.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav className="nav">
          <Link href="/" className="brand">
            Ledgerly
          </Link>
          <Link href="/dashboard">Dashboard</Link>
          <Link href="/changelog">Changelog</Link>
        </nav>
        <main>{children}</main>
      </body>
    </html>
  );
}
