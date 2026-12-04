'use client';

import { useMemo } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import type { PriceLog, Channel, ChannelInfo } from '@/types/database';
import { dateKeyKST } from '@/lib/date-utils';
import { channelName } from '@/lib/channel-utils';

/**
 * 첫날~마지막 날 사이 수집이 하루도 없던 날도 X축에 넣는다 — 빠지면 앞뒤 가격이 이어진 것처럼 보여 공백을 알 수 없다.
 * 키는 KST 날짜 문자열(YYYY-MM-DD)이라 날짜만 더하면 된다.
 */
export function fillDateGaps<T extends Record<string, number | string>>(byDate: Map<string, T>): (T | { date: string })[] {
  const keys = [...byDate.keys()].sort();
  if (keys.length < 2) return keys.map((k) => byDate.get(k)!);
  const out: (T | { date: string })[] = [];
  const last = Date.parse(`${keys[keys.length - 1]}T00:00:00Z`);
  for (let t = Date.parse(`${keys[0]}T00:00:00Z`); t <= last; t += 86_400_000) {
    const key = new Date(t).toISOString().slice(0, 10);
    out.push(byDate.get(key) ?? { date: key });
  }
  return out;
}

interface PriceChartProps {
  data: PriceLog[];
  /** 노출 채널(정렬됨) — 선 순서·이름의 기준 */
  channels: ChannelInfo[];
  /** 그릴 채널 — 31개를 한꺼번에 그리면 읽을 수 없어 호출 측이 고른다 */
  visibleChannels: Channel[];
  colorOf: (channel: Channel) => string;
  height?: number;
}

/**
 * 채널별 일별 가격 선. 같은 KST 날짜·채널은 최저값 1점 — 한 번 튄 가격에 선이 흔들리지 않게.
 * 수집이 없는 날은 선을 잇지 않는다: 이으면 그날도 그 가격이었던 것처럼 보인다.
 */
export default function PriceChart({ data, channels, visibleChannels, colorOf, height = 400 }: PriceChartProps) {
  const chartData = useMemo(() => {
    const map = new Map<string, Record<string, number | string>>();
    const sorted = [...data].sort((a, b) => a.collected_at.localeCompare(b.collected_at));
    for (const log of sorted) {
      if (log.price === null) continue; // 가격 없는 품절은 선에 찍을 값이 없다
      const key = dateKeyKST(log.collected_at);
      if (!map.has(key)) map.set(key, { date: key });
      const entry = map.get(key)!;
      const prev = entry[log.channel];
      if (typeof prev !== 'number' || log.price < prev) entry[log.channel] = log.price;
    }
    return fillDateGaps(map);
  }, [data]);

  const lines = useMemo(() => {
    const has = new Set(data.map((l) => l.channel));
    return channels.map((c) => c.code).filter((c) => has.has(c) && visibleChannels.includes(c));
  }, [data, channels, visibleChannels]);

  if (lines.length === 0) {
    return <div className="text-center text-gray-400 py-12">그린 채널에 가격 기록이 없어요.</div>;
  }

  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={chartData} margin={{ top: 10, right: 20, left: 10, bottom: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
        <XAxis dataKey="date" fontSize={11} tick={{ fill: '#6b7280' }} />
        <YAxis
          fontSize={11}
          tick={{ fill: '#6b7280' }}
          tickFormatter={(value: number) => value.toLocaleString('ko-KR')}
          domain={['dataMin - 500', 'dataMax + 500']}
          allowDecimals={false}
        />
        <Tooltip
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          formatter={(value: any) => {
            if (value === undefined || value === null) return ['-'];
            return [Number(value).toLocaleString('ko-KR') + '원'];
          }}
          labelFormatter={(label) => `날짜: ${label}`}
          contentStyle={{ fontSize: 12 }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {lines.map((channel) => (
          <Line
            key={channel}
            type="monotone"
            dataKey={channel}
            name={channelName(channels, channel)}
            stroke={colorOf(channel)}
            strokeWidth={2}
            dot={{ r: 3 }}
            activeDot={{ r: 5 }}
            connectNulls={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
