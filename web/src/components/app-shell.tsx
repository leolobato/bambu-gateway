import { Camera, House, ListChecks, Printer, Settings, type LucideIcon } from 'lucide-react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';

export function AppShell() {
  const onSettings = useLocation().pathname === '/settings';

  return (
    <div className="app-shell min-h-dvh bg-bg-0 text-text-0 font-sans">
      <header className="flex items-center px-4 md:px-6 py-3.5 border-b border-border">
        <div className="flex items-center gap-2.5 text-[15px] font-bold text-white">
          <div className="w-2.5 h-2.5 rounded-[3px] bg-gradient-to-br from-accent to-accent-strong" />
          Bambu Gateway
        </div>

        <nav
          aria-label="Main"
          className="app-navigation fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 bg-bg-1 border-t border-border md:static md:flex md:flex-1 md:items-center md:bg-transparent md:border-0"
        >
          <div
            className={cn(
              'contents md:flex md:mx-auto md:gap-1 md:bg-bg-1 md:border md:border-border md:rounded-full md:p-[3px] transition-opacity duration-fast',
              onSettings && 'md:opacity-50',
            )}
          >
            <TabLink to="/" icon={House} label="Home" desktopLabel="Dashboard" />
            <TabLink to="/camera" icon={Camera} label="Camera" />
            <TabLink to="/print" icon={Printer} label="Print" />
            <TabLink to="/jobs" icon={ListChecks} label="Jobs" />
          </div>
          <TabLink to="/settings" icon={Settings} label="Settings" />
        </nav>
      </header>

      <main className="max-w-[720px] mx-auto px-4 sm:px-6 py-6">
        <Outlet />
      </main>
    </div>
  );
}

function TabLink({ to, icon: Icon, label, desktopLabel }: {
  to: string;
  icon: LucideIcon;
  label: string;
  desktopLabel?: string;
}) {
  const settings = to === '/settings';
  return (
    <NavLink
      to={to}
      end={to === '/'}
      className={({ isActive }) =>
        cn(
          'flex flex-col items-center justify-center gap-1 text-center text-[0.6875rem] leading-tight font-medium transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2',
          'md:flex-row md:rounded-full md:px-4 md:py-1.5 md:text-[13px] md:leading-normal',
          settings && 'md:gap-1.5 md:px-3.5 md:border md:border-border md:bg-bg-1 md:hover:bg-surface-1',
          isActive
            ? 'bg-surface-3 text-white font-semibold'
            : 'text-text-1 hover:text-white',
        )
      }
    >
      <Icon aria-hidden className={cn('h-5 w-5', settings ? 'md:h-4 md:w-4' : 'md:hidden')} />
      <span className={cn('max-w-full [overflow-wrap:anywhere]', desktopLabel && 'md:hidden')}>
        {label}
      </span>
      {desktopLabel && <span className="hidden md:inline">{desktopLabel}</span>}
    </NavLink>
  );
}
