'use client'; // 에러 경계는 클라이언트 컴포넌트여야 한다

import Link from 'next/link';

/**
 * 서버 컴포넌트 조회 실패(DB 장애 등)를 "없는 상품"·"기록 없음"으로 감추지 않고 여기서 드러낸다.
 * 운영 빌드에서는 서버 오류 메시지가 가려지므로 digest로 서버 로그와 맞춰 본다.
 */
export default function Error({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  return (
    <div role="alert" className="mx-auto max-w-md py-16 text-center">
      <h1 className="text-lg font-semibold text-gray-900">화면을 불러오지 못했어요</h1>
      <p className="mt-2 text-sm text-gray-600">
        데이터를 불러오다 오류가 났어요. 잠시 후 다시 시도해 주세요. 계속되면 아래 오류 번호로
        서버 로그를 확인해 주세요.
      </p>
      {error.digest && (
        <p className="mt-2 font-mono text-xs text-gray-400" translate="no">
          오류 번호: {error.digest}
        </p>
      )}
      <div className="mt-6 flex justify-center gap-2">
        <button
          type="button"
          onClick={() => unstable_retry()}
          className="min-h-9 rounded-md bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700"
        >
          다시 시도
        </button>
        <Link
          href="/"
          className="min-h-9 inline-flex items-center rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
        >
          대시보드로
        </Link>
      </div>
    </div>
  );
}
