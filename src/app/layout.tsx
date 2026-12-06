import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'AI Avatar Studio',
  description: 'Hybrid Local/Cloud AI Avatar Desktop Application',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja" className="dark">
      <body className="h-screen overflow-hidden bg-slate-950 text-slate-100">
        {children}
      </body>
    </html>
  );
}
