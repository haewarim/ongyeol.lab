# 온결랩 GEO·AEO 진단 — AI 검색 준비도 32항목 무료 점검

[![Live](https://img.shields.io/badge/live-ongyeol--audit.onrender.com-0f766e?style=flat)](https://ongyeol-audit.onrender.com/?utm_source=github&utm_medium=readme&utm_campaign=ongyeol_lab_readme)
[![Guide](https://img.shields.io/badge/guide-32%20checks%20%C2%B7%20100%20points-2563eb?style=flat)](https://ongyeol-audit.onrender.com/guide.html?utm_source=github&utm_medium=readme&utm_campaign=ongyeol_lab_readme)
[![Templates](https://img.shields.io/badge/templates-12%20copy--paste%20blocks-d97706?style=flat)](https://ongyeol-audit.onrender.com/templates.html?utm_source=github&utm_medium=readme&utm_campaign=ongyeol_lab_readme)
[![No signup](https://img.shields.io/badge/signup-none-6b7280?style=flat)](#)

**Ongyeol Lab GEO/AEO Audit** is a free web tool that scores how ready a page is to be cited by AI search (ChatGPT, Perplexity, Google AI) — **32 deterministic checks in 6 areas, 100 points, grade A–E** — and then generates the JSON-LD, `llms.txt` and `robots.txt` blocks to paste in.

온결랩이 운영하는 무료 **AI 검색 준비도(GEO·AEO) 진단 웹 도구**입니다. 소상공인·브랜드 사이트가 AI 검색에서 인용될 조건을 갖췄는지 **32항목·100점**으로 재고, 부족한 곳에 바로 붙일 코드를 만들어 줍니다. 가입·결제 없이 쓸 수 있고, 붙여넣은 HTML은 브라우저 안에서만 처리합니다.

## 바로 열기

| 무엇 | 링크 |
| --- | --- |
| 진단 도구 | https://ongyeol-audit.onrender.com/ |
| 32항목 가이드 | https://ongyeol-audit.onrender.com/guide.html |
| 업종별 템플릿 12종 · 34→97점 실측 표 | https://ongyeol-audit.onrender.com/templates.html |
| llms.txt (AI 크롤러용 요약) | https://ongyeol-audit.onrender.com/llms.txt |
| 개인정보처리방침 | https://ongyeol-audit.onrender.com/privacy.html |

## 무엇을 재나 (6영역 · 32항목)

- **AI 크롤 접근** — robots.txt의 AI 봇(GPTBot·ClaudeBot·PerplexityBot·Google-Extended 등) 허용 여부, llms.txt, sitemap.xml
- **구조화 데이터** — JSON-LD 문법과 Organization·LocalBusiness·Product·FAQPage·Article·Breadcrumb 같은 핵심 엔티티, @type별 핵심 속성
- **메타·공유 카드** — title·description 길이, canonical, lang, viewport, og:image, twitter:card
- **인용 친화 구조** — H1 하나, H2 구조, 질문형 소제목, FAQ, 목록·표, 본문 분량, 갱신일
- **신뢰·측정** — 검색엔진 소유확인, 분석 도구, tel:/mailto:와 스키마 연락처
- **등급** — A 85점 이상 / B 70 / C 55 / D 40 / E 40 미만

확인할 수 없는 항목은 추정하지 않고 `미확인`으로 남겨 분모에서 뺍니다. AI 답변 자체·노출·순위는 약속하지 않으며, 콘텐츠의 사실 여부는 사람이 판단할 몫입니다. 이 도구는 진단 보조 도구이고 법적 판정이나 결과 보증이 아닙니다.

## 온결랩의 다른 무료 도구

- **LessonKit** — TOPIK 1–6 한국어 교사용 4쪽 A4 수업팩 생성기 (문법 25패턴·어휘 172개·무료 샘플 10종) → https://lessonkit.onrender.com/
- **LabelReady** — K-뷰티 수출 라벨 전성분 대조 (INCI 1,049항목·EU 알레르겐 81·FDA 색소 66) → https://labelready.onrender.com/
- **PetLabel** — 반려동물 사료 표시 진단 (사료관리법 표시기준·2028 별표 15의2 대비, 원료 사전 803항목) → https://petlabel.onrender.com/

## 구성

- 서버: Python 표준 라이브러리만 사용하는 단일 `server.py` (외부 의존성 없음), Render 무료 플랜
- 프런트: 정적 HTML·CSS·바닐라 JS (`index.html`, `geo-analyzer.js`, `geo-ui.js`, `geo-i18n.js`)
- 진단 엔진: 같은 채점 규칙을 주소 진단·HTML 붙여넣기·파일 올리기에서 공유
- 배포: `git push` → Render 자동 배포

문의: ongyeollab.official@gmail.com · 사업자: 해와림(543-79-00352) · 온결랩 (Ongyeol Lab)
