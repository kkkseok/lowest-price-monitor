import { Suspense } from 'react';
import SoldoutClient from './SoldoutClient';

// 보기 조건을 URL(useSearchParams)에 두므로 Suspense 경계가 필요하다
export default function Page() {
  return (
    <Suspense fallback={null}>
      <SoldoutClient />
    </Suspense>
  );
}
