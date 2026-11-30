'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Brand } from '@/types/database';
import { normalizeBrand } from '@/lib/brand-utils';

interface Props {
  /** 현재 선택된 브랜드명 (자유 입력) */
  value: string;
  onChange: (next: string) => void;
  /** 바깥 <label htmlFor>와 연결할 input id */
  id?: string;
  /** 외부에서 미리 받은 브랜드 목록 — 미지정 시 자체 fetch */
  brands?: Brand[];
  placeholder?: string;
}

/**
 * 자동완성 가능한 브랜드 입력 — 기존 브랜드 검색 + 신규 추가.
 * 검증은 서버에서 하므로 여기서는 표기 그대로 onChange.
 * WAI-ARIA combobox 패턴: ↑↓로 후보 이동, Enter로 선택, Esc로 목록 닫기.
 */
export default function BrandCombobox({
  value,
  onChange,
  id,
  brands: brandsProp,
  placeholder = '브랜드명 검색 또는 신규 입력…',
}: Props) {
  const [internalBrands, setInternalBrands] = useState<Brand[]>([]);
  const brands = brandsProp ?? internalBrands;
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);
  const autoId = useId();
  const inputId = id ?? `${autoId}-input`;
  const listId = `${autoId}-list`;
  const optionId = (i: number) => `${autoId}-opt-${i}`;

  useEffect(() => {
    if (brandsProp) return;
    let cancelled = false;
    fetch('/api/brands')
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && Array.isArray(data)) setInternalBrands(data as Brand[]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [brandsProp]);

  const candidates = useMemo(() => {
    const key = normalizeBrand(value);
    if (!key) return brands.slice(0, 8);
    return brands
      .filter((b) => normalizeBrand(b.name).includes(key))
      .slice(0, 8);
  }, [brands, value]);

  const exactHit = useMemo(() => {
    if (!value.trim()) return null;
    const key = normalizeBrand(value);
    return brands.find((b) => normalizeBrand(b.name) === key) ?? null;
  }, [brands, value]);

  const listOpen = open && candidates.length > 0;

  const choose = (name: string) => {
    onChange(name);
    setOpen(false);
    setActiveIndex(-1);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActiveIndex((i) => (candidates.length === 0 ? -1 : (i + 1) % candidates.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActiveIndex((i) =>
        candidates.length === 0 ? -1 : (i <= 0 ? candidates.length : i) - 1
      );
    } else if (e.key === 'Enter') {
      // 후보를 고르는 중일 때만 가로챈다 — 아니면 폼 제출이 그대로 동작
      if (listOpen && activeIndex >= 0 && candidates[activeIndex]) {
        e.preventDefault();
        choose(candidates[activeIndex].name);
      }
    } else if (e.key === 'Escape') {
      // 목록이 열려 있을 때는 목록만 닫는다. App Router는 React 루트가 document라
      // stopPropagation으로는 Modal의 document 리스너를 못 막는다 — "처리됨" 표시로 알린다
      if (listOpen) {
        e.preventDefault();
        setOpen(false);
        setActiveIndex(-1);
      }
    }
  };

  return (
    <div
      ref={wrapRef}
      className="relative"
      onBlur={(e) => {
        // 포커스가 이 컴포넌트 밖으로 나가면(Tab, 바깥 클릭) 목록을 닫는다
        if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
          setActiveIndex(-1);
        }
      }}
    >
      <input
        id={inputId}
        name="brand_name"
        type="text"
        role="combobox"
        aria-expanded={listOpen}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={listOpen && activeIndex >= 0 ? optionId(activeIndex) : undefined}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActiveIndex(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900"
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
      />
      <div className="mt-1 text-xs" aria-live="polite">
        {value &&
          (exactHit ? (
            <span className="text-green-700">
              <span aria-hidden="true">✓ </span>기존 브랜드:{' '}
              <span translate="no">{exactHit.name}</span>
            </span>
          ) : (
            <span className="text-blue-700">
              <span aria-hidden="true">🆕 </span>신규 브랜드로 추가됨
            </span>
          ))}
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label="브랜드 후보"
        hidden={!listOpen}
        className="absolute left-0 right-0 z-20 mt-1 max-h-56 overflow-y-auto overscroll-contain bg-white border border-gray-200 rounded-md shadow-lg"
      >
        {candidates.map((b, i) => (
          <li
            key={b.id}
            id={optionId(i)}
            role="option"
            aria-selected={i === activeIndex}
            // 마우스다운에서 포커스를 뺏지 않게 해야 onBlur로 목록이 먼저 닫히지 않는다
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(b.name)}
            translate="no"
            className={`cursor-pointer px-3 py-1.5 text-sm text-gray-800 hover:bg-blue-50 ${
              i === activeIndex ? 'bg-blue-50' : ''
            }`}
          >
            {b.name}
          </li>
        ))}
      </ul>
    </div>
  );
}
