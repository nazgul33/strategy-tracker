import { useState } from 'react';
import type { ReactNode } from 'react';

import { setToken } from '../api';
import { useT } from '../i18n';
import { ThemeLangToggle } from './ThemeLangToggle';
import { ZonePicker } from './ZonePicker';
import { ZoneSelect } from './ZoneSelect';

export type NavStrategy = 'mr' | 'vr' | 'ib';
export type NavSection = 'runs' | 'pending' | 'visionReview' | 'sim';

const NAV = [
  { href: '#/dashboard', key: 'navDashboard', page: 'dashboard' },
  { href: '#/mr', key: 'navMr', page: 'mr' },
  { href: '#/vr', key: 'navVr', page: 'vr' },
  { href: '#/ib', key: 'navIb', page: 'ib' },
  { href: '#/settings', key: 'navSettings', page: 'settings' },
] as const;

const STRATEGY_KEY = { mr: 'navMr', vr: 'navVr', ib: 'navIb' } as const;

const SECTIONS = [
  { suffix: '', key: 'navRuns', section: 'runs' },
  { suffix: '/pending', key: 'navPending', section: 'pending' },
  { suffix: '/vision-review', key: 'navVisionReview', section: 'visionReview' },
  { suffix: '/sim', key: 'navSim', section: 'sim' },
] as const;

function isStrategy(active: string): active is NavStrategy {
  return active === 'mr' || active === 'vr' || active === 'ib';
}

export function Layout({
  active,
  section,
  children,
}: {
  active: 'dashboard' | NavStrategy | 'settings';
  section?: NavSection;
  children: ReactNode;
}) {
  const t = useT();
  const [picking, setPicking] = useState(false);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <a href="#/dashboard" className="text-base font-bold tracking-tight">
            {t('appName')}
          </a>
          <nav data-testid="topnav" aria-label={t('appName')} className="flex flex-wrap items-center gap-1 text-sm">
            {NAV.map((item) => (
              <a
                key={item.href}
                href={item.href}
                aria-current={active === item.page ? 'page' : undefined}
                className={`rounded px-2.5 py-1.5 font-medium ${
                  active === item.page
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {t(item.key)}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
            <ZoneSelect onChoose={() => setPicking(true)} />
            <ThemeLangToggle />
            <button
              type="button"
              className="rounded border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => {
                setToken(null);
                window.location.hash = '#/login';
              }}
            >
              {t('logout')}
            </button>
          </div>
        </div>
        {isStrategy(active) && (
          <div className="mx-auto max-w-6xl px-4 pb-2">
            <nav data-testid="subnav" aria-label={t(STRATEGY_KEY[active])} className="flex flex-wrap items-center gap-1 text-sm">
              {SECTIONS.map((item) => (
                <a
                  key={item.section}
                  href={`#/${active}${item.suffix}`}
                  aria-current={section === item.section ? 'page' : undefined}
                  className={`rounded px-2 py-1 ${
                    section === item.section
                      ? 'font-medium text-foreground underline underline-offset-4'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t(item.key)}
                </a>
              ))}
            </nav>
          </div>
        )}
      </header>
      <main className="mx-auto w-full max-w-6xl px-4 py-6">{children}</main>
      <footer className="mx-auto max-w-6xl px-4 pb-8 text-center text-[11px] text-muted-foreground">
        {t('appName')}
      </footer>
      {picking && <ZonePicker onClose={() => setPicking(false)} />}
    </div>
  );
}
