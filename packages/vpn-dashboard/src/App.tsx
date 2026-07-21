import { BrowserRouter, Routes, Route, NavLink, useLocation } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { Connect } from './pages/Connect';
import { Nodes } from './pages/Nodes';
import { MyNode } from './pages/MyNode';
import { MultiHop } from './pages/MultiHop';
import { Settings } from './pages/Settings';
import { useVeilStore } from './store';
import { useNodeNetwork } from './lib/nodeApi';

const NAV_ITEMS = [
  { to: '/', label: 'Connect', icon: ShieldIcon },
  { to: '/nodes', label: 'Nodes', icon: GridIcon },
  { to: '/my-node', label: 'My Node', icon: ServerIcon },
  { to: '/multihop', label: 'Multi-Hop', icon: RouteIcon },
  { to: '/settings', label: 'Settings', icon: GearIcon },
] as const;

function Sidebar() {
  const isConnected = useVeilStore((s) => s.isConnected);
  const { netStatus } = useNodeNetwork();
  const allOffline = netStatus.allOffline;

  return (
    <nav className="w-52 flex-shrink-0 bg-ctp-mantle border-r border-ctp-surface0 flex flex-col py-4">
      {/* Logo */}
      <div className="px-5 mb-6">
        <div className="flex items-center gap-2.5">
          <div
            className={[
              'w-2.5 h-2.5 rounded-full transition-all',
              isConnected ? 'bg-ctp-green shadow-[0_0_8px_#A6E3A1]' : 'bg-ctp-surface2',
            ].join(' ')}
          />
          <span className="text-ctp-text font-semibold text-sm tracking-wide">Veil</span>
        </div>

        {/* NETWORK OFFLINE badge */}
        {allOffline && (
          <div className="mt-2 flex items-center gap-1.5 text-xs text-ctp-red">
            <span className="w-1.5 h-1.5 rounded-full bg-ctp-red animate-pulse" />
            NETWORK OFFLINE
          </div>
        )}
      </div>

      {/* Nav links */}
      <div className="flex-1 space-y-0.5 px-2">
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              [
                'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all',
                isActive
                  ? 'bg-ctp-surface0 text-ctp-text'
                  : 'text-ctp-subtext0 hover:bg-ctp-surface0/60 hover:text-ctp-text',
              ].join(' ')
            }
          >
            {({ isActive }) => (
              <>
                <Icon
                  className={['w-4 h-4', isActive ? 'text-ctp-green' : 'text-current'].join(' ')}
                />
                {label}
              </>
            )}
          </NavLink>
        ))}
      </div>

      {/* Node health dots */}
      <div className="px-5 pt-3 pb-1">
        <div className="flex items-center gap-1.5">
          {[1, 2, 3].map((n) => {
            const nodeOnline = netStatus.onlineNodes >= n;
            return (
              <div
                key={n}
                title={`node-${n}`}
                className={[
                  'w-1.5 h-1.5 rounded-full transition-colors',
                  nodeOnline ? 'bg-ctp-green' : 'bg-ctp-red',
                ].join(' ')}
              />
            );
          })}
          <span className="text-xs text-ctp-overlay0 ml-1">
            {netStatus.onlineNodes}/{netStatus.totalNodes}
          </span>
        </div>
      </div>

      {/* Version */}
      <div className="px-5 pt-1">
        <span className="text-xs text-ctp-overlay0">Veil v1.0.0</span>
      </div>
    </nav>
  );
}

function AnimatedRoutes() {
  const location = useLocation();
  return (
    <AnimatePresence mode="wait">
      <Routes location={location} key={location.pathname}>
        <Route path="/" element={<Connect />} />
        <Route path="/nodes" element={<Nodes />} />
        <Route path="/my-node" element={<MyNode />} />
        <Route path="/multihop" element={<MultiHop />} />
        <Route path="/settings" element={<Settings />} />
      </Routes>
    </AnimatePresence>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <div className="flex h-screen overflow-hidden">
        <Sidebar />
        <main className="flex-1 overflow-y-auto bg-ctp-base">
          <AnimatedRoutes />
        </main>
      </div>
    </BrowserRouter>
  );
}

// ── Icons ──────────────────────────────────────────────────────────────────────

function ShieldIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}

function GridIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  );
}

function ServerIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <rect x="2" y="2" width="20" height="8" rx="2" />
      <rect x="2" y="14" width="20" height="8" rx="2" />
      <line x1="6" y1="6" x2="6.01" y2="6" strokeLinecap="round" strokeWidth={2} />
      <line x1="6" y1="18" x2="6.01" y2="18" strokeLinecap="round" strokeWidth={2} />
    </svg>
  );
}

function RouteIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <circle cx="5" cy="6" r="3" />
      <circle cx="19" cy="18" r="3" />
      <path strokeLinecap="round" d="M5 9v3a4 4 0 004 4h6" />
      <path strokeLinecap="round" d="M13 9l3-3m3 0l-3 3" />
    </svg>
  );
}

function GearIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" />
    </svg>
  );
}
