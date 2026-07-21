import { motion, AnimatePresence } from 'framer-motion';

interface Props {
  connected: boolean;
  currentIP: string | null;
  selectedLocation: string | null;
}

export function ConnectionStatus({ connected, currentIP, selectedLocation }: Props) {
  return (
    <div className="flex flex-col items-center gap-4">
      {/* Animated ring */}
      <div className="relative flex items-center justify-center">
        <AnimatePresence>
          {connected && (
            <motion.div
              key="ring"
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              className="absolute w-32 h-32 rounded-full border-2 border-ctp-green opacity-30"
              style={{ boxShadow: '0 0 32px #A6E3A1' }}
            />
          )}
        </AnimatePresence>
        <div
          className={[
            'w-24 h-24 rounded-full flex items-center justify-center transition-all duration-500',
            connected
              ? 'bg-ctp-surface0 border-2 border-ctp-green shadow-[0_0_24px_#A6E3A1]'
              : 'bg-ctp-surface0 border-2 border-ctp-surface1',
          ].join(' ')}
        >
          <ShieldIcon connected={connected} />
        </div>
      </div>

      {/* Status text */}
      <div className="text-center">
        <div
          className={[
            'text-2xl font-semibold tracking-wide',
            connected ? 'text-ctp-green' : 'text-ctp-subtext0',
          ].join(' ')}
        >
          {connected ? 'Protected' : 'Unprotected'}
        </div>
        {connected && selectedLocation && (
          <div className="text-sm text-ctp-subtext0 mt-1">{selectedLocation}</div>
        )}
      </div>

      {/* IP */}
      <div className="text-center">
        <div className="text-xs text-ctp-overlay0 uppercase tracking-widest mb-1">
          {connected ? 'VPN IP' : 'Your IP'}
        </div>
        <div className="font-mono text-ctp-text text-sm">
          {currentIP ?? '—.—.—.—'}
        </div>
      </div>
    </div>
  );
}

function ShieldIcon({ connected }: { connected: boolean }) {
  return (
    <svg
      width="40"
      height="40"
      viewBox="0 0 24 24"
      fill="none"
      stroke={connected ? '#A6E3A1' : '#585B70'}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      {connected && (
        <polyline points="9 12 11 14 15 10" />
      )}
    </svg>
  );
}
