'use client';
// The installed app's "Continue reading" shortcut (public/manifest.webmanifest, 2026-12-02). It used to open Home, which
// is one more tap from what it says. This page asks /api/home for the first Keep reading chapter -- the same answer and
// the same query as Home's own rail, so the cache is shared -- and opens it in the reader; with nothing to continue, or
// if the server cannot be asked, it goes to Home. `replace`, so Back from the reader does not land here and bounce.
//
// Only rendered signed in: AppShell shows the sign-in screen instead, and an offline launch is sent to the downloads.
import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { HomePayload } from '@/lib/types';
import { t as tr } from '@/lib/i18n';

/** Where the shortcut goes for a home answer: its first Keep reading chapter, else Home. */
function continueTarget(home: Pick<HomePayload, 'onDeck'> | undefined | null): string {
  const next = home?.onDeck?.[0];
  return next?.id ? `/reader/?book=${encodeURIComponent(next.id)}` : '/';
}

export default function ContinuePage() {
  const router = useRouter();
  const { data, isError } = useQuery({ queryKey: ['home'], queryFn: () => api<HomePayload>('/api/home') });
  useEffect(() => {
    if (isError) router.replace('/');
    else if (data) router.replace(continueTarget(data));
  }, [data, isError, router]);
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-sm text-fog-400" data-continue-redirect>
      <p>{tr('Opening your next chapter…')}</p>
      <Link href="/" className="text-fog-300 underline">{tr('Go to Home')}</Link>
    </div>
  );
}
