'use client';

import { createContext, useContext } from 'react';
import type { Role } from '@/lib/auth';

// 밖에서 쓰면 운영자로 — 개발자 정보가 실수로 보이는 쪽보다 안 보이는 쪽이 안전하다
const RoleContext = createContext<Role>('operator');

/** 레이아웃(서버)이 세션 쿠키로 정한 역할을 화면에 내린다. 실제 차단은 proxy와 API가 한다 */
export function RoleProvider({ role, children }: { role: Role; children: React.ReactNode }) {
  return <RoleContext.Provider value={role}>{children}</RoleContext.Provider>;
}

export function useIsDeveloper(): boolean {
  return useContext(RoleContext) === 'developer';
}
