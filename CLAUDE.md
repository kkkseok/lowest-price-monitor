# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

<!--
이 파일은 점진적으로 개선됩니다.
클로드가 실수하거나 의도와 다른 결과를 낼 때마다,
해당 케이스를 방지하는 규칙을 한 줄씩 추가해 주세요.
예: "API 응답 타입을 변경할 때 프론트엔드 타입도 반드시 함께 수정할 것"
-->

# 최저가 모니터링 시스템

## 개요
- 쿠팡(기준)과 네이버·업로드로 추가된 채널의 가격을 자동 수집해, 쿠팡 대비 차액을 대시보드로 모니터링. 다나와는 수집·화면 제외(이력 보존)
- Next.js 16 (App Router) + React 19 + TypeScript + Tailwind 4
- Supabase (DB) / GitHub Actions (수집·유지보수 크론) / Bright Data Web Unlocker (차단 우회) / Vercel (`vercel.json` 리전 `icn1` — Supabase와 같은 서울. 2026-12-04 싱가포르에서 이전)
- 상세 아키텍처는 `README.md` 참조 — 여기에 중복 기술하지 말 것

## ⚠ Next.js 16 주의
이 버전은 학습 데이터와 API·컨벤션·파일 구조가 다를 수 있다. 라우트/서버 액션/타입 관련 코드를 쓰기 전에 `node_modules/next/dist/docs/` 내 관련 가이드를 먼저 읽고, deprecation 경고를 존중할 것.

## 빌드 & 실행
- 설치: `npm install`
- 개발 서버: `npm run dev` (http://localhost:3000)
- 빌드: `npm run build`
- 린트: `npm run lint`
- 타입체크: `npx tsc --noEmit`
- 로컬 수집 (1회): `npm run collect` — `.env.local` 자동 로드. 수집 대상 채널 전부
- 크롤러 채널만 로컬 수집: `npm run crawler:setup`(최초 1회, Python venv) → `npm run collect:crawler` (국내 IP 필요, `-- --sites=local`이면 Actions가 받는 사이트 제외). 네이버 시험만: `npm run diagnose:naver-crawler`
- 상품 하나만 수집: `COLLECT_PRODUCT_ID=<uuid> npm run collect`
- CI 수집: `npm run collect:ci` — 환경변수는 외부에서 주입
- 유지보수 (price_daily 35일 재계산 + 보존 정책 purge): `npm run maintenance`
- Bright Data 사용량·과금 점검: `npm run usage-report`, `npm run diagnose-billing`
- 테스트: `npm test` — node:test를 tsx로 실행 (새 의존성 없음). 파일은 `src/**/*.test.ts`, 순수 함수 위주(DB·네트워크 호출 없음)
- 테스트 파일 하나만: `npx tsx --test src/lib/auth.test.ts`

## 디렉터리 구조
- `src/app/` — Next.js App Router (페이지 + API 라우트)
  - 페이지: `/` 대시보드, `soldout` 품절(JKM 전용 메뉴), `products/[id]` 가격 상세, `products/manage` 상품 관리, `export` 이력 내보내기, `errors` 수집 실패, `brightdata` 사용량(개발자 전용)
  - API: `dashboard`(메인 화면 통합), `products`(CRUD·bulk·`[id]/current`·`soldout-import`=JKM 품절 목록 업로드), `channels`, `brands`, `prices`, `collect/health`, `export`, `errors`, `brightdata`
- `src/components/` — React 컴포넌트. 대시보드 `ComparisonTable`/`ComparisonCardList`, 상품 관리의 오른쪽 패널 `ProductSidePanel`(본문은 등록·수정 공용 `ProductForm`), 가격 상세 `ProductCurrentPanel`·`ChannelDetailList`(현재가 표)·`PriceHistorySection`(접힌 이력, 펼칠 때 조회)
- `src/hooks/` — 클라이언트 데이터 훅 (`useDashboard`, `useChannels`, `useUrlState` 등)
- `src/scraper/` — 수집 로직
  - `channels/{coupang,naver,danawa}.ts` — 전용 파서
  - `sites/` — 그 외 채널. **채널 코드가 아니라 URL 도메인**으로 사이트 규칙(`registry.ts`: 전송 방식 http/scrapling/browser·전용 파서·요청 예산)을 고른다. browser는 렌더 후 가격이 생기는 사이트용(Scrapling 워커의 브라우저 모드, `waitFor` 셀렉터로 대기). 규칙 없는 사이트는 JSON-LD/메타 태그 공통 추출. 점검: `npx tsx scripts/diagnose-sites.ts <업로드양식.xlsx>`
  - 사이트 규칙 `paused`: 가격을 받을 수 없는 사이트(제이슨딜 3종·이지웰·에이블리·스마트스토어, 2026-12-04) — 주소는 상품에 두되 요청하지 않고 '건너뜀'으로 남긴다. 스마트스토어는 같은 PC의 네이버 수집까지 막힐 수 있어 켜지 말 것
  - `sites/sale-status.ts` — 품절 확인 대상 14개 사이트의 판매 상태 판독(jkm `read.ts` 이식). **판매중 신호가 있을 때만 판매중, 모르는 값은 품절, 신호 없으면 확인 실패(null)** — 이 원칙은 바꾸지 말 것. 대상 사이트는 파서의 판매 상태보다 판독이 우선하고, HTTP 상태·본문 크기 검사 전에 판독해 가격 없는 품절(매진 안내 등)도 품절로 남긴다. 판독 실패 시 5초 뒤 한 번 재요청
  - `brightdata.ts` — Web Unlocker 호출 + 사용량 버퍼 + 채널별 circuit breaker
  - `crawler/` — 크롤러 채널 공용: Scrapling Python 워커 클라이언트(`scripts/crawler/fetch_worker.py`), 사이트별 요청 예산(배치·휴식·차단 시 중단)
  - `index.ts` — `collectAll`: 레지스트리 기반 채널 병렬 수집, 이상치 재수집, bulk insert
- `src/lib/` — 서버·공용 유틸 (아래 "아키텍처 핵심" 참조)
- `src/types/database.ts` — DB/API 공용 타입 (단일 소스)
- `scripts/` — `collect.ts`(수집 엔트리), `prepare-collect.ts`(샤드·예산 가드), `maintenance.ts`, 진단 스크립트들
- `supabase/migrations/` — 순서대로 실행되는 SQL 마이그레이션 (001~027)
- `.github/workflows/` — `collect-prices.yml`(06:00 KST cron + dispatch `target`=all/coupang/sites), `maintenance.yml`(05:00 KST)

## 아키텍처 핵심 (여러 파일을 읽어야 보이는 것)
- **수집 파이프라인**: `collect-prices.yml`의 `prepare` job(`scripts/prepare-collect.ts`)이 `collect_requests` row 확보 + 샤드 수 산정(최대 8) + 월 예산 가드 → `collect` job이 matrix 샤드마다 `scripts/collect.ts` → `collectAll()`. 샤드 진행률은 016의 원자적 RPC로 갱신. 수집 후 `price_daily` 요약을 갱신
- **collector 분리**: Actions `collect` job은 `COLLECT_COLLECTOR=brightdata`(쿠팡), `collect-sites` job은 `--collector=crawler --sites=remote` — 사이트 규칙 `remote`인 품절 확인 14곳(해외 IP를 막는 `remote: 'relay'`는 서울 중계 `/api/relay`, Vercel icn1, `RELAY_KEY` 공유 키). 그 밖의 `crawler` 채널(네이버 등)은 로컬 PC 스케줄 작업(`scripts/register-local-collect-task.ps1`, 06:00, `--sites=local`)으로. 중계는 relay 사이트 호스트만 받는다(리디렉트도 재검사) — 허용 목록을 넓히지 말 것. 이 작업은 형제 폴더 `../lowest-price-monitor-collector`(이 저장소의 git worktree, main을 detached checkout)에서 돌고 **자동 갱신되지 않는다** — 수집 관련 코드를 병합하면 그 폴더를 `origin/main`으로 갱신하고(의존성이 바뀌었으면 `npm ci`) `COLLECT_PRODUCT_ID=<id> npm run collect:crawler`로 시험할 것
- **현재가 계산 단일화**: 대시보드(`api/dashboard`)와 가격 상세(`api/products/[id]/current`)는 둘 다 `lib/current-prices`를 쓴다. 한쪽만 고치지 말 것
- **화면 간 이동(돌아가기)**: 목록 화면(대시보드·상품 관리·수집 실패)은 가격 상세 링크를 `lib/back-link`의 `detailHref(id, useHereHref())`로 만들어 자기 주소를 `?back=`으로 넘긴다. 상세는 `parseBack`으로 같은 출처·정해진 목록 경로(대시보드·상품 관리·수집 실패·품절)만 받아 그 화면으로 돌아간다(아니면 대시보드). 그래서 목록 화면의 검색·필터·정렬·페이지·열린 패널은 전부 URL(`useUrlState`)에 있어야 복원된다 — 새 목록 상태를 `useState`로만 두지 말 것. 상품 관리의 `?id=`는 단건 모드, 패널은 `?panel=`로만 열린다. 이전/다음 상품은 대시보드에서 왔고 `lib/dashboard-nav`의 저장 목록이 그 주소의 것일 때만
- **이력 내보내기**: 기본 '채널별 가격표'는 `price_daily`(일별 최저가 + 그날 마지막 판매 상태 `latest_stock_status`)를 `lib/export`의 `pivotByChannel`로 날짜·상품 × 채널로 펼친다. 품절은 숫자 칸의 표시 형식(`#,##0" 품절"`)으로 — 값은 숫자로 둔다. 무료판 SheetJS는 셀 스타일·틀 고정을 파일에 쓰지 않는다. '원본 기록'은 `price_logs`(보존 6개월)
- **대시보드는 서버 집계**: 5,000상품 규모라 검색·필터·정렬·카운트를 `api/dashboard`에서 하고 페이지 슬라이스만 내린다. 응답에 `channels`를 실어 화면이 따로 묻지 않음. `Server-Timing` 헤더로 단계별 소요 확인 가능
- **Supabase 쿼리 한도**: 큰 `.in()` 목록은 URL 길이 초과(400), 결과는 max-rows 1000에서 잘린다 → `lib/query-chunk`의 `selectByIdChunks`/`selectAllRange`를 쓸 것. `refresh_price_daily` RPC는 statement timeout 때문에 `lib/price-daily`의 청크 헬퍼로만 호출
- **로그인**: `src/proxy.ts`(Next 16의 middleware)가 `/login`·`/api/auth/login`을 뺀 모든 페이지·API를 막는다. 계정은 담당 실무자(`ADMIN_*`, 역할 operator)와 선택인 개발자(`DEV_*`, 역할 developer, 전부) 둘. 세션은 `lib/auth`의 HMAC 서명 쿠키(`AUTH_SECRET`)에 역할을 담는다. 운영자 차단 경로는 `lib/auth`의 `isDeveloperOnlyPath`(proxy가 막음), 화면의 개발자 전용 표시는 `useIsDeveloper()`. 새 라우트를 추가해도 matcher가 정적 파일만 빼므로 자동 보호된다 — matcher에서 경로를 빼지 말 것
- **회사(JKM/투윙스) 분기**: 헤더 토글이 `company` 쿠키(`lib/company`)를 저장하고 화면을 새로 읽는다. API는 `requestCompany(request)`로 상품을 거른다(대시보드·상품 목록/ids/등록·내보내기·수집 실패·품절·채널 GET). 화면에 보이는 채널은 `getCompanyChannels` — 그 회사 상품이 쓰는 채널 + 쿠팡, 아무도 안 쓰는 채널은 투윙스에만(회사마다 목록 엑셀 채널명이 달라 다른 회사 채널이 빈 열로 늘어서지 않게). 새 상품 API를 만들면 회사 필터를 빠뜨리지 말 것. 수집기(`collectAll`)는 회사와 무관하게 전부 수집
- **날짜는 KST**: 날짜 키·하루 경계는 `lib/date-utils`(`dateKeyKST`, `daysAgoKeyKST`, `startOfDayKstISO`)로. `new Date().toISOString().split('T')[0]`는 UTC 날짜라 KST 00~09시에 하루 어긋난다
- **채널 레지스트리 캐시**: `lib/channels.getChannels()`는 30초 메모리 캐시. 레지스트리를 바꾼 직후 같은 프로세스에서 읽으면 `{ fresh: true }`

## 도메인 용어
- **Channel**: 수집 채널 코드(`string`). `channels` 테이블(레지스트리, 022)이 단일 소스 — 표시명·순서·비교 기준(`is_baseline`=쿠팡)·노출·수집 방식(`collector`). 채널 목록을 코드에 하드코딩하지 말 것 (서버 `getChannels()`, 클라이언트 `useChannels()` / 대시보드 응답의 `channels`)
- **비교 기준(baseline)**: 대시보드의 모든 비교는 쿠팡 대비. 다른 채널은 채널마다 한 열로 가격과 쿠팡 대비 차액(원)만 단순 표시한다 (어느 한쪽이 지난 가격이면 차액을 회색으로). 가격 차이만으로 "URL이 틀렸다"는 경고를 띄우지 않는다 — 쿠팡 특가 하나에 거의 모든 채널이 걸려 2026-12-01 제거했다. 수집 단계의 이상치는 `is_suspicious`로 따로 다룬다
- **channel_urls**: `products.channel_urls` jsonb `{채널코드: URL}`. 구 컬럼 `coupang_url/naver_url/danawa_url`과 동기화 트리거는 023에서 삭제 — 다시 만들지 말 것
- **stock_status**: 파서가 판정한 판매 상태(`in_stock`/`sold_out`, 근거 없으면 null). 가격과 독립 — 품절이어도 가격을 기록할 수 있다. 반대로 가격 없는 품절 페이지(판매하지 않는 상품·매진 안내 등)는 `price=null` + `sold_out`으로 기록한다(026 제약: 가격이 비면 반드시 품절). 화면에서는 "지금 가격 없음"(현재가 0)으로 다루고 마지막 가격을 지난 가격으로 보여 준다
- **company**: 상품의 회사 `jkm`/`twowings`(026, 기본 투윙스). 품절 목록 업로드분이 JKM(`lib/soldout-list`: 자재코드 행 = 상품, 한 칸의 두 번째 주소부터 별도 상품, 재업로드는 URL로 맞추고 빠진 상품은 비활성화). `material_code`는 품절 목록의 자재코드(표시용, 키 아님)
- **store_name**: 네이버/다나와 카탈로그 내 **실제 판매처명** (G마켓, 11번가, KT알파 등). 쿠팡은 본인이 판매자이므로 항상 `null`로 둔다. 가격 상세 화면에는 표시하지 않는다(채널명이 두 줄이 돼 사용자 요청으로 뺌) — DB·원본 기록 엑셀에만
- **price_logs**: 모든 수집 이력 (히스토리). 차트·Export의 원천 데이터
- **collect_requests**: 수집 실행 기록 — 크론 샤드의 진행률(`progress_done/total`)·결과. 화면에서 수집을 시작하는 기능(즉시 수집)은 2026-11-30 제거 — 다시 만들지 말 것 (외부 호출로 과금·차단 유발)
- **scrape_errors**: 채널별 수집 실패 로그. `/errors` 화면이 상품×채널로 묶어 연속 실패 수를 보여 준다. 판매처 접속이 막혀 요청하지 않은 것은 `skipped=true`(024)로 남겨 대시보드엔 "건너뜀"으로 보이되 연속 실패 백오프·에러 화면에서는 뺀다. 원문은 기술 메시지라 화면 문구는 `lib/failure-cause`(사유 분류·사용자 문구)로만 보여 준다
- **brightdata_usage**: Web Unlocker 호출 카운트 — 로컬 카운트 + 공식 통계 동기화
- **ChannelPrice vs PriceLog**: `ChannelPrice`는 대시보드 표시용 계산 결과 (전일 대비 change 포함), `PriceLog`는 DB row. 혼동 금지
- **쿠팡 Scraper API**: Bright Data의 쿠팡 전용 데이터셋 API(`callCoupangScraperApi`, 비동기 — 한 건에 1~3분). 쿠팡은 이것을 먼저 쓰고 실패하면 Web Unlocker로 받는다. 가격은 `wow_member_price`(와우할인가)
- **Web Unlocker**: Bright Data의 차단 우회 HTTP 프록시. `collector='brightdata'` 채널(쿠팡)만 경유한다. `crawler` 채널은 자체 수집이며 국내 IP가 필요해 로컬에서 `COLLECT_COLLECTOR=crawler`로 실행

## 코딩 규칙

### 네이밍
- 파일: React 컴포넌트 `PascalCase.tsx`, 유틸/훅 `kebab-case.ts` / `useCamelCase.ts`
- DB 컬럼/타입 필드: `snake_case` (예: `store_name`, `product_id`). 프론트 계산용 필드만 `camelCase` 허용

### API 응답 타입
- API 라우트의 응답 shape은 반드시 `src/types/database.ts`에 선언된 타입과 일치시킬 것
- API 응답 필드를 추가/변경하면 **동시에** 프론트 컴포넌트·훅도 수정. API만 바꾸고 UI를 안 고치면 타입 에러 없이도 빈 값이 렌더된다

### 스크래퍼
- 모든 채널 파서는 `ScrapeResult | null` 또는 throw 로 귀결. 반환 타입 임의 변경 금지. `ScrapeResult.price`가 null이면 `stockStatus`는 반드시 `'sold_out'`(아니면 `collectAll`이 실패로 기록)
- DOM 파싱은 React CSS Modules 해시가 빌드마다 바뀌므로 **클래스 접두사**로만 매칭 (`product_seller_item__[^"]*` 식). 전체 해시를 하드코딩하지 말 것
- 네이버/다나와는 "최저가 판매처"를 뽑을 때 반드시 `store_name`과 같은 행에서 함께 파싱 — 가격과 스토어가 엇갈리면 안 됨
- 파서가 실패(`null`)면 상위에서 `scrape_errors`에 기록된다. 조용히 0원이나 이전 값을 반환해선 안 됨

### Next.js / React
- App Router만 사용. Pages Router 패턴(`getServerSideProps` 등) 사용 금지
- 클라이언트 컴포넌트는 파일 최상단에 `'use client';` 명시
- Supabase 서비스 롤 키는 **서버 코드에서만** (`src/lib/supabase.ts` 또는 API 라우트). 클라이언트 번들 유출 금지

### 금지 패턴
- 임시 디버그 파일(`debug-*.{js,mjs,html}`)을 루트에 남기지 말 것. 작업 끝나면 삭제
- `// TODO` 만 적고 넘어가지 말 것. 구현하거나 이슈로 이관
- 주석은 **왜**만 적고 **무엇**은 적지 말 것 (루트 지침)

## 검증 규칙 (Self-Verification)
코드 변경 후 사용자에게 "완료"를 보고하기 전에 **아래 중 해당되는 것을 직접 실행**한다. 에러가 나면 보고만 하지 말고 원인 분석 → 수정 → 재실행까지 끝낼 것.

1. **TypeScript 변경** → `npx tsc --noEmit` (빠르고 가장 먼저)
2. **Next.js 페이지/라우트 변경** → `npm run build` 로 프로덕션 빌드 성공 확인
3. **ESLint 범위 변경** → `npm run lint`
4. **스크래퍼 파서 변경** → 해당 채널 URL로 실제 HTML을 받아 파싱 결과를 수동 확인 (예: 네이버는 `product_is_lowest_price__` 마커 유일성과 가격·스토어 페어링 점검)
5. **DB 스키마 변경** → `supabase/migrations/` 에 새 파일로 추가 (기존 마이그레이션 수정 금지), 시퀀스 번호 규칙 유지
6. **UI 변경** → `npm run dev` 후 브라우저에서 골든 패스 + 엣지 케이스 확인. 브라우저 확인이 불가능한 환경이면 "UI를 직접 검증하지 못했다"고 명시 보고할 것
7. **API 응답 shape 변경** → API와 소비처(컴포넌트/훅/`export.ts` 등) 모두 업데이트 후 grep으로 옛 필드명 잔존 여부 확인

## 실행 주의
- 파괴적 git 명령(`reset --hard`, `push --force`, `branch -D` 등)은 사용자가 명시 요청하지 않는 한 금지
- `supabase/migrations/` 파일은 이미 적용된 것은 수정 금지 — 항상 새 번호로 추가
- `.env.local`은 절대 커밋하지 말 것

## 참조 문서
- 프로젝트 전체 설명·환경변수·배포 가이드: `README.md`
- 수집 워크플로우: `.github/workflows/collect-prices.yml`
- 루트 에이전트 지침 (Next.js 16 경고): `AGENTS.md`

## 변경 이력
- `2026-04-14`: 초기 작성. 솔로 프로젝트 기준이므로 팀 PR 공유 섹션은 생략
- `2026-11-30`: 채널 레지스트리·쿠팡 기준 비교·판매 상태 반영 (022). 다나와는 수집·화면 제외
- `2026-11-30`: /init 갱신 — 명령어·디렉터리 구조를 현재 코드에 맞춤, "아키텍처 핵심" 섹션 추가
- `2026-12-01`: `npm test`(node:test + tsx) 도입 — deriveStatus·query-chunk 페이지 헬퍼 테스트
- `2026-12-01`: 관리자 아이디·비밀번호 로그인(`proxy.ts` + `lib/auth`) 추가
- `2026-12-01`: 화면 개편 반영 — 상품 관리 오른쪽 패널, 가격 상세(돌아가기 `back`·현재가 표 중심), 수집 실패 표, 실무자/개발자 계정, 이력 채널별 가격표. collector 작업 트리 갱신 규칙 추가
- `2026-12-03`: 쿠팡 수집을 Bright Data 쿠팡 Scraper API 우선 + Web Unlocker 예비로 전환 (Web Unlocker 쿠팡 성공률 28%, Bright Data 보류)
