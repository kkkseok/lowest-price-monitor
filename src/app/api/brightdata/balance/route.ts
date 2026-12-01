import { NextResponse } from 'next/server';

/**
 * Bright Data 계정 잔액 조회.
 * GET https://api.brightdata.com/customer/balance
 * 실측 응답: { balance, credit, prepayment, pending_costs }  (단위: USD)
 *   - pending_costs: 이번 청구주기의 미청구 누적 비용(실제 소진에 가장 근접)
 *   - pending_balance 필드는 응답에 존재하지 않아 항상 null이었음 → pendingCosts로 대체
 *
 * DB에 저장하지 않고 매 요청마다 실시간 조회한다 — 잔액 추이 분석은 별도 요구가 없는 한 불필요.
 */
export async function GET() {
  const token = process.env.BRIGHTDATA_API_TOKEN;
  if (!token) {
    return NextResponse.json(
      { error: 'Bright Data 접속 키가 설정되지 않았어요.' },
      { status: 400 }
    );
  }

  try {
    const res = await fetch('https://api.brightdata.com/customer/balance', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
      cache: 'no-store',
    });

    const text = await res.text();
    if (!res.ok) {
      if (res.status === 401) {
        return NextResponse.json(
          {
            error:
              'Bright Data 접속 키가 맞지 않아요. 배포 환경에 넣은 접속 키를 확인해 주세요.',
            code: 'invalid_credentials',
            upstreamStatus: res.status,
            upstreamMessage: text.slice(0, 500),
          },
          { status: 401 }
        );
      }

      if (res.status === 403) {
        return NextResponse.json(
          {
            error:
              'Bright Data 접속 키에 잔액 조회 권한이 없어요. 접속 키 권한을 바꾸면 잔액을 볼 수 있어요.',
            code: 'permission_denied',
            permissionUrl: 'https://brightdata.com/cp/setting/users',
            upstreamStatus: res.status,
            upstreamMessage: text.slice(0, 500),
          },
          { status: 403 }
        );
      }

      return NextResponse.json(
        { error: `Bright Data balance API ${res.status}: ${text.slice(0, 500)}` },
        { status: 502 }
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return NextResponse.json(
        { error: 'Bright Data 응답을 읽지 못했어요.', preview: text.slice(0, 300) },
        { status: 502 }
      );
    }

    const obj = (parsed ?? {}) as Record<string, unknown>;
    const balance = typeof obj.balance === 'number' ? obj.balance : null;
    // 하위호환: 응답에 없어 항상 null이지만 기존 소비처 보호를 위해 유지
    const pendingBalance =
      typeof obj.pending_balance === 'number' ? obj.pending_balance : null;
    const pendingCosts =
      typeof obj.pending_costs === 'number' ? obj.pending_costs : null;

    return NextResponse.json({
      balance,
      pendingBalance,
      pendingCosts,
      currency: 'USD',
      fetchedAt: new Date().toISOString(),
      raw: parsed,
    });
  } catch (err) {
    console.error('[api/brightdata/balance]', err);
    const message =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
        ? 'Bright Data가 15초 안에 답하지 않았어요. 잠시 후 다시 시도해 주세요.'
        : err instanceof Error
          ? err.message
          : '잔액을 불러오지 못했어요.';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
