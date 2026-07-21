import { useState } from 'react';
import type { VpnNode } from '../api/registry';

interface Props {
  hops: VpnNode[];
  onReorder: (newHops: VpnNode[]) => void;
  onRemove: (index: number) => void;
}

export function HopChain({ hops, onReorder, onRemove }: Props) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  function handleDragStart(e: React.DragEvent, index: number) {
    setDragIndex(index);
    e.dataTransfer.effectAllowed = 'move';
  }

  function handleDragOver(e: React.DragEvent, index: number) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setOverIndex(index);
  }

  function handleDrop(e: React.DragEvent, targetIndex: number) {
    e.preventDefault();
    if (dragIndex === null || dragIndex === targetIndex) {
      setDragIndex(null);
      setOverIndex(null);
      return;
    }
    const next = [...hops];
    const moved = next.splice(dragIndex, 1)[0];
    if (moved !== undefined) next.splice(targetIndex, 0, moved);
    onReorder(next);
    setDragIndex(null);
    setOverIndex(null);
  }

  function handleDragEnd() {
    setDragIndex(null);
    setOverIndex(null);
  }

  if (hops.length === 0) {
    return (
      <div className="text-center text-ctp-overlay0 text-sm py-8">
        No hops configured. Add nodes below.
      </div>
    );
  }

  return (
    <div className="space-y-1">
      {hops.map((hop, i) => (
        <div key={hop.publicKey} className="flex items-center gap-2">
          {/* Hop connector line */}
          {i > 0 && (
            <div className="absolute left-[1.75rem] -mt-3 h-3 w-px bg-ctp-surface1" />
          )}

          <div
            draggable
            onDragStart={e => handleDragStart(e, i)}
            onDragOver={e => handleDragOver(e, i)}
            onDrop={e => handleDrop(e, i)}
            onDragEnd={handleDragEnd}
            className={[
              'flex-1 flex items-center gap-3 p-3 rounded-lg border cursor-grab active:cursor-grabbing transition-all select-none',
              dragIndex === i
                ? 'opacity-40 border-ctp-green'
                : overIndex === i
                  ? 'border-ctp-green bg-ctp-surface1'
                  : 'border-ctp-surface1 bg-ctp-surface0 hover:border-ctp-surface2',
            ].join(' ')}
          >
            {/* Drag handle */}
            <div className="text-ctp-overlay0 flex-shrink-0">
              <svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor">
                <rect x="2" y="1" width="3" height="3" rx="1" />
                <rect x="7" y="1" width="3" height="3" rx="1" />
                <rect x="2" y="5.5" width="3" height="3" rx="1" />
                <rect x="7" y="5.5" width="3" height="3" rx="1" />
                <rect x="2" y="10" width="3" height="3" rx="1" />
                <rect x="7" y="10" width="3" height="3" rx="1" />
              </svg>
            </div>

            {/* Hop number badge */}
            <span className="text-xs font-mono text-ctp-green bg-ctp-surface1 px-2 py-0.5 rounded flex-shrink-0">
              HOP {i + 1}
            </span>

            {/* Node info */}
            <div className="flex-1 min-w-0">
              <div className="text-sm text-ctp-text font-medium truncate">{hop.location}</div>
              <div className="text-xs font-mono text-ctp-subtext0 truncate">{hop.endpoint}</div>
            </div>

            {/* Latency */}
            {hop.latency !== null && (
              <span className="text-xs text-ctp-subtext0 flex-shrink-0">{hop.latency}ms</span>
            )}

            {/* Remove */}
            <button
              onClick={() => onRemove(i)}
              className="text-ctp-overlay0 hover:text-ctp-red transition-colors flex-shrink-0"
              aria-label="Remove hop"
            >
              ✕
            </button>
          </div>
        </div>
      ))}

      {/* Chain path summary */}
      {hops.length >= 2 && (
        <div className="mt-3 px-3 py-2 rounded-lg bg-ctp-mantle text-xs text-ctp-subtext0 font-mono">
          You → {hops.map(h => h.location).join(' → ')} → Internet
        </div>
      )}
    </div>
  );
}
