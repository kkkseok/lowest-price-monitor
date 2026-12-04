'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useUrlState, enumCodec } from '@/hooks/useUrlState';
import { useHereHref } from '@/hooks/useHereHref';
import { detailHref } from '@/lib/back-link';
import type { SoldoutResponse, SoldoutRow } from '@/types/database';

type View = 'issues' | 'sold_out' | 'failed';
const VIEW_CODEC = enumCodec<View>(['issues', 'sold_out', 'failed'], 'issues');

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 품절이면 품절 확인일, 확인 실패면 사유 */
function statusNote(r: SoldoutRow): string {
  if (r.state !== 'sold_out') return r.reason ?? '';
  return r.since ? `${md(r.since)}${r.since_open ? ' 이전' : ''}부터` : '확인일 모름';
}

/** JKM 품절 확인 — 품절·확인 실패 건을 바로 보고, 상품마다 채널 가격과 품절 확인일을 본다 */
export default function SoldoutClient() {
  const [data, setData] = useState<SoldoutResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useUrlState<View>('view', 'issues', VIEW_CODEC);
  const here = useHereHref();

  useEffect(() => {
    let alive = true;
    fetch('/api/soldout')
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? '품절 목록을 불러오지 못했어요.');
        return body as SoldoutResponse;
      })
      .then((d) => alive && setData(d))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : '품절 목록을 불러오지 못했어요.'));
    return () => {
      alive = false;
    };
  }, []);

  const rows = (data?.rows ?? []).filter((r) => view === 'issues' || r.state === view);
  const cards: { key: View | null; label: string; value: number | undefined; tone: string }[] = [
    { key: 'sold_out', label: '품절', value: data?.counts.sold_out, tone: 'text-red-700' },
    { key: 'failed', label: '확인 실패', value: data?.counts.failed, tone: 'text-amber-700' },
    { key: null, label: '판매중', value: data?.counts.on_sale, tone: 'text-gray-900' },
    { key: null, label: '확인 전', value: data?.counts.pending, tone: 'text-gray-500' },
  ];

  return (
    <div>
      <h1 className="text-xl sm:text-2xl font-bold text-gray-900 mb-4">품절</h1>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
        {cards.map((c) => {
          const active = c.key !== null && view === c.key;
          const body = (
            <>
              <span className="block text-xs text-gray-600">{c.label}</span>
              <span className={`block text-xl font-semibold tabular-nums ${c.tone}`}>
                {c.value === undefined ? ' ' : `${c.value.toLocaleString('ko-KR')}건`}
              </span>
            </>
          );
          return c.key ? (
            <button
              key={c.label}
              type="button"
              aria-pressed={active}
              onClick={() => setView(active ? 'issues' : (c.key as View))}
              className={`text-left rounded-lg border px-3 py-2 ${active ? 'border-blue-500 bg-blue-50' : 'border-gray-200 bg-white hover:bg-gray-50'}`}
            >
              {body}
            </button>
          ) : (
            <div key={c.label} className="rounded-lg border border-gray-200 bg-white px-3 py-2">
              {body}
            </div>
          );
        })}
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-700 bg-red-50 rounded px-3 py-2 mb-4">
          {error}
        </p>
      )}
      {!data && !error && (
        <p className="text-sm text-gray-600" role="status">
          불러오는 중이에요…
        </p>
      )}
      {data && rows.length === 0 && (
        <p className="text-sm text-gray-600">
          {data.counts.on_sale + data.counts.pending + data.counts.sold_out + data.counts.failed === 0
            ? '품절을 확인할 상품이 없어요. 상품 관리에서 품절 목록을 올려 주세요.'
            : '품절이나 확인 실패인 건이 없어요.'}
        </p>
      )}

      {rows.length > 0 && (
        // 모바일은 카드 — 좁은 폭에 7열 표를 넣으면 상품명이 한 글자씩 꺾인다
        <ul className="md:hidden space-y-2">
          {rows.map((r) => (
            <li key={`${r.product_id}:${r.channel}`} className="bg-white rounded-lg border border-gray-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${
                    r.state === 'sold_out' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  {r.state === 'sold_out' ? '품절' : '확인 실패'}
                </span>
                <span className="text-xs text-gray-600">{statusNote(r)}</span>
              </div>
              <Link href={detailHref(r.product_id, here)} className="mt-1.5 block text-sm font-medium text-gray-900 hover:text-blue-700">
                {r.product_name}
              </Link>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-gray-600">
                <span>
                  {r.channel_name}
                  {r.material_code ? ` · ${r.material_code}` : ''}
                  {r.price !== null ? ` · ${won(r.price)}` : ''}
                </span>
                <a href={r.url} target="_blank" rel="noopener noreferrer" className="shrink-0 min-h-8 inline-flex items-center text-blue-700 hover:underline">
                  판매 페이지
                  <span className="sr-only"> ({r.channel_name}, 새 탭)</span>
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}

      {rows.length > 0 && (
        <div className="hidden md:block overflow-x-auto bg-white rounded-lg border border-gray-200">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">상태</th>
                <th scope="col" className="px-3 py-2 text-left font-medium">상품명</th>
                <th scope="col" className="px-3 py-2 text-left font-medium">자재코드</th>
                <th scope="col" className="px-3 py-2 text-left font-medium">채널</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">가격</th>
                <th scope="col" className="px-3 py-2 text-left font-medium">품절 확인일 · 사유</th>
                <th scope="col" className="px-3 py-2 text-left font-medium">판매 페이지</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.product_id}:${r.channel}`} className="border-t border-gray-100">
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${
                        r.state === 'sold_out' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {r.state === 'sold_out' ? '품절' : '확인 실패'}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <Link href={detailHref(r.product_id, here)} className="text-gray-900 hover:text-blue-700 hover:underline">
                      {r.product_name}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-gray-600 tabular-nums">{r.material_code ?? ''}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-gray-800">{r.channel_name}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-gray-700">{r.price !== null ? won(r.price) : ''}</td>
                  <td className="px-3 py-2 text-gray-700">{statusNote(r)}</td>
                  <td className="px-3 py-2">
                    <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline whitespace-nowrap">
                      열기
                      <span className="sr-only"> ({r.channel_name} 판매 페이지, 새 탭)</span>
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
