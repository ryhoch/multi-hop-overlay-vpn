import type { VpnNode } from '../api/registry';

interface Props {
  node: VpnNode;
  selected: boolean;
  onSelect: (node: VpnNode) => void;
}

export function NodeCard({ node, selected, onSelect }: Props) {
  return (
    <button
      onClick={() => onSelect(node)}
      className={[
        'w-full text-left p-4 rounded-lg border transition-all',
        selected
          ? 'border-ctp-green bg-ctp-surface0 shadow-[0_0_0_1px_#A6E3A1]'
          : 'border-ctp-surface1 bg-ctp-surface0 hover:border-ctp-surface2',
      ].join(' ')}
    >
      <div className="flex items-center justify-between mb-3">
        <span className="font-medium text-ctp-text text-sm">{node.location}</span>
        <span
          className={[
            'w-2 h-2 rounded-full',
            node.online ? 'bg-ctp-green shadow-[0_0_6px_#A6E3A1]' : 'bg-ctp-surface2',
          ].join(' ')}
        />
      </div>

      <div className="font-mono text-xs text-ctp-subtext0 truncate mb-3">{node.endpoint}</div>

      <div className="flex items-center gap-4 text-xs">
        <span className="text-ctp-subtext0">
          {node.latency !== null ? (
            <span className={node.latency < 80 ? 'text-ctp-green' : node.latency < 150 ? 'text-ctp-yellow' : 'text-ctp-red'}>
              {node.latency}ms
            </span>
          ) : (
            <span className="text-ctp-overlay0">—ms</span>
          )}
        </span>

        <div className="flex-1">
          <div className="flex items-center justify-between text-ctp-subtext0 mb-1">
            <span>load</span>
            <span>{node.load}%</span>
          </div>
          <div className="h-1 bg-ctp-surface1 rounded-full overflow-hidden">
            <div
              className={[
                'h-full rounded-full transition-all',
                node.load < 60 ? 'bg-ctp-green' : node.load < 85 ? 'bg-ctp-yellow' : 'bg-ctp-red',
              ].join(' ')}
              style={{ width: `${node.load}%` }}
            />
          </div>
        </div>
      </div>
    </button>
  );
}
