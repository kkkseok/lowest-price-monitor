import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase';
import { findOrCreateBrand } from '@/lib/brands';
import type { Brand } from '@/types/database';

export async function GET() {
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from('brands')
      .select('*')
      .order('name', { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(data as Brand[]);
  } catch (err) {
    console.error('[api/brands GET]', err);
    return NextResponse.json({ error: '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' }, { status: 500 });
  }
}

/**
 * 브랜드 생성 — name 기준 upsert.
 * 정규화 키가 같은 기존 브랜드가 있으면 그것을 그대로 반환 (표기 변경 없음).
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { name?: string };
    const name = body.name?.trim();
    if (!name) {
      return NextResponse.json({ error: '브랜드 이름을 입력해 주세요.' }, { status: 400 });
    }

    const supabase = createServiceClient();
    const { brand, created } = await findOrCreateBrand(supabase, name);
    return NextResponse.json(brand, { status: created ? 201 : 200 });
  } catch (err) {
    console.error('[api/brands POST]', err);
    const msg = err instanceof Error ? err.message : '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
