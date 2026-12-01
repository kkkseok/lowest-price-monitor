import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { ensureChannels, getChannels } from '@/lib/channels';
import type { ChannelsResponse, CreateChannelsInput } from '@/types/database';

/** 채널 레지스트리 (숨김 채널 포함 — 호출측이 is_visible로 거른다) */
export async function GET() {
  try {
    const channels = await getChannels(createServiceClient());
    const body: ChannelsResponse = { channels };
    return NextResponse.json(body);
  } catch (err) {
    console.error('[api/channels GET]', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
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
      return NextResponse.json({ error: 'names 배열이 필요합니다.' }, { status: 400 });
    }
    if (names.length > MAX_NEW_CHANNELS) {
      return NextResponse.json(
        { error: `한 번에 등록할 수 있는 채널은 ${MAX_NEW_CHANNELS}개까지입니다.` },
        { status: 400 }
      );
    }
    const channels = await ensureChannels(createServiceClient(), names);
    const res: ChannelsResponse = { channels };
    return NextResponse.json(res);
  } catch (err) {
    console.error('[api/channels POST]', err);
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
