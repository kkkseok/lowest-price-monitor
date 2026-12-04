'use client';

import { createContext, useContext } from 'react';
import type { Role } from '@/lib/auth';
import type { Company } from '@/types/database';

// 밖에서 쓰면 운영자로 — 개발자 정보가 실수로 보이는 쪽보다 안 보이는 쪽이 안전하다
const RoleContext = createContext<Role>('operator');

/** 레이아웃(서버)이 세션 쿠키로 정한 역할을 화면에 내린다. 실제 차단은 proxy와 API가 한다 */
export function RoleProvider({ role, children }: { role: Role; children: React.ReactNode }) {
  return <RoleContext.Provider value={role}>{children}</RoleContext.Provider>;
}

const CompanyContext = createContext<Company>('twowings');

/** 레이아웃이 회사 쿠키로 정한 회사 — 화면 표시만 다르게 할 때 쓴다(거르기는 API가 한다) */
export function CompanyProvider({ company, children }: { company: Company; children: React.ReactNode }) {
  return <CompanyContext.Provider value={company}>{children}</CompanyContext.Provider>;
}

export function useCompany(): Company {
  return useContext(CompanyContext);
}

export function useIsDeveloper(): boolean {
  return useContext(RoleContext) === 'developer';
}
