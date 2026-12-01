import { Skeleton } from '@/components/Skeleton';

export default function Loading() {
  // 스켈레톤은 장식(aria-hidden)이라 스크린리더에는 로딩 중이라는 문장을 따로 준다
  return (
    <div aria-busy="true">
      <span role="status" className="sr-only">
        가격 상세를 불러오는 중…
      </span>
      <div className="mb-4 sm:mb-6">
        <Skeleton className="h-4 w-24 mb-2" />
        <Skeleton className="h-7 w-2/3" />
        <div className="mt-4 bg-white border border-gray-200 rounded-lg p-4 space-y-2">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-9 w-40" />
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-5 w-full" />
          ))}
        </div>
      </div>
      <Skeleton className="h-14 w-full" />
    </div>
  );
}
