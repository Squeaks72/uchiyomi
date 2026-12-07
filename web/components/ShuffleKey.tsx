'use client';
// Home's random key. It was "Shuffle read" (2026-11), one of four random actions; since 2026-12-02 it is the app's one
// "Surprise me" (components/SurpriseMe.tsx), whose sheet offers Open a series and Start shuffle read -- the shuffle with
// its library picker, unchanged.
import { useEffect } from 'react';
import { setShuffleOn } from '@/lib/shuffle';
import { SurpriseMe } from './SurpriseMe';

export function ShuffleKey() {
  // Home is outside shuffle mode. The reader clears the flag as it closes, but a page load straight here never closes it.
  useEffect(() => { setShuffleOn(false); }, []);
  return <SurpriseMe className="btn-key btn-key-primary disabled:opacity-50" />;
}
