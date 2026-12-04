'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useUrlState, enumCodec, stringCodec } from '@/hooks/useUrlState';
import SearchInput from '@/components/SearchInput';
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
  const [q, setQ] = useUrlState('q', '', stringCodec);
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

  // 문의받은 상품을 바로 찾게 — 상품명·자재코드·채널명, 띄어 쓴 말은 모두 포함해야 맞음
  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = (data?.rows ?? []).filter(
    (r) =>
      (view === 'issues' || r.state === view) &&
      terms.every((t) => `${r.product_name} ${r.material_code ?? ''} ${r.channel_name}`.toLowerCase().includes(t))
  );
  const cards: { label: string; value: number | undefined; tone: string }[] = [
    { label: '품절', value: data?.counts.sold_out, tone: 'text-red-700' },
    { label: '확인 실패', value: data?.counts.failed, tone: 'text-amber-700' },
    { label: '판매중', value: data?.counts.on_sale, tone: 'text-gray-900' },
    { label: '확인 전', value: data?.counts.pending, tone: 'text-gray-500' },
  ];

  return (
    <div>
      <h1 className="text-xl sm:text-2xl font-bold text-gray-900">품절</h1>
      <p className="mt-1 mb-4 text-sm text-gray-600">
        판매 상태를 확인할 수 있는 판매 페이지 기준이에요. 한 상품이 여러 채널에 있으면 채널마다 한 건으로 셉니다.
      </p>

      {/* 건수 요약 — 보기 전환은 목록 위 탭 하나로 */}
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-lg border border-gray-200 bg-white px-3 py-2">
            <dt className="text-xs text-gray-600">{c.label}</dt>
            <dd className={`text-xl font-semibold tabular-nums ${c.tone}`}>
              {c.value === undefined ? ' ' : `${c.value.toLocaleString('ko-KR')}건`}
            </dd>
          </div>
        ))}
      </dl>

      {data && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="보기" className="inline-flex rounded-md border border-gray-300 bg-white p-0.5 text-sm">
          {(
            [
              ['issues', `조치 대상 ${(data.counts.sold_out + data.counts.failed).toLocaleString('ko-KR')}`],
              ['sold_out', `품절 ${data.counts.sold_out.toLocaleString('ko-KR')}`],
              ['failed', `확인 실패 ${data.counts.failed.toLocaleString('ko-KR')}`],
            ] as [View, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              onClick={() => setView(key)}
              className={`min-h-8 px-3 rounded whitespace-nowrap ${view === key ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-gray-100'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <SearchInput value={q} onChange={setQ} placeholder="상품명·자재코드·채널 검색…" />
        </div>
      )}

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
          {terms.length > 0
            ? `‘${q.trim()}’에 맞는 판매 페이지가 없어요.`
            : data.counts.on_sale + data.counts.pending + data.counts.sold_out + data.counts.failed === 0
            ? '품절을 확인할 상품이 없어요. 상품 관리에서 품절 목록을 올려 주세요.'
            : `${
                view === 'failed'
                  ? '확인 실패로 분류된 판매 페이지가 없어요.'
                  : view === 'sold_out'
                    ? '품절인 판매 페이지가 없어요.'
                    : '품절이나 확인 실패인 판매 페이지가 없어요.'
              }${data.counts.pending > 0 ? ` 아직 확인 전인 판매 페이지가 ${data.counts.pending.toLocaleString('ko-KR')}건 있어요.` : ''}`}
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
