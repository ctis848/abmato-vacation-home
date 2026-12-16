import type { Metadata } from 'next';
import React from 'react';
import GlobalStaffMessengerProvider from '@/components/GlobalStaffMessengerProvider';
import './globals.css';

export const metadata: Metadata = {
  title: 'Abmato Vacation Home',
  description:
    'Abmato Vacation Home hospitality platform across Abuja, Lagos, and Ogbomoso.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      style={
        {
          '--font-geist-sans':
            'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
          '--font-geist-mono':
            'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
        } as React.CSSProperties
      }
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col font-sans bg-[#f9f8f6] text-stone-900">
        <GlobalStaffMessengerProvider>{children}</GlobalStaffMessengerProvider>
      </body>
    </html>
  );
}