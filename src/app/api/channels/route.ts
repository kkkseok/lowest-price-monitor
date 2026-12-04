import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { ensureChannels, getCompanyChannels } from '@/lib/channels';
import { requestCompany } from '@/lib/company';
import type { ChannelsResponse, CreateChannelsInput } from '@/types/database';

/** 채널 레지스트리 중 지금 회사 화면에 보일 것 (숨김 채널 포함 — 호출측이 is_visible로 거른다) */
export async function GET(request: NextRequest) {
  try {
    const channels = await getCompanyChannels(createServiceClient(), requestCompany(request));
    const body: ChannelsResponse = { channels };
    return NextResponse.json(body);
  } catch (err) {
    console.error('[api/channels GET]', err);
    const msg = err instanceof Error ? err.message : '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

// 업로드 양식 한 장의 판매처 열 수 기준 — 2026-12 샘플이 29개라 20개 한도에 막혔다
const MAX_NEW_CHANNELS = 50;

/** 업로드 헤더의 새 채널 등록 — 이미 있는 이름은 무시하고 전체 목록을 돌려준다 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as CreateChannelsInput;
    const names = Array.isArray(body.names)
      ? body.names.filter((n): n is string => typeof n === 'string' && n.trim() !== '')
      : [];
    if (names.length === 0) {
      return NextResponse.json({ error: '추가할 채널 이름이 없어요.' }, { status: 400 });
    }
    if (names.length > MAX_NEW_CHANNELS) {
      return NextResponse.json(
        { error: `채널은 한 번에 ${MAX_NEW_CHANNELS}개까지 추가할 수 있어요.` },
        { status: 400 }
      );
    }
    const channels = await ensureChannels(createServiceClient(), names);
    const res: ChannelsResponse = { channels };
    return NextResponse.json(res);
  } catch (err) {
    console.error('[api/channels POST]', err);
    const msg = err instanceof Error ? err.message : '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
