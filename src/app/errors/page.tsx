import { Suspense } from 'react';
import ErrorsPage from './ErrorsClient';
import { ErrorsSkeleton } from '@/components/Skeleton';

// 필터를 URL(useSearchParams)에 두므로 Suspense 경계가 필요하다 — 정적 셸은 유지
export default function Page() {
  return (
    <Suspense fallback={<ErrorsSkeleton />}>
      <ErrorsPage />
    </Suspense>
  );
}
