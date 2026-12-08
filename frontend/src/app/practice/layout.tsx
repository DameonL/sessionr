"use client";

import Link from '@/utils/routerCompat';
import { usePathname } from '@/utils/routerCompat';
import { useEffect } from 'react';
import { rememberReturnUrl } from '../../services/returnUrl';
import { currentUserId, useAuthStatus, useSignal } from '../../state/appState';
import { TabNav, type Tab } from '../../components/TabNav';
import {
  IconClock,
  IconGuitar,
  IconHeadphones,
  IconListMusic,
  IconSliders,
  IconUsers,
} from '../../components/Icons';

/**
 * Ear training and interval drills are open to everyone; the tabs built on a
 * personal repertoire are hidden when signed out and gate themselves (see the
 * RequireAuth wrappers on their routes in App.tsx) if reached by URL.
 */
export default function PracticeLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '/practice/ear';
  const userId = useSignal(currentUserId);
  const status = useAuthStatus();
  const signedIn = !!userId;

  const tabs: Tab[] = [
    ...(signedIn
      ? [
          { href: '/practice/queue', label: 'Daily Queue', icon: <IconClock size={15} /> },
          { href: '/practice/sets', label: 'Medley Sets', icon: <IconListMusic size={15} /> },
        ]
      : []),
    { href: '/practice/ear', label: 'Ear Training', icon: <IconHeadphones size={15} /> },
    { href: '/practice/intervals', label: 'Intervals', icon: <IconSliders size={15} /> },
    { href: '/practice/fretboard', label: 'Fretboard', icon: <IconGuitar size={15} /> },
    ...(signedIn
      ? [{ href: '/practice/session', label: 'Virtual Session', icon: <IconUsers size={15} /> }]
      : []),
  ];

  // Screen wake lock active for the practice pages
  useEffect(() => {
    interface WakeLockSentinel {
      release(): Promise<void>;
    }
    let wakeLock: WakeLockSentinel | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: {
        request(type: 'screen'): Promise<WakeLockSentinel>;
      };
    };
    if (typeof window !== 'undefined' && nav.wakeLock) {
      nav.wakeLock
        .request('screen')
        .then((lock) => { wakeLock = lock; })
        .catch(() => {});
    }
    return () => {
      if (wakeLock) {
        wakeLock.release().catch(() => {});
      }
    };
  }, []);

  return (
    <section>
      <div className="page-header">
        <div>
          <h1>Practice Room</h1>
          <p className="page-subtitle">
            Sharpen your ear, drill intervals, map the fretboard, and rehearse your session repertoire.
          </p>
        </div>
      </div>

      {status === 'pending' && signedIn ? (
        <div className="card" style={{ padding: '1.5rem', minHeight: '120px' }} />
      ) : (
        <>
          <TabNav
            tabs={tabs}
            activeHref={pathname}
            fallbackHref={signedIn ? '/practice/queue' : '/practice/ear'}
            label="Practice Room"
            mobileMode="scroll"
          />

          {!signedIn && (
            <p className="tune-meta" style={{ marginTop: '-0.75rem', marginBottom: '1.25rem' }}>
              <Link href="/login" prefetch={false} onClick={() => rememberReturnUrl()}>
                Sign in
              </Link>{' '}
              for your daily queue, medley sets, and virtual session.
            </p>
          )}

          {children}
        </>
      )}
    </section>
  );
}
