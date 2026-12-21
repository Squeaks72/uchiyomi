'use client';
// Discover -> one source browsed by its own filters (fork, 2026-12-21): components/SourceFilters.tsx. `?source=` names the source,
// replaced (never pushed) as another is picked, so Back returns to Discover.
import { Suspense, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuth, canDownload } from '@/lib/auth';
import { t as tr } from '@/lib/i18n';
import { BackToDiscover, SourceFilters } from '@/components/SourceFilters';

function Inner() {
  const params = useSearchParams();
  const { user } = useAuth();
  const onSource = useCallback((id: string) => {
    try {
      const u = new URL(window.location.href);
      if (u.searchParams.get('source') === id) return;
      u.searchParams.set('source', id);
      window.history.replaceState(window.history.state, '', `${u.pathname}${u.search}${u.hash}`);
    } catch { /* the page works the same without it */ }
  }, []);
  // A reader who may not reach the sources has Discover's own member view; every route this page calls refuses them.
  if (user && !canDownload(user)) {
    return <div className="px-4 py-10 text-center text-sm text-fog-300 lg:px-0"><BackToDiscover /><p className="mt-6">{tr('Browsing sources is not available on this account.')}</p></div>;
  }
  return (
    <div className="min-h-screen-d px-4 pb-16 lg:px-0">
      <div className="mt-4 mb-3"><BackToDiscover /></div>
      <h1 className="mb-4 font-display text-2xl font-semibold text-fog-50">{tr('Browse a source by its filters')}</h1>
      <SourceFilters initial={params.get('source')} onSource={onSource} />
    </div>
  );
}

export default function SourceBrowsePage() {
  return (
    <Suspense fallback={<div className="min-h-screen-d" />}>
      <Inner />
    </Suspense>
  );
}
