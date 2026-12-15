#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
server.py — 온결랩 GEO 셀프 진단 도구의 선택적 백엔드 (표준 라이브러리만 사용)

왜 필요한가
  브라우저는 보안 정책(CORS) 때문에 남의 사이트 HTML을 읽지 못한다. 이 파일이 있으면
  주소만 넣어도 진단이 되고, 없으면(index.html 만 열어도) HTML 붙여넣기로 같은 진단이 된다.
  **점수 계산은 항상 브라우저 쪽 geo-analyzer.js 가 한다.** 이 서버는 원문을 가져다 줄 뿐이라
  두 방식의 결과가 완전히 같다.

실행
  python3 server.py                 # http://127.0.0.1:8080
  PORT=9000 python3 server.py
  python3 server.py --host 0.0.0.0  # 외부 공개(리버스 프록시 뒤 권장)

API
  GET /healthz             → {"ok": true, "version", "uptimeSec", "mode"}  ← 호스팅 헬스체크용(렌더)
  GET /api/health          → {"ok": true, "version": "..."}                (같은 응답, 구 경로)
  GET /api/audit?url=...   → {"ok":true,"finalUrl","html","robots","llms","sitemap","fetchedAt"}
                             (robots/llms/sitemap: 본문 | "" = 없음(404) | null = 확인 못 함)

안전장치 (공개 서버로 돌릴 때를 전제로 함)
  · http/https 만, 사설·루프백·링크로컬·메타데이터 IP 차단 (SSRF 방지)
  · 리다이렉트는 직접 따라가며 매 홉 재검증 (최대 3홉)
  · 응답 2MB 상한, 12초 타임아웃, gzip 해제
  · IP당 10분에 40회 제한 (메모리)

개인정보 (privacy.html 과 같은 내용을 코드가 지키는가)
  · 조회한 페이지 원문·입력한 주소·진단 결과를 디스크에 저장하지 않는다 (DB·캐시 없음).
  · 접속 로그에 조회 대상 주소(query)와 접속 IP 를 남기지 않는다 — log_request/log_message 를 덮어쓴다.
  · IP 는 폭주 방지용으로 메모리에만 10분 두고, 재시작하면 사라진다.
  · 쿠키를 굽지 않는다(Set-Cookie 없음).
"""
import argparse
import gzip
import ipaddress
import json
import os
import posixpath
import re
import socket
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = "1.0.0"
START_TS = time.time()   # /healthz 의 uptimeSec — 프로세스가 뜬 시각
HERE = os.path.dirname(os.path.abspath(__file__))
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36 OngyeolLabAudit/1.0"
)
MAX_BYTES = 2 * 1024 * 1024
TIMEOUT = 12
MAX_HOPS = 3
KST = timezone(timedelta(hours=9))

RATE_LIMIT = 40
RATE_WINDOW = 600
_hits = {}
_hits_lock = threading.Lock()

# 공개해도 되는 확장자만 서빙한다(서버 소스·설정 파일은 내보내지 않는다).
PUBLIC_EXT = {".html", ".htm", ".js", ".css", ".json", ".svg", ".png", ".jpg", ".jpeg",
              ".ico", ".txt", ".xml", ".webmanifest", ".woff2"}

# 서버 모드의 공개 범위는 위 확장자 허용 목록으로 정해진다. 그래서 내부 문서(.md)·소스(.py)·
# render.yaml·Procfile 처럼 목록에 없는 파일은 서버를 거쳐도 403 이다.
# 다만 requirements.txt 는 확장자가 .txt 라 목록에 걸리지 않으므로 이름으로 한 번 더 막는다.
PRIVATE_NAMES = {"requirements.txt", "render.yaml", "procfile", "dockerfile", ".env"}

# 배포 주소가 정해지기 전에 만든 파일에는 canonical·OG·sitemap 자리에 __SITE_URL__ 이 남아 있다.
# 호스팅이 주는 주소(env 또는 요청 Host)로 서빙할 때 채워 넣어, 빌드를 다시 돌리지 않아도
# 절대 URL 이 맞게 내보낸다. 저장소를 그대로 Blueprint 로 올렸을 때도 깨지지 않는다.
SITE_PLACEHOLDER = b"__SITE_URL__"
SUBST_EXT = {".html", ".htm", ".xml", ".txt", ".js", ".webmanifest", ".json"}

MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
}


# ─────────────────────────────────────────────────────────── SSRF 방어
def _ip_is_public(ip_text):
    try:
        ip = ipaddress.ip_address(ip_text)
    except ValueError:
        return False
    return not (
        ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
        or ip.is_reserved or ip.is_unspecified
    )


def check_url(url):
    """검증을 통과하면 정규화된 URL, 아니면 ValueError."""
    url = (url or "").strip()
    if not url:
        raise ValueError("empty url")
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https"):
        raise ValueError("scheme not allowed")
    if not parts.hostname:
        raise ValueError("no host")
    if parts.port not in (None, 80, 443, 8080, 3000, 8000):
        raise ValueError("port not allowed")
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80),
                                   proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        raise ValueError("dns failed")
    for info in infos:
        if not _ip_is_public(info[4][0]):
            raise ValueError("private address")
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, parts.path or "/", parts.query, ""))


def fetch(url, timeout=TIMEOUT):
    """리다이렉트를 직접 따라가며 방어를 유지한다. (status, text|None, final_url, error)"""
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    opener = urllib.request.build_opener(NoRedirect, urllib.request.HTTPSHandler(context=ctx))
    cur = url
    for _ in range(MAX_HOPS + 1):
        try:
            cur = check_url(cur)
        except ValueError as e:
            return None, None, cur, str(e)
        req = urllib.request.Request(cur, headers={
            "User-Agent": UA,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
            "Accept-Encoding": "gzip",
            "Connection": "close",
        })
        try:
            r = opener.open(req, timeout=timeout)
            status = r.getcode()
            headers = r.headers
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308):
                loc = e.headers.get("Location", "")
                if not loc:
                    return e.code, "", cur, "redirect without location"
                cur = urllib.parse.urljoin(cur, loc)
                continue
            return e.code, "", cur, "http %s" % e.code
        except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError) as e:
            return None, None, cur, "fetch failed: %s" % e
        except Exception as e:  # noqa: BLE001 — 서버가 죽지 않는 것이 우선
            return None, None, cur, "fetch error: %s" % e

        try:
            data = r.read(MAX_BYTES + 1)
        except Exception as e:  # noqa: BLE001
            return status, None, cur, "read error: %s" % e
        if len(data) > MAX_BYTES:
            data = data[:MAX_BYTES]
        enc = (headers.get("Content-Encoding") or "").lower()
        if "gzip" in enc:
            try:
                data = gzip.decompress(data)
            except Exception:  # noqa: BLE001 — 잘린 gzip 은 그대로 쓴다
                pass
        charset = "utf-8"
        ctype = headers.get("Content-Type", "")
        m = re.search(r"charset=([\w\-]+)", ctype, re.I)
        if m:
            charset = m.group(1)
        text = data.decode(charset, "replace")
        return status, text, cur, ""
    return None, None, cur, "too many redirects"


def fetch_optional(origin, path):
    """robots/llms/sitemap: 있으면 본문, 404면 "", 확인 실패면 None."""
    status, text, _, err = fetch(urllib.parse.urljoin(origin, path))
    if status is None:
        return None
    if status >= 400:
        return "" if status in (404, 410) else None
    if text is None:
        return None
    return text


def audit(url):
    started = time.time()
    status, html, final_url, err = fetch(url)
    if status is None or html is None:
        return {"ok": False, "error": err or "fetch failed", "status": status}
    if status >= 400:
        return {"ok": False, "error": "http %s" % status, "status": status}

    parts = urllib.parse.urlsplit(final_url)
    origin = urllib.parse.urlunsplit((parts.scheme, parts.netloc, "/", "", ""))

    robots = fetch_optional(origin, "/robots.txt")
    llms = fetch_optional(origin, "/llms.txt")
    sitemap_url = origin + "sitemap.xml"
    sitemap = None
    if robots:
        m = re.search(r"(?im)^\s*sitemap:\s*(\S+)", robots)
        if m:
            target = m.group(1).strip()
            if re.match(r"^https?://", target, re.I):
                try:
                    target = check_url(target)
                except ValueError:
                    target = None
                if target:
                    st, body, _, _ = fetch(target)
                    if st == 200 and body is not None:
                        sitemap = body
    if sitemap is None:
        sitemap = fetch_optional(origin, "/sitemap.xml")

    return {
        "ok": True,
        "finalUrl": final_url,
        "html": html,
        "htmlBytes": len(html.encode("utf-8", "ignore")),
        "robots": robots,
        "llms": llms,
        "sitemap": sitemap,
        "status": status,
        "fetchedAt": datetime.now(KST).strftime("%Y-%m-%d %H:%M KST"),
        "elapsedMs": int((time.time() - started) * 1000),
    }


# ─────────────────────────────────────────────────────────── HTTP handler
class Handler(BaseHTTPRequestHandler):
    server_version = "OngyeolAudit/" + VERSION
    protocol_version = "HTTP/1.1"

    # ── 개인정보 최소화 로그 ─────────────────────────────────────────
    # 기본 구현은 접속 IP 와 요청 줄 전체(조회 대상 주소가 query 로 들어 있다)를 남긴다.
    # privacy.html 이 "조회한 주소를 남기지 않는다"고 약속하므로 둘 다 지운다.
    def log_request(self, code="-", size="-"):
        try:
            path = urllib.parse.urlsplit(self.path).path
        except Exception:  # noqa: BLE001
            path = "(unparsed)"
        sys.stderr.write("%s %s %s %s\n" % (
            datetime.now(KST).strftime("%Y-%m-%dT%H:%M:%S"),
            getattr(self, "command", "?"), path, code))

    def log_message(self, fmt, *args):  # 오류 메시지도 query·IP 없이
        text = fmt % args
        if "?" in text:
            text = text.split("?", 1)[0] + " ?(생략)"
        sys.stderr.write("  %s\n" % text)

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False), "application/json; charset=utf-8")

    def _client(self):
        return self.headers.get("X-Forwarded-For", self.client_address[0]).split(",")[0].strip()

    def _rate_ok(self):
        now = time.time()
        ip = self._client()
        with _hits_lock:
            bucket = [t for t in _hits.get(ip, []) if now - t < RATE_WINDOW]
            if len(bucket) >= RATE_LIMIT:
                _hits[ip] = bucket
                return False
            bucket.append(now)
            _hits[ip] = bucket
            if len(_hits) > 5000:  # 메모리 상한
                for k in list(_hits)[:1000]:
                    _hits.pop(k, None)
        return True

    def _site_base(self):
        """서빙 문서에 채워 넣을 절대 주소. env(SITE_URL·RENDER_EXTERNAL_URL) → 요청 Host 순."""
        env = os.environ.get("SITE_URL") or os.environ.get("RENDER_EXTERNAL_URL") or ""
        env = env.strip().rstrip("/")
        if env.startswith("http://") or env.startswith("https://"):
            return env
        host = (self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or "").split(",")[0].strip()
        if not host:
            return ""
        proto = (self.headers.get("X-Forwarded-Proto") or "https").split(",")[0].strip().lower()
        if proto not in ("http", "https"):
            proto = "https"
        return "%s://%s" % (proto, host)

    def _static(self, path):
        if path in ("/", "/index.html"):
            path = "/index.html"
        safe = posixpath.normpath(urllib.parse.unquote(path))
        if safe.startswith("/") is False:
            safe = "/" + safe
        full = os.path.join(HERE, safe.lstrip("/"))
        if not os.path.abspath(full).startswith(HERE):
            return self._send(403, "forbidden", "text/plain; charset=utf-8")
        if os.path.isdir(full):
            full = os.path.join(full, "index.html")
        if not os.path.isfile(full):
            return self._send(404, "not found", "text/plain; charset=utf-8")
        if os.path.basename(full).lower() in PRIVATE_NAMES:
            return self._send(403, "forbidden", "text/plain; charset=utf-8")
        ext = os.path.splitext(full)[1].lower()
        if ext not in PUBLIC_EXT:
            return self._send(403, "forbidden", "text/plain; charset=utf-8")
        with open(full, "rb") as fh:
            body = fh.read()
        if ext in SUBST_EXT and SITE_PLACEHOLDER in body:
            base = self._site_base()
            if base:
                body = body.replace(SITE_PLACEHOLDER, base.encode("utf-8"))
        cache = "no-store" if ext in (".html", ".js") else "public, max-age=3600"
        self._send(200, body, MIME.get(ext, "application/octet-stream"), {"Cache-Control": cache})

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        try:
            if path in ("/healthz", "/health"):
                # 호스팅(Render 등)의 헬스체크 경로. DB·외부 의존이 없으므로 즉시 200.
                return self._json(200, {
                    "ok": True, "version": VERSION, "mode": "server",
                    "uptimeSec": int(time.time() - START_TS),
                })
            if path == "/api/health":
                return self._json(200, {"ok": True, "version": VERSION})
            if path == "/api/audit":
                qs = urllib.parse.parse_qs(parsed.query)
                url = (qs.get("url") or [""])[0]
                if not url:
                    return self._json(400, {"ok": False, "error": "url required"})
                if not self._rate_ok():
                    return self._json(429, {"ok": False, "error": "rate limited — 잠시 후 다시 시도해 주세요"})
                try:
                    clean = check_url(url)
                except ValueError as e:
                    return self._json(400, {"ok": False, "error": "invalid url: %s" % e})
                result = audit(clean)
                result["target"] = clean
                return self._json(200 if result.get("ok") else 502, result)
            return self._static(path)
        except BrokenPipeError:
            return
        except Exception as e:  # noqa: BLE001
            try:
                self._json(500, {"ok": False, "error": "server error: %s" % e})
            except Exception:  # noqa: BLE001
                pass


def main():
    ap = argparse.ArgumentParser(description="온결랩 GEO 셀프 진단 — 로컬/셀프 호스팅 서버")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8080")))
    args = ap.parse_args()
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    print("온결랩 GEO 진단 서버 v%s → http://%s:%d" % (VERSION, args.host, args.port))
    print("(중지: Ctrl+C)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n중지")
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
