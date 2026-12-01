"""Scrapling HTTP 워커 — Node 수집기(src/scraper/crawler/scrapling-worker.ts)가 자식 프로세스로 띄운다.

왜 Python인가: 네이버 카탈로그는 TLS 지문으로 일반 HTTP 클라이언트(Node fetch 등)를 418로 막는다.
Scrapling Fetcher(curl_cffi Chrome 위장)는 통과하고, Node용 impit은 실측에서 통과하지 못했다(2026-11-30).

프로토콜 (UTF-8 JSON Lines):
  시작 시 stdout: {"ready": true, "scrapling": "<버전>"}
  stdin  요청:   {"id": <int>, "url": "<URL>", "timeout": <초, 선택>, "browser": <true면 headless Chromium, 선택>, "wait_for": <browser 모드에서 기다릴 CSS 선택자, 선택>}
  stdout 응답:   {"id": <int>, "status": <int>, "final_url": "<URL>", "html": "<본문>"}
                 또는 {"id": <int>, "error": "<예외 타입: 메시지>"}
stdin이 닫히면 종료한다.

요청마다 상태 없이 보낸다 — 쿠키·Referer를 이전 요청에서 이어 붙이면 네이버가 405 캡차를 띄운다(실측).
stealthy_headers는 Referer: https://www.google.com/ 을 넣는데, Referer가 없으면 로그인 페이지로 리디렉트된다(실측).

browser 모드: 화면을 자바스크립트로 그리거나(띵샵) 접속 대기열을 거쳐야 열리는(홈앤쇼핑 NetFunnel) 사이트용.
일반 headless Chromium 그대로 쓴다 — 자동화 흔적을 숨기는 스텔스 기능은 쓰지 않는다(봇 차단 우회 금지).
요청마다 새 컨텍스트(쿠키 없음)로 연다.
"""
import importlib.metadata
import io
import json
import logging
import sys

# 프로토콜 채널은 원래 stdout만 쓴다. 라이브러리 print/로그가 섞이지 않도록 나머지 출력은 stderr로 돌린다.
_proto = open(sys.stdout.fileno(), "w", encoding="utf-8", closefd=False, buffering=1)
sys.stdout = sys.stderr
# Windows 기본 인코딩(cp949)이 아니라 UTF-8로 요청을 읽는다
_stdin = io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8")

from scrapling.fetchers import Fetcher  # noqa: E402

# Scrapling은 INFO로 요청 URL을 찍는다 — 수집 로그가 URL로 도배되지 않게 경고 이상만
logging.getLogger("scrapling").setLevel(logging.WARNING)

DEFAULT_TIMEOUT_S = 30


def send(obj):
    _proto.write(json.dumps(obj, ensure_ascii=False) + "\n")
    _proto.flush()


_browser = None
_playwright = None


def browser_fetch(url, timeout_s, wait_for=None):
    global _browser, _playwright
    if _browser is None:
        from playwright.sync_api import sync_playwright  # 브라우저 모드를 쓸 때만 불러온다

        _playwright = sync_playwright().start()
        _browser = _playwright.chromium.launch(headless=True)
    ctx = _browser.new_context(locale="ko-KR")
    try:
        page = ctx.new_page()
        resp = page.goto(url, wait_until="domcontentloaded", timeout=timeout_s * 1000)
        if wait_for:
            # 가격 요소가 붙는 순간 끝낸다. 끝없이 통신하는 페이지가 많아 networkidle은 매번 상한까지 기다린다(실측 ~12초)
            page.wait_for_selector(wait_for, state="attached", timeout=timeout_s * 1000)
        else:
            try:
                page.wait_for_load_state("networkidle", timeout=10_000)
            except Exception:
                pass
        return {"status": resp.status if resp else 0, "final_url": page.url, "html": page.content()}
    finally:
        ctx.close()


def handle(req):
    rid = req.get("id")
    if req.get("browser"):
        try:
            send({"id": rid, **browser_fetch(req["url"], req.get("timeout") or DEFAULT_TIMEOUT_S, req.get("wait_for"))})
        except Exception as e:
            send({"id": rid, "error": f"{type(e).__name__}: {e}"})
        return
    try:
        r = Fetcher.get(
            req["url"],
            impersonate="chrome",
            stealthy_headers=True,
            timeout=req.get("timeout") or DEFAULT_TIMEOUT_S,
            retries=1,  # 재시도는 Node 쪽 예산이 판단한다 — 숨은 재시도로 요청 수가 늘지 않게
            headers={"Accept-Language": "ko-KR,ko;q=0.9"},
        )
        send({"id": rid, "status": r.status, "final_url": r.url, "html": r.html_content or ""})
    except Exception as e:  # 요청 단위 실패는 응답으로 돌려보내고 워커는 계속 산다
        send({"id": rid, "error": f"{type(e).__name__}: {e}"})


def main():
    send({"ready": True, "scrapling": importlib.metadata.version("scrapling")})
    for line in _stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except ValueError as e:
            send({"id": None, "error": f"bad request: {e}"})
            continue
        handle(req)
    if _browser is not None:
        _browser.close()
        _playwright.stop()


if __name__ == "__main__":
    main()
