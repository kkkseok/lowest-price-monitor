import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { chunkArray } from '@/lib/query-chunk';

type BulkAction = 'activate' | 'deactivate' | 'delete';

interface BulkActionBody {
  ids: string[];
  action: BulkAction;
}

/**
 * 상품 일괄 작업.
 * - activate / deactivate: is_active 토글
 * - delete: hard delete (cascade)
 *
 * ids가 수천 개면 .in() 한 방은 PostgREST URL 길이 한도로 400이 나므로
 * 100개 청크로 순차 실행한다. 청크 중간 실패 시 앞 청크는 이미 반영된 상태 —
 * affected에 실제 처리 수를 담아 반환하고 에러를 알린다.
 */
export async function POST(request: NextRequest) {
  try {
    const body: BulkActionBody = await request.json();
    if (!Array.isArray(body.ids) || body.ids.length === 0) {
      return NextResponse.json({ error: '선택한 상품이 없어요.' }, { status: 400 });
    }
    if (!['activate', 'deactivate', 'delete'].includes(body.action)) {
      return NextResponse.json({ error: '알 수 없는 작업이에요.' }, { status: 400 });
    }

    const supabase = createServiceClient();
    const chunks = chunkArray(body.ids, 100);
    let affected = 0;

    for (const chunk of chunks) {
      let error: { message: string } | null;
      if (body.action === 'delete') {
        ({ error } = await supabase.from('products').delete().in('id', chunk));
      } else {
        ({ error } = await supabase
          .from('products')
          .update({ is_active: body.action === 'activate' })
          .in('id', chunk));
      }
      if (error) {
        return NextResponse.json(
          { error: `상품 ${affected}개를 처리한 뒤 멈췄어요: ${error.message}`, affected },
          { status: 500 }
        );
      }
      affected += chunk.length;
    }

    return NextResponse.json({ success: true, affected });
  } catch (err) {
    console.error('[api/products/bulk-action]', err);
    return NextResponse.json({ error: '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' }, { status: 500 });
  }
}
