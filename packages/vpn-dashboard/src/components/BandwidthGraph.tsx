import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import type { BandwidthPoint } from '../store';

interface Props {
  data: BandwidthPoint[];
  height?: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B/s`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB/s`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB/s`;
}

export function BandwidthGraph({ data, height = 100 }: Props) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="rxGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#A6E3A1" stopOpacity={0.25} />
            <stop offset="95%" stopColor="#A6E3A1" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="txGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#89B4FA" stopOpacity={0.25} />
            <stop offset="95%" stopColor="#89B4FA" stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis dataKey="time" hide />
        <YAxis hide />
        <Tooltip
          contentStyle={{
            background: '#313244',
            border: '1px solid #45475A',
            borderRadius: '6px',
            color: '#CDD6F4',
            fontSize: '12px',
          }}
          labelFormatter={() => ''}
          formatter={(value: unknown) => [formatBytes(Number(value)), '']}
          itemStyle={{ padding: '1px 0' }}
        />
        <Area
          type="monotone"
          dataKey="rx"
          name="↓ Download"
          stroke="#A6E3A1"
          strokeWidth={1.5}
          fill="url(#rxGrad)"
          dot={false}
          isAnimationActive={false}
        />
        <Area
          type="monotone"
          dataKey="tx"
          name="↑ Upload"
          stroke="#89B4FA"
          strokeWidth={1.5}
          fill="url(#txGrad)"
          dot={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
