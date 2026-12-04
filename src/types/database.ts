/**
 * 수집 채널 코드 — channels.code. 채널은 업로드 양식 헤더로 늘어나므로 고정 유니온이 아니다.
 * 표시명·순서·비교 기준 여부는 ChannelInfo(채널 레지스트리)에서 읽는다.
 */
export type Channel = string;

/** brightdata: Web Unlocker 경유(GitHub Actions) / crawler: 자체 크롤러(로컬 실행) */
export type CollectorKind = 'brightdata' | 'crawler';

/** channels 테이블 */
export interface ChannelInfo {
  code: Channel;
  /** 화면 표시명 = 업로드 엑셀 헤더 */
  name: string;
  sort_order: number;
  /** 가격 비교 기준 채널 (최대 1개) */
  is_baseline: boolean;
  is_visible: boolean;
  is_collected: boolean;
  collector: CollectorKind;
  color: string | null;
}

/** 상품별 채널 URL — { 채널코드: URL }. 키가 없으면 미등록 */
export type ChannelUrls = Record<Channel, string>;

/** 파서가 판정한 판매 상태. null = 판정 근거 없음 */
export type StockStatus = 'in_stock' | 'sold_out';

/**
 * 대시보드 채널 셀의 상태.
 *  on_sale  : 판매중 (오늘·어제 수집 성공)
 *  sold_out : 품절 (가격이 있으면 함께 표시)
 *  failed   : 가장 최근 수집이 실패 — failure_message에 원인
 *  stale    : 오늘·어제 수집 시도가 없음 — 마지막 수집가를 날짜와 함께 표시
 *  pending  : URL은 있으나 수집 이력이 없음
 *  unknown  : 가격은 수집됐으나 판매 상태를 판정할 근거가 없음
 *  no_url   : URL 미등록
 */
export type ChannelStatus =
  | 'on_sale'
  | 'sold_out'
  | 'failed'
  | 'stale'
  | 'pending'
  | 'unknown'
  | 'no_url';

/** brands 테이블 */
export interface Brand {
  id: string;
  name: string;
  created_at: string;
}

/** products 테이블 — brand_name은 brand join 결과(API 응답에만 채워짐) */
export interface Product {
  id: string;
  name: string;
  sabangnet_code: string | null;
  brand_id: string | null;
  brand_name?: string | null;
  channel_urls: ChannelUrls;
  created_at: string;
  is_active: boolean;
  company: Company;
  /** 품절 목록 엑셀의 자재코드 (화면 표시용, 목록 안에서 중복될 수 있어 키가 아니다) */
  material_code: string | null;
}

/** 상품의 회사 (026) — 헤더 토글로 나눠 본다 */
export type Company = 'jkm' | 'twowings';

/** price_logs 테이블 */
export interface PriceLog {
  id: string;
  product_id: string;
  channel: Channel;
  /** 가격 없는 품절 페이지(판매하지 않는 상품 등)는 null — 026 제약상 stock_status='sold_out'일 때만 */
  price: number | null;
  store_name: string | null;
  collected_at: string;
  is_manual: boolean;
  is_suspicious: boolean;
  stock_status?: StockStatus | null;
}

/**
 * price_daily 테이블 — 상품×채널×일(KST) 요약.
 * 원본(price_logs)은 보존 기간 후 삭제되지만 이 요약은 무기한 보존 — 장기 차트·export의 원천.
 * min_*: 그날 정상 로그의 최저가(+판매처 페어링), 정상 로그가 없으면 null.
 * latest_*: 그날 최신 로그 (정상 우선) — 대시보드 "현재가" 의미.
 */
export interface PriceDaily {
  product_id: string;
  channel: Channel;
  /** 'YYYY-MM-DD' (KST) */
  date: string;
  min_price: number | null;
  min_store_name: string | null;
  /** 그날 최신 로그가 가격 없는 품절이면 null */
  latest_price: number | null;
  latest_store_name: string | null;
  latest_is_suspicious: boolean;
  latest_stock_status: StockStatus | null;
  latest_collected_at: string | null;
  sample_count: number;
  updated_at: string;
}

/**
 * GET /api/prices 응답 행 — PriceLog superset.
 * 원본 보존 기간(6개월) 이전 구간은 price_daily에서 합성된 행(source='daily')로 채워진다:
 * 하루 1행(그날 정상 최저가), id는 'daily-' 접두사의 합성 키.
 */
export type PricePoint = PriceLog & { source?: 'raw' | 'daily' };

/** 채널별 가격 정보 (메인 페이지 표시용) */
export interface ChannelPrice {
  channel: Channel;
  price: number;
  store_name: string | null;
  change: number | null;
  /** 가격 이상치로 마킹된 로그를 사용한 경우. UI에서 시각적으로 구분. */
  is_suspicious?: boolean;
  /**
   * 오늘/어제 값이 없을 때(price=0)만 채워지는 마지막 수집값. 집계·필터·최저가 판정에는
   * 쓰지 않고 표시 전용이다 — price를 덮어쓰면 오래된 값이 "현재 최저가"로 둔갑한다.
   */
  last_known?: LastKnownPrice;
  status: ChannelStatus;
  stock_status?: StockStatus | null;
  /** status='failed' | 'sold_out'(실패로 판정된 품절)일 때 가장 최근 실패 사유 */
  failure_message?: string;
  /** 현재가(price)를 수집한 시각 */
  collected_at?: string | null;
}

/** 표시 전용 과거 가격 — price_daily의 그날 latest_* */
export interface LastKnownPrice {
  price: number;
  store_name: string | null;
  /** KST 'YYYY-MM-DD' */
  date: string;
}

/** 메인 페이지 표시용 — 상품별 채널 가격 + 전일 대비 변동 */
export interface PriceWithChange {
  product_id: string;
  product_name: string;
  sabangnet_code: string | null;
  /** JKM 품절 목록의 자재코드 — 현재가 엑셀의 JKM 상품 열 */
  material_code?: string | null;
  brand_id: string | null;
  brand_name: string | null;
  urls: ChannelUrls;
  /** 화면 노출 채널 전부, 채널 sort_order 순 (URL 미등록 채널은 status='no_url') */
  prices: ChannelPrice[];
}

/** 상품 상태 필터 */
export type ProductStatusFilter = 'all' | 'active' | 'inactive';
/**
 * 운영 프리셋 필터 — 정리 작업이 필요한 상품 찾기.
 * missing:<채널코드> = 그 채널 URL만 비어 있는 상품 (채널이 늘어나도 타입을 고치지 않게 문자열 패턴)
 */
export type ProductOpsFilter = 'none' | 'noUrl' | 'partialUrl' | 'noBrand' | `missing:${string}`;

const BASE_OPS_FILTERS = ['none', 'noUrl', 'partialUrl', 'noBrand'] as const;

export function isProductOpsFilter(v: string | null | undefined): v is ProductOpsFilter {
  if (!v) return false;
  if ((BASE_OPS_FILTERS as readonly string[]).includes(v)) return true;
  return /^missing:[a-z0-9][a-z0-9_]{0,31}$/.test(v);
}

/** 채널코드 → URL 미등록 상품 수 (products_facets RPC의 missing_by_channel) */
export type ProductMissingByChannel = Record<Channel, number>;
export type ProductSortKey = 'created' | 'name' | 'status';
export type SortDirection = 'asc' | 'desc';

/** products_facets() RPC 결과 — 관리 화면의 절대값 카운트 (필터와 무관한 전체 기준) */
export interface ProductFacets {
  status: { all: number; active: number; inactive: number };
  ops: { noUrl: number; partialUrl: number; noBrand: number };
  /** brand_id → 상품 수 */
  brands: Record<string, number>;
  uncategorized: number;
  missing_by_channel?: ProductMissingByChannel;
}

/** GET /api/products 응답 (서버 페이지네이션) */
export interface ProductListResponse {
  items: Product[];
  total: number;
  page: number;
  page_size: number;
  /** include_facets=true 요청 시에만 동봉 */
  facets?: ProductFacets;
}

/** GET /api/products/ids 응답 — 필터 결과 전체 선택용 (row 없이 id만) */
export interface ProductIdsResponse {
  ids: string[];
  total: number;
}

/**
 * 채널 URL 입력 — { 채널코드: URL | null }. 수정(PUT)에서는 부분 패치:
 * 키가 없으면 그 채널은 그대로, null/빈 문자열이면 삭제.
 */
export type ChannelUrlsInput = Record<Channel, string | null>;

/** 상품 등록 입력 — brand_name 우선(없으면 brand_id 그대로). 신규 브랜드는 서버에서 upsert */
export interface CreateProductInput {
  name: string;
  sabangnet_code?: string | null;
  /** JKM 품절 목록의 자재코드 */
  material_code?: string | null;
  brand_name?: string | null;
  brand_id?: string | null;
  channel_urls?: ChannelUrlsInput;
}

/** 상품 수정 입력 */
export interface UpdateProductInput {
  name?: string;
  sabangnet_code?: string | null;
  material_code?: string | null;
  brand_name?: string | null;
  brand_id?: string | null;
  channel_urls?: ChannelUrlsInput;
  is_active?: boolean;
}

/** GET /api/soldout 한 줄 — 품절 확인 대상 주소 하나(상품×채널) */
export interface SoldoutRow {
  product_id: string;
  product_name: string;
  material_code: string | null;
  channel: Channel;
  channel_name: string;
  url: string;
  state: import('@/lib/soldout-view').SoldoutState;
  /** 품절 확인일(KST 날짜) — 품절일 때만, 기록이 없으면 null */
  since: string | null;
  /** 조회 기간 첫날까지 품절이라 실제 시작일은 더 이를 수 있다 */
  since_open: boolean;
  /** 현재가, 없으면 마지막 가격 */
  price: number | null;
  /** 확인 실패 사유(화면 문구) */
  reason: string | null;
  checked_at: string | null;
}

export interface SoldoutResponse {
  counts: Record<import('@/lib/soldout-view').SoldoutState, number>;
  /** 품절·확인 실패만 — 판매중·확인 전은 건수만 */
  rows: SoldoutRow[];
  /** 품절 확인일을 찾아본 기간(일) */
  since_window_days: number;
}

/** POST /api/products/soldout-import 입력 — 품절 목록 엑셀을 화면에서 읽은 행 (lib/soldout-list) */
export interface SoldoutImportInput {
  rows: import('@/lib/soldout-list').SoldoutListRow[];
  /** true면 바꿀 내용만 세어 돌려준다 */
  dryRun: boolean;
}

/** POST /api/products/soldout-import 응답 */
export interface SoldoutImportResult {
  dryRun: boolean;
  /** 목록의 주소 수 / 그중 판매 상태를 판독하는 사이트의 주소 수 */
  urlCount: number;
  readableUrlCount: number;
  /** 수집하지 않는 사이트(사이트 규칙 paused)의 주소 수 — 등록은 하되 요청하지 않는다 */
  pausedUrlCount: number;
  productCount: number;
  created: number;
  updated: number;
  unchanged: number;
  deactivated: number;
  /** 레지스트리에 없어 새로 만들(만든) 채널 이름 */
  newChannels: string[];
}

/** POST /api/channels 입력 — 업로드 헤더에서 발견한 새 채널 이름들 */
export interface CreateChannelsInput {
  names: string[];
}

/** GET·POST /api/channels 응답 */
export interface ChannelsResponse {
  channels: ChannelInfo[];
}

/** 단일 채널 수집 결과 */
export interface CollectResult {
  product_id: string;
  channel: Channel;
  success: boolean;
  price?: number;
  store_name?: string | null;
  error?: string;
}

/** scrape_errors 테이블 — 수집 실패 로그 */
export interface ScrapeError {
  id: string;
  product_id: string;
  channel: Channel;
  error_message: string;
  created_at: string;
}

/**
 * 메인 목록 필터 (판매중 채널의 현재가끼리만 비교 — 품절·지난 가격은 제외).
 *  cheaper    : 쿠팡보다 싸게 파는 채널이 있음
 *  outOfRange : 쿠팡보다 허용 범위(tol %)를 넘게 비싼 채널이 있음
 *  soldOut    : 품절인 채널이 하나라도 있음 (쿠팡 포함)
 *  failed     : 최근 수집이 안 된 채널이 있음 (접속 막힘·가격 못 읽음·건너뜀 등)
 *  noBaseline : 쿠팡 가격이 없음 (URL 미등록 또는 수집 이력 없음) — 비교 불가
 */
export type DashboardFilterKey = 'all' | 'cheaper' | 'outOfRange' | 'soldOut' | 'failed' | 'noBaseline';
export const DASHBOARD_FILTER_KEYS: DashboardFilterKey[] = ['all', 'cheaper', 'outOfRange', 'soldOut', 'failed', 'noBaseline'];
/** 허용 범위 기본값(%) — 대시보드 화면·API가 같은 값을 쓴다 */
export const DEFAULT_TOL_PCT = 10;

/** 필터별 상품 수 — 요약 카드 = 필터 버튼 */
export type DashboardFilterCounts = Record<DashboardFilterKey, number>;

/**
 * 메인 목록 정렬 — 서버가 필터 결과 "전체"를 정렬한 뒤 페이지를 자른다.
 * (클라이언트 정렬은 50개 페이지 안에서만 섞여 "가장 많이 내린 상품"을 놓친다)
 * spread: 쿠팡과 가격 차이가 가장 큰 채널의 |차이%| 큰 순 (채널별로 가격이 제각각인 상품 먼저)
 * drop·rise·price_*: 쿠팡 가격 기준
 */
export type DashboardSortKey =
  | 'default'
  | 'spread'
  | 'drop'
  | 'rise'
  | 'price_asc'
  | 'price_desc'
  | 'name';

/**
 * GET /api/dashboard 응답 (v3 — 비교 기준 채널 중심).
 * items는 요청한 페이지 슬라이스, counts·brand_counts는 검색·브랜드 필터가 적용된 "전체" 기준.
 */
export interface DashboardResponse {
  /** 화면 노출 채널 (sort_order 순) — 컬럼·셀 순서의 단일 소스 */
  channels: ChannelInfo[];
  /** 비교 기준 채널 코드. 레지스트리에 기준이 없으면 null */
  baseline: Channel | null;
  items: PriceWithChange[];
  total: number;
  page: number;
  page_size: number;
  counts: DashboardFilterCounts;
  brand_counts: { byId: Record<string, number>; uncategorized: number };
  lastCollectedAt: string | null;
}

/** GET /api/products/[id]/current — 상품 상세 상단의 채널별 현재가·상태 (대시보드와 같은 계산) */
export interface ProductCurrentResponse {
  channels: ChannelInfo[];
  baseline: Channel | null;
  item: PriceWithChange;
}

/** 수집 상태 등급 — ok: 정상 / delayed: 지연 / stopped: 중단 / unknown: 수집 이력 없음 */
export type CollectionHealthStatus = 'ok' | 'delayed' | 'stopped' | 'unknown';

/** 수집이 멈춘 것으로 의심되는 원인 1건 */
export interface CollectionHealthCause {
  code:
    | 'workflow_disabled'
    | 'last_request_failed'
    | 'brightdata_invalid_token'
    | 'brightdata_no_balance'
    | 'brightdata_unreachable';
  message: string;
  /** 사용자가 원인을 확인·조치할 수 있는 위치 (내부 경로 또는 외부 URL) */
  href?: string;
}

/** GET /api/collect/health 응답 */
export interface CollectionHealth {
  status: CollectionHealthStatus;
  /** price_logs 최신 collected_at */
  last_collected_at: string | null;
  /** 성공·실패를 합친 마지막 수집 시도 (price_logs·scrape_errors 중 최신) */
  last_attempt_at: string | null;
  /** last_collected_at 기준 경과 시간(시간 단위, 소수 버림). 이력 없으면 null */
  hours_since_collected: number | null;
  causes: CollectionHealthCause[];
  checked_at: string;
}

/**
 * POST /api/export 페이지 1회 최대 행 수. Vercel 비스트리밍 응답 한도(4.5MB) 아래로 —
 * 상품명이 긴 행(≈450B) 기준으로도 여유를 둔 값
 */
export const EXPORT_PAGE_MAX = 5_000;
/** POST /api/export 데이터 요청 1회의 product_ids 상한 (count_only는 제한 없음) */
export const EXPORT_IDS_PER_REQUEST = 100;

/**
 * POST /api/export 요청 body — 대량 product_ids도 URL 한도 없이 전달.
 * 데이터 요청은 offset/limit 페이지, 응답 ExportRow[]가 limit보다 짧으면 마지막 페이지.
 * count_only면 { rawCount, mode }.
 */
export interface ExportRequest {
  start_date: string;
  end_date: string;
  /** 데이터 요청은 EXPORT_IDS_PER_REQUEST개까지. 없으면 전체 상품 */
  product_ids?: string[];
  /** raw: price_logs 원본 (보존 기간 내만) / daily: price_daily 요약 (기간 무제한) */
  mode: 'raw' | 'daily';
  include_suspicious?: boolean;
  count_only?: boolean;
  /** 기본 0 */
  offset?: number;
  /** 1~EXPORT_PAGE_MAX, 기본 EXPORT_PAGE_MAX */
  limit?: number;
}

/** Export 응답 1행 (xlsx 시트 행) */
export interface ExportRow {
  date: string;
  /** 채널별 가격표에서 같은 날·같은 상품을 한 줄로 묶는 키 (상품명은 겹칠 수 있다) */
  productId: string;
  productName: string;
  sabangnetCode: string | null;
  /** JKM 품절 목록의 자재코드 */
  materialCode: string | null;
  brandName: string | null;
  channel: string;
  /** 가격 없는 품절이면 null */
  price: number | null;
  storeName: string | null;
  /**
   * 판매 상태 — 원본 기록은 그 수집 때 판정, 채널별 가격표(일별)는 그날 마지막 확인 때 판정.
   * 근거가 없던 옛 기록은 null
   */
  stockStatus: 'in_stock' | 'sold_out' | null;
}
