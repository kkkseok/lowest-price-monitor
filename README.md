# 최저가 모니터링 시스템

쿠팡을 기준으로 네이버·기타 판매처의 가격을 자동 수집해, 채널별 가격과 쿠팡 대비 차액을 대시보드에서 모니터링하는 시스템.
채널은 `channels` 테이블(레지스트리)로 관리하며, 업로드 엑셀에 채널 열을 추가하면 늘어난다.

## 아키텍처

```
Vercel (대시보드)  ──→  GitHub Actions (수집)  ──→  Supabase (DB)
        ↑                       ↓                        ↑
        └───────────── 폴링/조회 ──────────────────────────┘
```

| 구성 요소 | 역할 |
|----------|------|
| **Next.js (Vercel)** | 대시보드 UI, API 라우트 |
| **Supabase** | 상품/가격/수집요청/사용량 데이터 저장 |
| **GitHub Actions** | 가격 수집 워크플로우 (cron + workflow_dispatch) |
| **Bright Data Web Unlocker** | 봇 차단 우회된 HTML 응답 (`collector='brightdata'` 채널 — 쿠팡) |

## 채널 레지스트리 (`channels`, 022)

| 컬럼 | 의미 |
|------|------|
| `code` | 불변 식별자 (`price_logs.channel` 등이 FK로 참조) |
| `name` | 화면 표시명 = 업로드 엑셀 헤더 |
| `sort_order` | 화면 순서. 쿠팡 1, 네이버 2, 업로드로 추가된 채널은 10부터 |
| `is_baseline` | 가격 비교 기준 채널 (1개만, 쿠팡) |
| `is_visible` / `is_collected` | 화면 노출 / 수집 대상. 다나와는 둘 다 false (이력·URL은 보존) |
| `collector` | `brightdata`(GitHub Actions) 또는 `crawler`(로컬 실행) |

상품 URL은 `products.channel_urls` (jsonb `{채널코드: URL}`) 하나에만 있다. 구 컬럼(`coupang_url` 등)과 동기화 트리거는 023에서 삭제했다.

## 채널별 수집 방식

| 채널 | 방식 | 구현 |
|------|------|------|
| **쿠팡** (기준) | Web Unlocker → Schema.org JSON-LD `offers.price` (+ DOM 폴백). 구매 버튼으로 품절 판정 | `src/scraper/channels/coupang.ts` |
| **네이버** | `collector='crawler'`: Scrapling 워커(Chrome TLS 위장)로 직접 요청, `collector='brightdata'`: Web Unlocker. 파싱은 같다 — 카탈로그 요약 블록 → 최저가 판매처 행 → SSR JSON 순 | `src/scraper/channels/naver.ts`, `src/scraper/crawler/` |
| **그 외 · 브라우저 수집** | 화면을 자바스크립트로 그리거나 접속 대기열을 거치는 사이트(홈앤쇼핑·띵샵)는 같은 워커의 browser 모드(일반 headless Chromium, 별도 프로세스)로 연다. 가격 요소(`waitFor`)가 붙으면 바로 받는다 — 요청당 약 2~4초. 봇 차단을 피하는 위장(스텔스)은 쓰지 않는다 — 신세계몰·지마켓은 자동화 접근을 명시적으로 막아 수집 대상에서 뺐다 | `src/scraper/sites/`, `scripts/crawler/fetch_worker.py` |
| **그 외 (업로드로 추가)** | URL 도메인별 사이트 규칙(전송 방식·전용 파서·요청 간격). 규칙이 없으면 직접 요청 → JSON-LD Product / 가격 메타 태그 공통 추출, 실패하면 "전용 파서 필요"로 기록 | `src/scraper/sites/` |
| 다나와 | 수집 중단 (`is_collected=false`) | `src/scraper/channels/danawa.ts` |

수집 방식별 실행 위치:

```bash
# GitHub Actions (워크플로가 자동 지정)
COLLECT_COLLECTOR=brightdata npm run collect:ci
# 로컬 PC — 국내 IP가 필요한 크롤러 채널
npm run collect:crawler
```

### 네이버 자체 크롤러 (로컬 PC)

네이버 카탈로그는 일반 HTTP 클라이언트를 TLS 지문으로 막고(418), 해외·데이터센터 IP는 지문을 위장해도 막는다(405). 그래서 국내 가정용 IP인 로컬 PC에서 Python [Scrapling](https://github.com/D4Vinci/Scrapling) 워커(`scripts/crawler/fetch_worker.py`)를 자식 프로세스로 띄워 HTML을 받고, 파싱·저장은 기존 TS 코드가 한다.

```bash
npm run crawler:setup                              # 최초 1회 — .venv-crawler 에 scrapling + headless Chromium 설치 (Python 3.10+)
npm run diagnose:naver-crawler -- --limit 10       # DB에 쓰지 않고 몇 건 시험
npm run collect:crawler                            # 실제 수집 (price_logs 기록)
```

요청 예산 (`src/scraper/crawler/request-budget.ts`) — 네이버는 간격·쿠키와 무관하게 IP당 약 10분에 ~50건을 넘기면 로그인 페이지로 리디렉트한다(2026-11 실측). 기본값은 **1.5초 간격 40건 → 10분 휴식**, 차단(로그인 리디렉트·405·418)을 만나면 10분 쉬고 재시도, 누적 3회면 그 실행에서 네이버를 멈춘다(멈춘 이후 상품은 `scrape_errors`에 남기지 않음 — 실패 백오프 오염 방지). 785개 기준 약 3.5시간.

| 환경변수 | 기본 | 의미 |
|---|---|---|
| `CRAWL_NAVER_BATCH` | 40 | 휴식 전 연속 요청 수 |
| `CRAWL_NAVER_REST_MS` | 600000 | 배치 후·차단 후 휴식 |
| `CRAWL_NAVER_GAP_MS` | 1500 | 요청 간격 |
| `CRAWL_NAVER_BLOCK_LIMIT` | 3 | 이 횟수만큼 차단되면 그 실행에서 중단 |
| `CRAWLER_PYTHON` | `.venv-crawler` | 다른 Python을 쓸 때 경로 |

요청마다 쿠키·이전 Referer를 이어 붙이지 않는다 — 이어 붙이면 405 캡차가 뜨고, Referer가 아예 없으면 로그인 리디렉트가 난다(Scrapling은 `Referer: https://www.google.com/`을 넣는다). 크롤러 채널은 국내 가정용 IP가 필요해 로컬 PC에서만 수집한다.

### 운영 체크리스트 — 수집이 돌아야 가격·판매 상태가 갱신된다

| 항목 | 확인 위치 | 조치 |
|---|---|---|
| GitHub Actions 워크플로 활성 | 상단 경고 배너 / Actions 탭 | 60일 무활동이면 GitHub가 끈다 → `Collect Prices`·`Daily Maintenance` Enable |
| Bright Data 토큰·잔액 | 상단 경고 배너 / `API 사용량` | 토큰 401이면 Bright Data에서 키 확인 후 GitHub Secrets `BRIGHTDATA_API_TOKEN` 갱신 |
| 크롤러 채널 로컬 수집 | `logs/collect-crawler.log` | 최초 1회 `.\scripts\register-local-collect-task.ps1` (매일 06:00, PC 켜져 있어야 함. 품절 확인 14개 사이트는 Actions가 받으므로 제외) |
| 네이버 자체 크롤러 전환 | `channels.collector` | `npm run crawler:setup` 후 `UPDATE channels SET collector='crawler' WHERE code='naver'` — 이후 GitHub Actions는 네이버를 수집하지 않는다 |
| URL 정리 | 대시보드 `URL 확인 필요` 카드 | 쿠팡과 ±50% 이상 어긋난 채널 URL을 같은 수량·구성 페이지로 교체 |

판매 상태(`price_logs.stock_status`: `in_stock`/`sold_out`)는 가격과 따로 기록한다 — 품절이어도 가격을 노출하는 사이트가 있어서다.

## 시작하기

### 1. 환경 변수 설정

`.env.local` 파일 생성:

```env
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key
BRIGHTDATA_API_TOKEN=your_brightdata_token
BRIGHTDATA_ZONE=your_unlocker_zone
```

수집 상태 배너가 GitHub Actions 워크플로 활성 여부(60일 무활동 자동 비활성 등)를 확인하려면 PAT가 필요합니다(선택 — 없으면 그 항목만 판단하지 않음).

```env
GITHUB_TOKEN=ghp_xxx     # Actions 읽기 권한 PAT
GITHUB_REPOSITORY=user/repo
```

로그인(필수 — 비어 있으면 모든 페이지·API가 500으로 막힌다). 세션은 30일짜리 서명 쿠키다.
- `ADMIN_*`: 담당 실무자 계정 — Bright Data 사용량 화면·API는 서버에서 막히고, 수집 상태 배너의 기술 원인과 수집기 원문이 보이지 않는다
- `DEV_*`(선택): 개발자 계정 — 모든 화면. 둘 다 넣거나 둘 다 비운다

```env
ADMIN_USERNAME=admin
ADMIN_PASSWORD=긴_비밀번호
DEV_USERNAME=dev                 # 선택
DEV_PASSWORD=긴_비밀번호           # 선택
AUTH_SECRET=32자_이상_무작위_문자열   # 바꾸면 기존 로그인이 모두 풀린다
```

### 2. DB 마이그레이션 적용

`supabase/migrations/` 폴더의 SQL을 순서대로 Supabase Dashboard → SQL Editor에서 실행:

| 파일 | 내용 |
|------|------|
| `001_init.sql` | products / price_logs / scrape_errors (FK는 ON DELETE CASCADE) |
| `002_collect_requests.sql` | 수집 실행 기록·진행률 (크론 샤드가 사용) |
| `003_brightdata_usage.sql` | Bright Data 사용량 추적 |
| `004_collect_requests_progress.sql` | progress_done / progress_total 컬럼 추가 (진행률 표시) |
| `005_sabangnet_code.sql` | products.sabangnet_code (사방넷 ERP 상품코드, 선택 필드) + 부분 인덱스. UNIQUE는 걸지 않고 앱 레이어에서 중복 확인 |

### 3. 설치 및 실행

```bash
npm install
npm run dev
```

### 4. 로컬 수동 수집

```bash
npm run collect
```

`.env.local`을 자동 로드해서 한 번 수집하고 종료합니다 (collect_requests 큐와 무관).

## 자동 수집

수집은 정기 실행으로만 돈다. 화면에서 수집을 시작하는 기능(즉시 수집)은 없다 — 외부에서 호출돼 과금·차단을 일으킬 경로를 두지 않기 위해 2026-11-30 제거했다.

| 트리거 | 동작 |
|--------|------|
| **GitHub Actions cron** | 매일 06:00 KST (21:00 UTC). 쿠팡(Bright Data) + 품절 확인 14개 사이트(서울 중계 경유 포함, Secrets `RELAY_KEY` 필요). 수동 실행(`workflow_dispatch`)은 `target`으로 쿠팡/사이트만 고를 수 있음 |
| **로컬 작업 스케줄러** | 크롤러 채널(네이버 등). `npm run collect:crawler` — 아래 "네이버 자체 크롤러" 참고 |

## 대시보드 기능

### 메인 페이지 (`/`)

- **필터 카드 = 요약 숫자**: 전체 / 품절 채널 있음 / 수집 실패 / 가격 변동 / URL 확인 필요(쿠팡과 ±50% 이상) / 쿠팡가 없음. 카드를 누르면 그 상품만
- **URL 확인 표시**: 쿠팡과 ±50% 이상 차이 나는 채널 셀에 "⚠ URL 확인" — 수량·묶음이 다른 페이지가 등록된 경우가 대부분이라, 가격 차이로 오독하지 않게 구분한다
- **비교 표 (데스크톱)**: 한 상품 = 한 줄. 상품("브랜드 - 상품명", 왼쪽 고정) · 쿠팡(기준) [가격·상태·전일 대비] · 채널마다 [가격·쿠팡 대비·상태] · 쿠팡 7일 추이. 채널이 많으면 가로 스크롤. 행을 펼치면 판매처·수집 시각
- **카드 (모바일)**: 쿠팡 기준가 + 채널마다 한 줄(가격·차액)
- **셀 규칙**: 가격은 항상 표시(오늘·어제 값이 없으면 마지막 수집가를 날짜와 함께 회색으로), 상태(판매중/품절/수집 실패 원인/지난 가격/수집 전)를 함께. 차액은 싸면 파랑(−), 비싸면 빨강(+), 어느 한쪽이 지난 가격이면 회색
- **정렬**: 쿠팡과 가격 차이 큰 순 / 쿠팡 가격·변동 / 이름
- **Excel 내보내기**: 현재 화면(필터·정렬 적용) 스냅샷 — 채널마다 가격·상태·쿠팡 대비 차액(원, 숫자)·판매처·링크 열

### 상품 관리 페이지 (`/products/manage`)

- **컴팩트 테이블**: 체크박스·이름·채널 점·상태·등록일·⋯ 액션. 행 클릭 시 채널 URL 펼침
- **검색·활성 필터·정렬** (이름·등록일·상태)
- **등록/수정 모달**: 페이지 점유 없이 중앙 모달
- **행 ⋯ 메뉴**: 수정 / 활성·비활성 / 영구 삭제 (cascade)
- **체크박스 다중 선택 + 일괄 작업 바**: 일괄 활성/비활성/삭제
- **Excel 일괄 등록**:
  - **양식 다운로드** — 헤더: `상품명 / 브랜드 / 사방넷코드 / (현재 채널 이름들)`
  - 상품명·브랜드·사방넷코드 외의 열은 모두 채널. 열 이름은 채널 이름 그대로 (`쿠팡`, `쿠팡 URL`, `coupang_url` 모두 인식)
  - 없는 채널 이름 열은 미리보기에서 "신규"로 표시되고, 승인하면 새 채널로 등록(`collector='crawler'`)
  - 업로드 → **미리보기** (신규/URL중복/이름유사/오류 4분류)
  - URL 중복은 자동 차단, 이름 유사는 체크박스로 등록 여부 선택

### 상품 상세 페이지 (`/products/[id]`)

- **헤더**: 상품명·뒤로가기·상품 관리 버튼·쿠팡 기준가·판매 상태 + 채널별 현재가·쿠팡 대비 차액·판매 상태·판매처·수집 시각 (`GET /api/products/[id]/current` — 대시보드와 같은 계산)
- **수집 로그**에 기록 당시 판매 상태 열
- **KPI 카드 5개**: 기간 내 최저/최고/평균/시작 대비 변동/수집 횟수
- **차트 카드**:
  - 카드 헤더에 기간 토글(7일/30일/90일/전체) + 모드 토글(통합/분리)
  - 채널 토글 칩 — 라인 ON/OFF
  - 통합 모드: 한 차트, Y축 dataMin~dataMax 도메인
  - 분리 모드: 채널마다 작은 차트
- **수집 로그**:
  - 채널 필터 칩 / "변동만 보기" 토글
  - 클릭 페이지네이션 (25건/페이지)
  - 압축 행 (시간/채널/가격/판매처)

### Export 페이지 (`/export`)

- 검색·필터·프리셋 + 일별 집계 모드 + Excel 다운로드 (열 너비 자동)

### 에러 로그 페이지 (`/errors`)

- 수집 실패 이력

## DB 스키마

| 테이블 | 용도 |
|--------|------|
| `channels` | 채널 레지스트리 (표시명·순서·비교 기준·노출·수집 방식) |
| `products` | 상품 정보 (이름, `channel_urls` jsonb, 활성 여부) |
| `price_logs` | 가격 수집 로그 (채널, 가격, 판매처, 판매 상태, 수집일시). FK ON DELETE CASCADE |
| `scrape_errors` | 수집 실패 로그. FK ON DELETE CASCADE |
| `collect_requests` | 수집 실행 기록 — 크론 샤드 진행률 (status / progress_done / progress_total / result_success / result_failed / error_message) |
| `brightdata_usage_logs` | Bright Data 호출 사용량 (채널 / 상태 / 응답 바이트 / 소요 시간) |

## 프로젝트 구조

```
src/
  app/                       # Next.js App Router
    api/
      collect/health/        # 수집 상태 진단 (워크플로 활성·Bright Data·최근 실행)
      prices/                # latest / sparkline / 일반 조회
      products/              # CRUD + [id]/(GET·PUT·DELETE) + bulk-action / bulk-create / check-duplicates
      export/                # 데이터 Export API
      errors/                # 에러 로그 API
    products/[id]/           # 상품 상세 페이지 (헤더·KPI·차트·로그)
    products/manage/         # 상품 관리 페이지 (모달·일괄 작업·Excel 가져오기)
    export/                  # Export 페이지
    errors/                  # 에러 로그 페이지
  components/                # 공용 UI (PriceTable, PriceCardList, PriceChart, Sparkline, Modal,
                             #          CsvImportModal, SummaryCards, SearchInput, FilterChips,
                             #          ViewToggle, PriceChangeIndicator)
  hooks/                     # useLatestPrices / usePriceHistory / useProducts / useProduct /
                             #   useSparklines
  scraper/
    brightdata.ts            # callWebUnlocker (공통 fetch wrapper) + 사용량 buffer
    channels/
      coupang.ts             # 쿠팡 (Web Unlocker + JSON-LD + DOM 폴백)
      naver.ts               # 네이버 (Web Unlocker 또는 Scrapling 크롤러 + DOM modifier)
      danawa.ts              # 다나와 (Web Unlocker + DOM modifier)
    index.ts                 # collectAll — 채널 병렬 호출 + bulk insert + onProgress 콜백
    utils.ts                 # delay
  lib/
    supabase.ts              # Supabase 클라이언트
    export.ts                # CSV/Excel 변환
    price-utils.ts           # 변동률·KPI 집계
  types/
    database.ts              # TypeScript 타입 정의
scripts/
  collect.ts                 # 수집 진입점 (로컬 + CI 공용). COLLECT_REQUEST_ID env가 있으면
                             #   collect_requests row를 단계별로 update
.github/workflows/
  collect-prices.yml         # 일 1회 cron + 수동 실행(workflow_dispatch)
supabase/migrations/
  001_init.sql
  002_collect_requests.sql
  003_brightdata_usage.sql
  004_collect_requests_progress.sql
  005_sabangnet_code.sql
```
