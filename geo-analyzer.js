/* ============================================================================
 * geo-analyzer.js — 온결랩 GEO·AEO 준비도 진단 엔진 (순수 로직, DOM 비의존)
 * ----------------------------------------------------------------------------
 * 브라우저(window.GeoAudit)와 Node/QuickJS(module.exports) 양쪽에서 동작한다.
 * 입력: 페이지 HTML 문자열 + (선택) robots.txt / llms.txt / sitemap.xml
 * 출력: 점수, 등급, 항목별 판정(evidence 포함), 개선안, 생성 코드(JSON-LD·llms.txt·robots.txt)
 *
 * 설계 원칙
 *  1) AI 답변 자체를 측정하지 않는다. AI가 답할 때 참조하는 '근거 층'만 측정한다.
 *     (진단 문구도 이 한계를 넘지 않게 쓴다 — 과장 금지)
 *  2) 확인할 수 없는 항목은 추정하지 않고 'unknown'으로 남긴다.
 *  3) 점수는 측정된 항목만으로 환산한다(unknown은 분모에서 제외). 화면에 몇 개를
 *     측정했는지 함께 표시해 과대평가를 막는다.
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.GeoAudit = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VERSION = "1.0.0";

  /* ---------------------------------------------------------------- helpers */

  function norm(s) {
    return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  }

  var ENTITIES = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    middot: "·", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘",
    ldquo: "“", rdquo: "”", copy: "©", reg: "®", trade: "™", won: "₩",
  };

  function decodeEntities(s) {
    return String(s || "").replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, function (m, code) {
      if (code.charAt(0) === "#") {
        var hex = code.charAt(1) === "x" || code.charAt(1) === "X";
        var n = parseInt(hex ? code.slice(2) : code.slice(1), hex ? 16 : 10);
        if (isFinite(n) && n > 0 && n < 0x110000) {
          try { return String.fromCodePoint ? String.fromCodePoint(n) : String.fromCharCode(n); }
          catch (e) { return m; }
        }
        return m;
      }
      var v = ENTITIES[code.toLowerCase()];
      return v !== undefined ? v : m;
    });
  }

  /** 화면에 실제로 보이는 텍스트만 남긴다. */
  function visibleText(html) {
    var s = String(html || "")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
      .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, " ")
      .replace(/<\/(p|div|li|tr|h[1-6]|section|br)\s*>/gi, " ")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, " ");
    return norm(decodeEntities(s));
  }

  function stripTags(html) {
    return visibleText(html);
  }

  function attr(openTag, name) {
    var re = new RegExp("\\b" + name + "\\s*=\\s*(\"([^\"]*)\"|'([^']*)'|([^\\s\"'>]+))", "i");
    var m = re.exec(openTag || "");
    if (!m) return "";
    return decodeEntities(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] || "");
  }

  function collectTags(html, tagName) {
    var re = new RegExp("<" + tagName + "\\b[^>]*>", "gi");
    return String(html || "").match(re) || [];
  }

  /** <meta> 를 {name|property: content} 로 모은다. 중복 키는 첫 값 유지. */
  function readMetas(html) {
    var out = { byName: {}, byProp: {}, httpEquiv: {}, raw: [] };
    collectTags(html, "meta").forEach(function (tag) {
      var content = attr(tag, "content");
      out.raw.push(tag);
      var name = attr(tag, "name").toLowerCase();
      var prop = attr(tag, "property").toLowerCase();
      var he = attr(tag, "http-equiv").toLowerCase();
      var itemprop = attr(tag, "itemprop").toLowerCase();
      if (name && out.byName[name] === undefined) out.byName[name] = content;
      if (prop && out.byProp[prop] === undefined) out.byProp[prop] = content;
      if (he && out.httpEquiv[he] === undefined) out.httpEquiv[he] = content;
      if (itemprop && out.byName["itemprop:" + itemprop] === undefined) out.byName["itemprop:" + itemprop] = content;
    });
    return out;
  }

  function readTitle(html) {
    var m = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html || "");
    return m ? norm(decodeEntities(stripTags(m[1]))) : "";
  }

  function readHeadings(html, level) {
    var out = [];
    var re = new RegExp("<h" + level + "\\b[^>]*>([\\s\\S]*?)<\\/h" + level + "\\s*>", "gi");
    var m;
    while ((m = re.exec(String(html || ""))) !== null) {
      var t = norm(stripTags(m[1]));
      if (t) out.push(t);
      if (out.length > 200) break;
    }
    return out;
  }

  function readLinks(html) {
    var out = [];
    collectTags(html, "a").forEach(function (tag) {
      var href = attr(tag, "href");
      if (href) out.push(href);
    });
    return out;
  }

  function readImages(html) {
    var total = 0, withAlt = 0;
    collectTags(html, "img").forEach(function (tag) {
      total++;
      if (norm(attr(tag, "alt"))) withAlt++;
    });
    return { total: total, withAlt: withAlt };
  }

  /** <a href> 와 앵커 텍스트 — llms.txt 핵심 페이지 초안에 쓸 내부 링크 후보. */
  function readAnchors(html) {
    var out = [];
    var re = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
    var m;
    while ((m = re.exec(String(html || ""))) !== null) {
      var href = attr("<a " + m[1] + ">", "href");
      if (href) out.push({ href: norm(decodeEntities(href)), text: norm(stripTags(m[2])) });
      if (out.length > 400) break;
    }
    return out;
  }

  /** 질문형 소제목(h2~h4가 ?로 끝남)과 그 뒤 첫 <p>를 FAQ 초안 후보로 뽑는다. */
  function extractFaqPairs(html) {
    var src = String(html || "");
    var heads = [];
    var re = /<(h[2-4])\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
    var m;
    while ((m = re.exec(src)) !== null) {
      heads.push({ text: norm(stripTags(m[2])), start: re.lastIndex, at: m.index });
      if (heads.length > 200) break;
    }
    var out = [];
    for (var i = 0; i < heads.length && out.length < 5; i++) {
      var q = heads[i].text;
      if (!q || !/[?？]\s*$/.test(q)) continue;
      if (q.length < 5 || q.length > 160) continue;
      var segEnd = i + 1 < heads.length ? heads[i + 1].at : src.length;
      var seg = src.slice(heads[i].start, segEnd);
      var pm = /<p\b[^>]*>([\s\S]*?)<\/p\s*>/i.exec(seg);
      var a = pm ? norm(stripTags(pm[1])) : "";
      if (a.length >= 10) out.push({ q: q, a: a.slice(0, 400) });
    }
    return out;
  }

  /* ------------------------------------------------------------- JSON-LD */

  function extractJsonLd(html) {
    var blocks = [];
    var re = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    var m;
    while ((m = re.exec(String(html || ""))) !== null) blocks.push(m[1]);
    var parsed = [], invalid = 0, types = [], contexts = [];
    blocks.forEach(function (raw) {
      var txt = String(raw).replace(/^\s*\/\*[\s\S]*?\*\//, "").trim();
      if (!txt) { invalid++; return; }
      var obj;
      try { obj = JSON.parse(txt); }
      catch (e) {
        // 흔한 사고: 여러 객체를 배열 없이 나열, 뒤에 쉼표, 주석
        try { obj = JSON.parse(txt.replace(/,\s*([}\]])/g, "$1")); }
        catch (e2) { invalid++; return; }
      }
      parsed.push(obj);
      walk(obj);
    });
    function walk(node) {
      if (!node) return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (typeof node !== "object") return;
      if (node["@context"] !== undefined) contexts.push(String(node["@context"]));
      var t = node["@type"];
      if (typeof t === "string") types.push(t);
      else if (Array.isArray(t)) t.forEach(function (x) { if (typeof x === "string") types.push(x); });
      Object.keys(node).forEach(function (k) {
        if (k === "@type" || k === "@context") return;
        walk(node[k]);
      });
    }
    var seen = {}, uniq = [];
    types.forEach(function (t) { if (!seen[t]) { seen[t] = 1; uniq.push(t); } });
    return { count: blocks.length, parsed: parsed, invalid: invalid, types: uniq, contexts: contexts };
  }

  /* --------------------------------------------------------------- robots */

  var AI_BOTS = [
    "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-Web",
    "PerplexityBot", "Google-Extended", "CCBot", "Applebot-Extended",
    "Bytespider", "Yeti", "NaverBot",
  ];

  function parseRobots(txt) {
    var groups = [], cur = null, sitemaps = [];
    String(txt || "").split(/\r?\n/).forEach(function (lineRaw) {
      var line = lineRaw.replace(/#.*$/, "").trim();
      if (!line) return;
      var idx = line.indexOf(":");
      if (idx < 0) return;
      var key = line.slice(0, idx).trim().toLowerCase();
      var val = line.slice(idx + 1).trim();
      if (key === "user-agent") {
        if (!cur || cur._hasRules) { cur = { agents: [], disallow: [], allow: [], _hasRules: false }; groups.push(cur); }
        cur.agents.push(val.toLowerCase());
      } else if (key === "disallow" || key === "allow") {
        if (!cur) { cur = { agents: ["*"], disallow: [], allow: [], _hasRules: false }; groups.push(cur); }
        cur._hasRules = true;
        (key === "disallow" ? cur.disallow : cur.allow).push(val);
      } else if (key === "sitemap") {
        sitemaps.push(val);
      } else if (key === "clean-param" || key === "crawl-delay") {
        if (cur) cur._hasRules = true;
      }
    });
    return { groups: groups, sitemaps: sitemaps };
  }

  function blockedBy(group) {
    if (!group) return false;
    var blocksRoot = group.disallow.some(function (p) { return p === "/" || p === "*" || p === "/*"; });
    var allowsRoot = group.allow.some(function (p) { return p === "/" || p === "/*"; });
    return blocksRoot && !allowsRoot;
  }

  // 관리·검색·장바구니처럼 '내용이 아닌' 경로. 이것 말고 다른 경로를 막았다면
  // 브랜드 서사 페이지가 색인에서 빠지고 있을 수 있다(무드제주 /pages/* 사례).
  var NON_CONTENT_PATH = /^\/(admin|wp-admin|wp-json|wp-content|cart|checkout|order|orders|my|mypage|member|login|logout|signup|register|search|api|ajax|board|bbs|util|common|inc|tmp|cgi|feed|rss|sitemap|policy|privacy|terms)/i;
  var ASSET_EXT = /\.(png|jpe?g|gif|svg|webp|css|js|ico|woff2?|ttf|pdf|zip|xml)$/i;

  function robotsVerdict(txt) {
    var parsed = parseRobots(txt);
    var blocked = [], wildcardBlocked = false;
    var wildcard = parsed.groups.filter(function (g) { return g.agents.indexOf("*") >= 0; })[0];
    wildcardBlocked = blockedBy(wildcard);
    AI_BOTS.forEach(function (bot) {
      var g = parsed.groups.filter(function (grp) { return grp.agents.indexOf(bot.toLowerCase()) >= 0; })[0];
      if (g) { if (blockedBy(g)) blocked.push(bot); }
      else if (wildcardBlocked) blocked.push(bot);
    });
    var contentBlocked = [];
    if (wildcard) {
      wildcard.disallow.forEach(function (pathRaw) {
        var path = String(pathRaw || "").trim();
        if (!path || path === "/" || path === "*" || path === "/*") return;
        if (NON_CONTENT_PATH.test(path) || ASSET_EXT.test(path)) return;
        contentBlocked.push(path);
      });
    }
    return {
      groups: parsed.groups.length,
      sitemaps: parsed.sitemaps,
      blocked: blocked,
      wildcardBlocked: wildcardBlocked,
      contentBlocked: contentBlocked,
      empty: norm(txt).length === 0,
    };
  }

  /* -------------------------------------------------------------- llms.txt */

  var GENERIC_LLMS_MARKERS = [
    "llm integration guide", "llms.txt", "cafe24", "아임웹", "imweb",
    "이 문서는", "본 문서는", "generated by", "auto-generated", "자동 생성",
  ];

  function llmsVerdict(txt) {
    if (txt === undefined || txt === null) return { state: "unknown" };
    var t = String(txt).trim();
    if (!t) return { state: "missing" };
    var lines = t.split(/\r?\n/).filter(function (l) { return l.trim(); });
    var hasH1 = /^#\s+\S/m.test(t);
    var links = (t.match(/\[[^\]]+\]\([^)]+\)/g) || []).length;
    var lower = t.toLowerCase();
    var genericHits = GENERIC_LLMS_MARKERS.filter(function (m) { return lower.indexOf(m) >= 0; }).length;
    var generic = genericHits >= 2 && (links < 2 || !hasH1);
    var state;
    if (t.length < 80 && lines.length <= 3) state = "thin";
    else if (generic) state = "generic";
    else if (hasH1 && links >= 2 && t.length >= 200) state = "good";
    else if (hasH1 && t.length >= 120) state = "partial";
    else state = "thin";
    return { state: state, length: t.length, lines: lines.length, links: links, hasH1: hasH1, genericHits: genericHits };
  }

  function sitemapVerdict(txt) {
    if (txt === undefined || txt === null) return { state: "unknown" };
    var t = String(txt).trim();
    if (!t) return { state: "missing" };
    if (/<urlset[\s>]/i.test(t)) return { state: "ok", kind: "urlset", count: (t.match(/<url[\s>]/gi) || []).length };
    if (/<sitemapindex[\s>]/i.test(t)) return { state: "ok", kind: "index", count: (t.match(/<sitemap[\s>]/gi) || []).length };
    if (/<html/i.test(t)) return { state: "html" };
    return { state: "odd", length: t.length };
  }

  /* ------------------------------------------------------- schema coverage */

  var CORE_ENTITY = {
    Organization: 1, LocalBusiness: 1, OnlineStore: 1, Store: 1, Restaurant: 1,
    LodgingBusiness: 1, Hotel: 1, Resort: 1, BedAndBreakfast: 1, VacationRental: 1,
    ProfessionalService: 1, HomeAndConstructionBusiness: 1, HealthAndBeautyBusiness: 1,
    EducationalOrganization: 1, NewsMediaOrganization: 1, Corporation: 1, Person: 0.6,
    NGO: 1, MedicalBusiness: 1, Dentist: 1, AutoDealer: 1, CafeOrCoffeeShop: 1,
  };
  var PAGE_TYPES = [
    ["Product", "Offer", "AggregateOffer", "AggregateRating"],
    ["FAQPage", "Question", "QAPage"],
    ["Article", "BlogPosting", "NewsArticle", "HowTo"],
    ["BreadcrumbList", "ItemList"],
    ["Person", "CreativeWork", "VisualArtwork"],
    ["Service", "Course", "Event", "Menu", "MenuItem"],
  ];
  var CONTACT_FACTS = ["PostalAddress", "telephone", "email", "sameAs", "openingHours", "openingHoursSpecification", "address"];

  /* ------------------------------------------- JSON-LD 타입별 핵심 속성 */
  // 실제 JSON-LD에 '적힌' 속성 이름만 판정한다(값의 정확성·화면과의 일치는 사람이 확인).
  // required = schema.org·검색엔진 문서에서 그 타입과 함께 쓰는 핵심 속성.
  var SCHEMA_GROUPS = [
    {
      id: "local",
      types: ["LocalBusiness", "Restaurant", "CafeOrCoffeeShop", "FoodEstablishment", "Store", "OnlineStore",
        "LodgingBusiness", "Hotel", "Resort", "BedAndBreakfast", "VacationRental",
        "HealthAndBeautyBusiness", "ProfessionalService", "MedicalBusiness", "Dentist", "Pharmacy",
        "AutoDealer", "HomeAndConstructionBusiness", "SportsActivityLocation", "TravelAgency"],
      required: ["address", "telephone", "openingHours"],
      alts: { openingHours: ["openingHours", "openingHoursSpecification"] },
      optional: ["priceRange", "geo", "sameAs", "image", "url", "email"],
    },
    {
      id: "product", types: ["Product"],
      required: ["name", "offers"],
      optional: ["image", "description", "brand", "sku", "aggregateRating", "review"],
    },
    {
      id: "offer", types: ["Offer", "AggregateOffer"],
      required: ["price", "availability"],
      alts: { price: ["price", "priceSpecification"] },
      optional: ["priceCurrency", "url", "validFrom", "priceValidUntil"],
    },
    {
      id: "article", types: ["Article", "BlogPosting", "NewsArticle", "TechArticle"],
      required: ["headline", "author", "datePublished"],
      alts: { headline: ["headline", "name"] },
      optional: ["dateModified", "image", "publisher", "mainEntityOfPage"],
    },
    {
      id: "service", types: ["Service"],
      required: ["name", "provider"],
      optional: ["serviceType", "areaServed", "offers", "description"],
    },
    {
      id: "organization", types: ["Organization", "Corporation", "NGO", "NewsMediaOrganization", "GovernmentOrganization"],
      required: ["name", "url"],
      optional: ["logo", "sameAs", "email", "telephone", "address", "description"],
    },
    {
      id: "faq", types: ["FAQPage", "QAPage"],
      required: ["mainEntity"],
      optional: ["url", "isPartOf", "inLanguage"],
    },
    {
      id: "howto", types: ["HowTo"],
      required: ["name", "step"],
      optional: ["totalTime", "tool", "image"],
    },
    {
      id: "website", types: ["WebSite", "WebPage"],
      required: ["url", "name"],
      optional: ["inLanguage", "publisher", "isPartOf", "dateModified", "datePublished"],
    },
    {
      id: "software", types: ["SoftwareApplication", "MobileApplication", "WebApplication"],
      required: ["name", "applicationCategory"],
      optional: ["offers", "operatingSystem", "featureList", "aggregateRating"],
    },
  ];

  /** JSON-LD 트리에서 @type이 있는 노드를 모두 모은다(중첩 @graph 포함). */
  function collectSchemaNodes(parsed) {
    var nodes = [];
    function walk(node, depth) {
      if (!node || depth > 8) return;
      if (Array.isArray(node)) { node.forEach(function (x) { walk(x, depth + 1); }); return; }
      if (typeof node !== "object") return;
      var raw = node["@type"], types = [];
      if (typeof raw === "string") types = [raw];
      else if (Array.isArray(raw)) types = raw.filter(function (x) { return typeof x === "string"; });
      if (types.length) nodes.push({ types: types, node: node });
      Object.keys(node).forEach(function (k) {
        if (k === "@type" || k === "@context") return;
        walk(node[k], depth + 1);
      });
    }
    (parsed || []).forEach(function (p) { walk(p, 0); });
    return nodes;
  }

  /** 속성이 '있다' = 키가 있고 값이 비어 있지 않다(빈 문자열·빈 배열·빈 객체는 없는 것으로 본다). */
  function hasSchemaProp(node, key) {
    if (!node || !Object.prototype.hasOwnProperty.call(node, key)) return false;
    var v = node[key];
    if (v === undefined || v === null) return false;
    if (typeof v === "string") return norm(v).length > 0;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === "object") return Object.keys(v).length > 0;
    return true;
  }

  function schemaHasAny(node, names) {
    for (var i = 0; i < names.length; i++) { if (hasSchemaProp(node, names[i])) return true; }
    return false;
  }

  /**
   * JSON-LD를 @type별로 묶어 핵심(required)·권장(optional) 속성이 실제로 적혀 있는지 정리한다.
   * 같은 그룹에 여러 노드가 있으면 핵심 속성이 가장 많이 채워진 노드를 대표로 삼는다.
   */
  function schemaProfile(parsed) {
    var nodes = collectSchemaNodes(parsed);
    var groups = [], missingAll = [];
    SCHEMA_GROUPS.forEach(function (def) {
      var best = null;
      nodes.forEach(function (n) {
        var hit = n.types.filter(function (t) { return def.types.indexOf(t) >= 0; });
        if (!hit.length) return;
        var node = n.node;
        var present = [], missing = [];
        def.required.forEach(function (req) {
          var names = (def.alts && def.alts[req]) || [req];
          if (schemaHasAny(node, names)) present.push(req); else missing.push(req);
        });
        if (def.id === "faq") {
          var me = node.mainEntity;
          var arr = Array.isArray(me) ? me : (me ? [me] : []);
          var answered = arr.filter(function (q) {
            return q && typeof q === "object" && q.acceptedAnswer && hasSchemaProp(q.acceptedAnswer, "text");
          }).length;
          if (arr.length && answered < arr.length) missing.push("acceptedAnswer");
        }
        var optionalMissing = [];
        (def.optional || []).forEach(function (p) { if (!hasSchemaProp(node, p)) optionalMissing.push(p); });
        var g = {
          id: def.id, type: hit[0], types: hit,
          required: def.required.slice(), present: present, missing: missing,
          optional: (def.optional || []).slice(), optionalMissing: optionalMissing,
        };
        if (def.id === "faq") { g.questionCount = arr.length; g.answeredCount = answered; }
        if (!best || missing.length < best.missing.length) best = g;
      });
      if (best) {
        groups.push(best);
        best.missing.forEach(function (p) { missingAll.push(best.type + "." + p); });
      }
    });
    return { groups: groups, missing: missingAll, nodeCount: nodes.length };
  }

  /* ------------------------------------------------------------ the checks */
  /**
   * 각 체크: id, cat, weight, run(facts) -> {status, ratio, evidence}
   * status: pass | partial | fail | unknown
   */
  var CHECK_DEFS = [
    /* ---- crawl : 25 ----
     * 2026-12-22 개정(미션 89호): llms.txt는 커뮤니티 관례(llmstxt.org)로 공개된
     * 순위·인용 신호 문서가 없어 배점을 9 → 4로 낮췄다(구조 게이트는 그대로).
     * 비워진 5점은 문서화된 동작에 근거한 항목으로 옮겼다 — AI 크롤러 허용
     * (robots.txt의 GPTBot·OAI-SearchBot·ClaudeBot·PerplexityBot 등, 각 제공자 공개
     * 문서 + RFC 9309) 8 → 12, sitemap(sitemaps.org) 4 → 5. 합계 25점은 그대로다.
     */
    {
      id: "robots_exists", cat: "crawl", w: 4,
      run: function (f) {
        if (f.robots.state === "unknown") return { status: "unknown", ratio: 0, evidence: {} };
        if (f.robots.state === "missing") return { status: "fail", ratio: 0, evidence: {} };
        return { status: "pass", ratio: 1, evidence: { groups: f.robots.groups, sitemaps: f.robots.sitemaps.length } };
      },
    },
    {
      id: "robots_ai_allowed", cat: "crawl", w: 12,
      run: function (f) {
        if (f.robots.state === "unknown") return { status: "unknown", ratio: 0, evidence: {} };
        if (f.robots.state === "missing") return { status: "pass", ratio: 1, evidence: { note: "robots.txt 없음 = 제한 없음과 같음" } };
        var blocked = f.robots.blocked || [];
        if (f.robots.wildcardBlocked) return { status: "fail", ratio: 0, evidence: { blocked: blocked } };
        if (blocked.length === 0) {
          var cb = f.robots.contentBlocked || [];
          if (cb.length) return { status: "partial", ratio: 0.8, evidence: { blocked: [], contentBlocked: cb } };
          return { status: "pass", ratio: 1, evidence: { blocked: [] } };
        }
        if (blocked.length <= 3) return { status: "partial", ratio: 0.4, evidence: { blocked: blocked } };
        return { status: "fail", ratio: 0, evidence: { blocked: blocked } };
      },
    },
    {
      id: "llms_txt", cat: "crawl", w: 4,
      run: function (f) {
        var s = f.llms.state;
        if (s === "unknown") return { status: "unknown", ratio: 0, evidence: {} };
        if (s === "good") return { status: "pass", ratio: 1, evidence: f.llms };
        if (s === "partial") return { status: "partial", ratio: 0.6, evidence: f.llms };
        if (s === "generic") return { status: "partial", ratio: 0.25, evidence: f.llms };
        if (s === "thin") return { status: "partial", ratio: 0.2, evidence: f.llms };
        return { status: "fail", ratio: 0, evidence: f.llms };
      },
    },
    {
      id: "sitemap", cat: "crawl", w: 5,
      run: function (f) {
        var s = f.sitemap.state;
        if (s === "unknown") return { status: "unknown", ratio: 0, evidence: {} };
        if (s === "ok") return { status: "pass", ratio: 1, evidence: f.sitemap };
        if (s === "html") return { status: "fail", ratio: 0, evidence: { state: "html", note: "sitemap.xml 이 HTML(404 페이지)을 돌려줌" } };
        if (s === "odd") return { status: "partial", ratio: 0.3, evidence: f.sitemap };
        return { status: "fail", ratio: 0, evidence: {} };
      },
    },

    /* ---- schema : 25 ---- */
    {
      id: "jsonld_present", cat: "schema", w: 6,
      run: function (f) {
        var n = f.jsonld.count, types = f.jsonld.types.length;
        if (n === 0) return { status: "fail", ratio: 0, evidence: { count: 0 } };
        // @graph 하나에 다 담는 것이 오히려 권장 사례라 '블록 수'가 아니라 '선언된 타입 수'로 본다.
        if (n >= 2 || types >= 3) return { status: "pass", ratio: 1, evidence: { count: n, types: types } };
        return { status: "partial", ratio: 0.8, evidence: { count: n, types: types } };
      },
    },
    {
      id: "jsonld_valid", cat: "schema", w: 3,
      run: function (f) {
        if (f.jsonld.count === 0) return { status: "fail", ratio: 0, evidence: {} };
        if (f.jsonld.invalid === 0) return { status: "pass", ratio: 1, evidence: { blocks: f.jsonld.count } };
        if (f.jsonld.parsed.length > 0) return { status: "partial", ratio: 0.5, evidence: { invalid: f.jsonld.invalid } };
        return { status: "fail", ratio: 0, evidence: { invalid: f.jsonld.invalid } };
      },
    },
    {
      id: "jsonld_context", cat: "schema", w: 2,
      run: function (f) {
        var has = f.jsonld.contexts.some(function (c) { return /schema\.org/i.test(c); });
        return has ? { status: "pass", ratio: 1, evidence: {} } : { status: "fail", ratio: 0, evidence: {} };
      },
    },
    {
      id: "schema_core_entity", cat: "schema", w: 4,
      run: function (f) {
        var hit = f.jsonld.types.filter(function (t) { return CORE_ENTITY[t] === 1; });
        if (hit.length) return { status: "pass", ratio: 1, evidence: { types: hit } };
        var soft = f.jsonld.types.filter(function (t) { return CORE_ENTITY[t] === 0.6; });
        if (soft.length) return { status: "partial", ratio: 0.6, evidence: { types: soft } };
        return { status: "fail", ratio: 0, evidence: {} };
      },
    },
    {
      id: "schema_website", cat: "schema", w: 2,
      run: function (f) {
        var has = f.jsonld.types.indexOf("WebSite") >= 0 || f.jsonld.types.indexOf("WebPage") >= 0;
        return has ? { status: "pass", ratio: 1, evidence: {} } : { status: "fail", ratio: 0, evidence: {} };
      },
    },
    {
      id: "schema_page_types", cat: "schema", w: 6,
      run: function (f) {
        var found = [];
        PAGE_TYPES.forEach(function (grp) {
          var hit = f.jsonld.types.filter(function (t) { return grp.indexOf(t) >= 0; });
          if (hit.length) found.push(hit[0]);
        });
        var ratio = Math.min(found.length, 3) / 3;
        return {
          status: found.length >= 3 ? "pass" : found.length > 0 ? "partial" : "fail",
          ratio: ratio,
          evidence: { found: found },
        };
      },
    },
    {
      id: "schema_contact_facts", cat: "schema", w: 2,
      run: function (f) {
        if (f.jsonld.count === 0) return { status: "fail", ratio: 0, evidence: {} };
        var raw = f.jsonldRaw;
        var hit = CONTACT_FACTS.filter(function (k) { return new RegExp('"' + k + '"\\s*:', "i").test(raw); });
        var groups = (f.schemaProfile && f.schemaProfile.groups) || [];
        var total = 0, met = 0, missing = [], found = [];
        groups.forEach(function (g) {
          total += g.required.length;
          met += g.required.length - g.missing.length;
          g.missing.forEach(function (p) { missing.push(g.type + "." + p); });
          found.push(g.type);
        });
        // ① 연락·위치 사실 존재 여부 + ② 업종 타입별 핵심 속성 충족률을 반반씩 본다.
        //    (업종 타입이 하나도 없으면 ①만으로 평가한다 — 과장 없이 읽힌 것만 판정)
        var contactRatio = hit.length ? 1 : 0;
        var propRatio = total ? met / total : null;
        var ratio = propRatio === null ? contactRatio : (contactRatio + propRatio) / 2;
        var status = ratio >= 1 ? "pass" : ratio > 0 ? "partial" : "fail";
        return {
          status: status, ratio: ratio,
          evidence: {
            facts: hit.slice(0, 4), groups: found.slice(0, 8),
            missing: missing.slice(0, 12), total: total, met: met,
          },
        };
      },
    },

    /* ---- meta : 15 ---- */
    {
      id: "title", cat: "meta", w: 4,
      run: function (f) {
        var t = f.title, n = t.length;
        if (!n) return { status: "fail", ratio: 0, evidence: { len: 0 } };
        if (n >= 12 && n <= 65) return { status: "pass", ratio: 1, evidence: { len: n, value: t } };
        if (n > 90) return { status: "partial", ratio: 0.3, evidence: { len: n, value: t } };
        return { status: "partial", ratio: 0.6, evidence: { len: n, value: t } };
      },
    },
    {
      id: "description", cat: "meta", w: 4,
      run: function (f) {
        var d = f.description, n = d.length;
        if (!n) return { status: "fail", ratio: 0, evidence: { len: 0 } };
        if (n < 30) return { status: "partial", ratio: 0.35, evidence: { len: n, value: d } };
        if (n >= 50 && n <= 170) return { status: "pass", ratio: 1, evidence: { len: n, value: d } };
        return { status: "partial", ratio: 0.6, evidence: { len: n, value: d } };
      },
    },
    {
      id: "canonical", cat: "meta", w: 3,
      run: function (f) {
        return f.canonical
          ? { status: "pass", ratio: 1, evidence: { value: f.canonical } }
          : { status: "fail", ratio: 0, evidence: {} };
      },
    },
    {
      id: "lang", cat: "meta", w: 2,
      run: function (f) {
        if (!f.lang) return { status: "fail", ratio: 0, evidence: {} };
        return { status: "pass", ratio: 1, evidence: { value: f.lang } };
      },
    },
    {
      id: "viewport", cat: "meta", w: 2,
      run: function (f) {
        var v = f.metas.byName["viewport"] || "";
        if (/width\s*=\s*device-width/i.test(v)) return { status: "pass", ratio: 1, evidence: { value: v } };
        return v ? { status: "partial", ratio: 0.5, evidence: { value: v } } : { status: "fail", ratio: 0, evidence: {} };
      },
    },

    /* ---- og : 10 ---- */
    {
      id: "og_title", cat: "og", w: 1.5,
      run: function (f) {
        var v = f.metas.byProp["og:title"] || f.metas.byName["twitter:title"];
        return v ? { status: "pass", ratio: 1, evidence: { value: norm(v) } } : { status: "fail", ratio: 0, evidence: {} };
      },
    },
    {
      id: "og_description", cat: "og", w: 1.5,
      run: function (f) {
        var v = f.metas.byProp["og:description"] || f.metas.byName["twitter:description"];
        return v ? { status: "pass", ratio: 1, evidence: { value: norm(v).slice(0, 120) } } : { status: "fail", ratio: 0, evidence: {} };
      },
    },
    {
      id: "og_image", cat: "og", w: 3,
      run: function (f) {
        var v = f.metas.byProp["og:image"] || f.metas.byName["twitter:image"];
        return v ? { status: "pass", ratio: 1, evidence: { value: norm(v) } } : { status: "fail", ratio: 0, evidence: {} };
      },
    },
    {
      id: "og_url", cat: "og", w: 1,
      run: function (f) {
        return f.metas.byProp["og:url"] ? { status: "pass", ratio: 1, evidence: {} } : { status: "fail", ratio: 0, evidence: {} };
      },
    },
    {
      id: "twitter_card", cat: "og", w: 2,
      run: function (f) {
        var v = f.metas.byName["twitter:card"];
        if (!v) return { status: "fail", ratio: 0, evidence: {} };
        return { status: "pass", ratio: 1, evidence: { value: v } };
      },
    },
    {
      id: "og_type", cat: "og", w: 1,
      run: function (f) {
        return f.metas.byProp["og:type"] ? { status: "pass", ratio: 1, evidence: {} } : { status: "fail", ratio: 0, evidence: {} };
      },
    },

    /* ---- aeo : 20 ---- */
    {
      id: "h1", cat: "aeo", w: 3,
      run: function (f) {
        var n = f.h1.length;
        if (n === 1) return { status: "pass", ratio: 1, evidence: { count: 1, value: f.h1[0] } };
        if (n === 0) return { status: "fail", ratio: 0, evidence: { count: 0 } };
        return { status: "partial", ratio: 0.4, evidence: { count: n, value: f.h1[0] } };
      },
    },
    {
      id: "h2_structure", cat: "aeo", w: 3,
      run: function (f) {
        var n = f.h2.length;
        if (n >= 4) return { status: "pass", ratio: 1, evidence: { count: n } };
        if (n >= 2) return { status: "partial", ratio: 0.6, evidence: { count: n } };
        if (n === 1) return { status: "partial", ratio: 0.3, evidence: { count: n } };
        return { status: "fail", ratio: 0, evidence: { count: 0 } };
      },
    },
    {
      id: "faq", cat: "aeo", w: 4,
      run: function (f) {
        var hasSchema = f.jsonld.types.indexOf("FAQPage") >= 0;
        var hasSection = f.faqSignal.text;
        if (hasSchema) return { status: "pass", ratio: 1, evidence: { schema: true } };
        if (hasSection) return { status: "partial", ratio: 0.55, evidence: { schema: false } };
        return { status: "fail", ratio: 0, evidence: {} };
      },
    },
    {
      id: "qa_headings", cat: "aeo", w: 3,
      run: function (f) {
        var q = f.faqSignal.questionHeadings;
        if (q >= 3) return { status: "pass", ratio: 1, evidence: { count: q } };
        if (q >= 1) return { status: "partial", ratio: 0.5, evidence: { count: q } };
        return { status: "fail", ratio: 0, evidence: { count: 0 } };
      },
    },
    {
      id: "lists_tables", cat: "aeo", w: 2,
      run: function (f) {
        var score = (f.structure.ul ? 1 : 0) + (f.structure.table ? 1 : 0) + (f.structure.dl || f.structure.details ? 1 : 0);
        if (f.structure.ul && (f.structure.table || f.structure.details)) return { status: "pass", ratio: 1, evidence: f.structure };
        if (score >= 1) return { status: "partial", ratio: 0.5, evidence: f.structure };
        return { status: "fail", ratio: 0, evidence: f.structure };
      },
    },
    {
      id: "text_length", cat: "aeo", w: 3,
      run: function (f) {
        var n = f.textLength;
        if (n >= 1500) return { status: "pass", ratio: 1, evidence: { chars: n } };
        if (n >= 1000) return { status: "partial", ratio: 0.65, evidence: { chars: n } };
        if (n >= 350) return { status: "partial", ratio: 0.3, evidence: { chars: n } };
        return { status: "fail", ratio: 0, evidence: { chars: n } };
      },
    },
    {
      id: "date_signals", cat: "aeo", w: 2,
      run: function (f) {
        if (f.dates.published || f.dates.modified) return { status: "pass", ratio: 1, evidence: f.dates };
        return { status: "fail", ratio: 0, evidence: {} };
      },
    },

    /* ---- trust : 5 ---- */
    {
      id: "verification", cat: "trust", w: 2,
      run: function (f) {
        var hit = [];
        if (f.metas.byName["google-site-verification"]) hit.push("Google");
        if (f.metas.byName["naver-site-verification"]) hit.push("Naver");
        if (f.metas.byName["msvalidate.01"]) hit.push("Bing");
        if (hit.length >= 2) return { status: "pass", ratio: 1, evidence: { engines: hit } };
        if (hit.length === 1) return { status: "partial", ratio: 0.6, evidence: { engines: hit } };
        return { status: "fail", ratio: 0, evidence: {} };
      },
    },
    {
      id: "analytics", cat: "trust", w: 1.5,
      run: function (f) {
        return f.signals.analytics.length
          ? { status: "pass", ratio: 1, evidence: { found: f.signals.analytics } }
          : { status: "fail", ratio: 0, evidence: {} };
      },
    },
    {
      id: "contact_link", cat: "trust", w: 1.5,
      run: function (f) {
        var has = f.links.some(function (h) { return /^(tel:|mailto:)/i.test(h); });
        var inSchema = /"telephone"\s*:|"email"\s*:/i.test(f.jsonldRaw);
        if (has && inSchema) return { status: "pass", ratio: 1, evidence: { link: true, schema: true } };
        if (has || inSchema) return { status: "partial", ratio: 0.6, evidence: { link: has, schema: inSchema } };
        return { status: "fail", ratio: 0, evidence: {} };
      },
    },
  ];

  /* ------------------------------------------------------------- fact scan */

  function factsFromHtml(html, url) {
    html = String(html || "");
    var metas = readMetas(html);
    var jsonld = extractJsonLd(html);
    var jsonldRaw = jsonld.parsed.length ? JSON.stringify(jsonld.parsed) : "";
    var text = visibleText(html);
    var langAttr = /<html\b[^>]*>/i.exec(html);
    var canonicalTag = (/<link\b[^>]*rel\s*=\s*["']?canonical["']?[^>]*>/i.exec(html) || [""])[0];

    var h1 = readHeadings(html, 1);
    var h2 = readHeadings(html, 2);
    var h3 = readHeadings(html, 3);
    var questionHeadings = h2.concat(h3).filter(function (t) { return /[?？]\s*$/.test(t); }).length;
    var faqText = /(자주\s*묻는|자주하는\s*질문|FAQ|Q\s*&\s*A|frequently\s+asked)/i.test(text);

    var dates = {
      published: pickDate(jsonldRaw, "datePublished"),
      modified: pickDate(jsonldRaw, "dateModified") || norm(metas.byProp["article:modified_time"] || ""),
    };

    var analytics = [];
    if (/googletagmanager\.com|gtag\s*\(|G-[A-Z0-9]{8,}|UA-\d{4,}-\d+/.test(html)) analytics.push("Google Analytics/GTM");
    if (/wcs\.naver|wcs_do\(/.test(html)) analytics.push("Naver Analytics");
    if (/fbq\(|connect\.facebook\.net/.test(html)) analytics.push("Meta Pixel");
    if (/kakao.{0,24}pixel|KakaoPixel/i.test(html)) analytics.push("Kakao Pixel");

    return {
      url: url || "",
      title: readTitle(html),
      description: norm(metas.byName["description"] || ""),
      lang: langAttr ? attr(langAttr[0], "lang") : "",
      canonical: canonicalTag ? norm(attr(canonicalTag, "href")) : "",
      metas: metas,
      jsonld: jsonld,
      jsonldRaw: jsonldRaw,
      h1: h1,
      h2: h2,
      h3: h3,
      textLength: text.length,
      text: text,
      links: readLinks(html),
      images: readImages(html),
      structure: {
        ul: /<ul\b/i.test(html),
        table: /<table\b/i.test(html),
        dl: /<dl\b/i.test(html),
        details: (html.match(/<details\b/gi) || []).length >= 2,
      },
      faqSignal: { text: faqText, questionHeadings: questionHeadings },
      faqPairs: extractFaqPairs(html),
      anchors: readAnchors(html),
      dates: dates,
      siteName: norm(metas.byProp["og:site_name"] || metas.byName["application-name"] || ""),
      schemaFacts: schemaFacts(jsonldRaw),
      schemaProfile: schemaProfile(jsonld.parsed),
      signals: { analytics: analytics },
    };
  }

  function pickDate(raw, key) {
    var m = new RegExp('"' + key + '"\\s*:\\s*"([^"]+)"').exec(raw || "");
    return m ? m[1] : "";
  }

  /** JSON-LD 안에서 이미 선언된 사실을 뽑아 생성기 초기값으로 쓴다(없으면 빈 값). */
  function schemaFacts(raw) {
    raw = raw || "";
    function str(key) {
      var m = new RegExp('"' + key + '"\\s*:\\s*"([^"]*)"').exec(raw);
      return m ? norm(decodeEntities(m[1])) : "";
    }
    function list(key) {
      var m = new RegExp('"' + key + '"\\s*:\\s*\\[([^\\]]*)\\]').exec(raw);
      if (m) return (m[1].match(/"([^"]+)"/g) || []).map(function (x) { return norm(x.replace(/"/g, "")); });
      var one = str(key);
      return one ? [one] : [];
    }
    return {
      name: str("legalName") || str("name"),
      telephone: str("telephone"),
      email: str("email"),
      street: str("streetAddress"),
      locality: str("addressLocality"),
      region: str("addressRegion"),
      postal: str("postalCode"),
      hours: list("openingHours"),
      sameAs: list("sameAs"),
      priceRange: str("priceRange"),
    };
  }

  /* ------------------------------------------------------------ score/grade */

  var CATS = [
    { id: "crawl", max: 25 },
    { id: "schema", max: 25 },
    { id: "meta", max: 15 },
    { id: "og", max: 10 },
    { id: "aeo", max: 20 },
    { id: "trust", max: 5 },
  ];

  function gradeOf(score) {
    if (score >= 85) return "A";
    if (score >= 70) return "B";
    if (score >= 55) return "C";
    if (score >= 40) return "D";
    return "E";
  }

  var EFFORT = {
    robots_exists: "week", robots_ai_allowed: "week", llms_txt: "week", sitemap: "week",
    jsonld_present: "twoweek", jsonld_valid: "week", jsonld_context: "week",
    schema_core_entity: "twoweek", schema_website: "week", schema_page_types: "month",
    schema_contact_facts: "week", title: "week", description: "week", canonical: "week",
    lang: "week", viewport: "week", og_title: "week", og_description: "week", og_image: "week",
    og_url: "week", twitter_card: "week", og_type: "week", h1: "week", h2_structure: "twoweek",
    faq: "month", qa_headings: "month", lists_tables: "week", text_length: "month",
    date_signals: "twoweek", verification: "week", analytics: "week", contact_link: "week",
  };

  /**
   * @param {{html:string, url?:string, robots?:string|null, llms?:string|null, sitemap?:string|null, fetchedAt?:string}} input
   */
  function analyze(input) {
    input = input || {};
    var facts = factsFromHtml(input.html || "", input.url || "");
    facts.robots = input.robots == null
      ? { state: "unknown", blocked: [], sitemaps: [], groups: 0 }
      : robotsVerdict(input.robots);
    facts.llms = input.llms == null ? { state: "unknown" } : llmsVerdict(input.llms);
    facts.sitemap = input.sitemap == null ? { state: "unknown" } : sitemapVerdict(input.sitemap);
    facts.robots.state = input.robots == null ? "unknown" : (input.robots.trim() ? "ok" : "missing");

    var checks = CHECK_DEFS.map(function (def) {
      var r;
      try { r = def.run(facts); }
      catch (e) { r = { status: "unknown", ratio: 0, evidence: { error: String(e && e.message || e) } }; }
      var ratio = r.status === "pass" ? 1 : r.status === "partial" ? Math.max(0, Math.min(1, r.ratio || 0)) : 0;
      return {
        id: def.id, cat: def.cat, w: def.w, status: r.status,
        ratio: r.status === "unknown" ? 0 : ratio,
        earned: r.status === "unknown" ? 0 : +(def.w * ratio).toFixed(2),
        evidence: r.evidence || {},
      };
    });

    var earned = 0, measuredMax = 0, counts = { pass: 0, partial: 0, fail: 0, unknown: 0 };
    var cat = {};
    CATS.forEach(function (c) { cat[c.id] = { earned: 0, max: 0, measuredMax: 0 }; });
    checks.forEach(function (c) {
      counts[c.status] = (counts[c.status] || 0) + 1;
      if (c.status !== "unknown") {
        earned += c.earned;
        measuredMax += c.w;
        cat[c.cat].earned += c.earned;
        cat[c.cat].measuredMax += c.w;
      }
      cat[c.cat].max += c.w;
    });
    var score = measuredMax > 0 ? Math.round((earned / measuredMax) * 100) : 0;

    CATS.forEach(function (c) {
      cat[c.id].score = cat[c.id].measuredMax > 0
        ? Math.round((cat[c.id].earned / cat[c.id].measuredMax) * 100) : null;
      cat[c.id].earned = +cat[c.id].earned.toFixed(1);
    });

    var fixes = checks
      .filter(function (c) { return c.status !== "pass" && c.status !== "unknown"; })
      .map(function (c) {
        return {
          id: c.id, cat: c.cat,
          impact: +(c.w * (1 - c.ratio)).toFixed(2),
          effort: EFFORT[c.id] || "week",
        };
      })
      .sort(function (a, b) { return b.impact - a.impact; });

    return {
      version: VERSION,
      url: input.url || "",
      fetchedAt: input.fetchedAt || "",
      analyzedAt: input.analyzedAt || "",
      score: score,
      grade: gradeOf(score),
      measuredMax: +measuredMax.toFixed(1),
      earned: +earned.toFixed(1),
      unknownCount: counts.unknown,
      counts: counts,
      categories: cat,
      checks: checks,
      fixes: fixes,
      topFixes: fixes.slice(0, 3),
      facts: {
        title: facts.title,
        description: facts.description,
        lang: facts.lang,
        canonical: facts.canonical,
        ogImage: facts.metas.byProp["og:image"] || "",
        jsonldTypes: facts.jsonld.types,
        jsonldCount: facts.jsonld.count,
        h1: facts.h1,
        h2Count: facts.h2.length,
        textLength: facts.textLength,
        analytics: facts.signals.analytics,
        siteName: facts.siteName,
        schemaFacts: facts.schemaFacts,
        schemaProfile: facts.schemaProfile,
        faqPairs: (facts.faqPairs || []).slice(0, 5),
        keyLinks: buildKeyLinks(facts.anchors || [], input.url || facts.canonical || "", facts.title),
        robotsBlocked: facts.robots.blocked || [],
        llmsState: facts.llms.state,
        sitemapState: facts.sitemap.state,
      },
    };
  }

  /* ------------------------------------------------------------ generators */

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  var TYPE_MAP = {
    brand: { schema: "Organization" },
    store: { schema: "Store" },
    online: { schema: "OnlineStore" },
    local: { schema: "LocalBusiness" },
    restaurant: { schema: "Restaurant" },
    cafe: { schema: "CafeOrCoffeeShop" },
    lodging: { schema: "LodgingBusiness" },
    service: { schema: "ProfessionalService" },
    beauty: { schema: "HealthAndBeautyBusiness" },
    person: { schema: "Person" },
  };

  function splitList(s) {
    return String(s || "").split(/[\n,]/).map(function (x) { return norm(x); }).filter(Boolean);
  }

  /**
   * @param {{name,url,type,description,phone,email,street,locality,region,postal,country,
   *          hours,image,priceRange,sameAs,faq,lang}} o
   */
  function buildJsonLd(o) {
    o = o || {};
    var t = TYPE_MAP[o.type] || TYPE_MAP.brand;
    var url = norm(o.url);
    var origin = url.replace(/\/+$/, "");
    var name = norm(o.name) || "브랜드명";
    var blocks = [];

    var org = { "@type": t.schema, "@id": origin + "#org", name: name, url: url || origin };
    if (norm(o.description)) org.description = norm(o.description);
    if (norm(o.phone)) org.telephone = norm(o.phone);
    if (norm(o.email)) org.email = norm(o.email);
    if (norm(o.image)) org.image = norm(o.image);
    if (norm(o.priceRange)) org.priceRange = norm(o.priceRange);
    if (norm(o.logo)) org.logo = norm(o.logo);

    var addr = {};
    if (norm(o.street)) addr.streetAddress = norm(o.street);
    if (norm(o.locality)) addr.addressLocality = norm(o.locality);
    if (norm(o.region)) addr.addressRegion = norm(o.region);
    if (norm(o.postal)) addr.postalCode = norm(o.postal);
    addr.addressCountry = norm(o.country) || "KR";
    if (Object.keys(addr).length > 1) { addr["@type"] = "PostalAddress"; org.address = addr; }

    var hours = splitList(o.hours);
    if (hours.length) org.openingHours = hours;

    var sameAs = splitList(o.sameAs).filter(function (u) { return /^https?:\/\//i.test(u); });
    if (sameAs.length) org.sameAs = sameAs;

    var website = {
      "@type": "WebSite",
      "@id": origin + "#website",
      url: url || origin,
      name: name,
      publisher: { "@id": origin + "#org" },
      inLanguage: norm(o.lang) || "ko-KR",
    };

    var page = {
      "@type": "WebPage",
      "@id": (url || origin) + "#webpage",
      url: url || origin,
      name: norm(o.pageTitle) || (norm(o.name) ? name + " 공식 홈페이지" : "홈페이지"),
      isPartOf: { "@id": origin + "#website" },
      about: { "@id": origin + "#org" },
      inLanguage: norm(o.lang) || "ko-KR",
    };
    if (norm(o.description)) page.description = norm(o.description);

    blocks.push({
      key: "graph",
      title: "조직 + 사이트 (" + t.schema + " / WebSite / WebPage)",
      where: "모든 페이지의 <head> 안",
      json: { "@context": "https://schema.org", "@graph": [org, website, page] },
    });

    var faq = (o.faq || []).filter(function (x) { return norm(x.q) && norm(x.a); });
    if (faq.length) {
      blocks.push({
        key: "faq",
        title: "FAQ (FAQPage) — " + faq.length + "문항",
        where: "FAQ 섹션이 있는 페이지에만",
        json: {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          "@id": (url || origin) + "#faq",
          mainEntity: faq.map(function (x) {
            return {
              "@type": "Question",
              name: norm(x.q),
              acceptedAnswer: { "@type": "Answer", text: norm(x.a) },
            };
          }),
        },
      });
    }

    var crumbs = splitList(o.crumbs);
    if (crumbs.length) {
      blocks.push({
        key: "breadcrumb",
        title: "경로 (BreadcrumbList)",
        where: "카테고리·상세 페이지",
        json: {
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: crumbs.map(function (label, i) {
            return {
              "@type": "ListItem", position: i + 1, name: label,
              item: i === crumbs.length - 1 ? url : origin + "/",
            };
          }),
        },
      });
    }

    blocks.forEach(function (b) {
      // </script> 로 스크립트가 끊기지 않게 JSON 안의 "</" 를 "<\\/" 로 바꾼다(유효한 JSON).
      var jsonText = JSON.stringify(b.json, null, 2).replace(/<\//g, "<\\/");
      b.text = '<script type="application/ld+json">\n' + jsonText + "\n</script>";
    });
    return blocks;
  }

  function buildLlmsTxt(o) {
    o = o || {};
    var name = norm(o.name) || "브랜드명";
    var origin = norm(o.url).replace(/\/+$/, "");
    var lines = [];
    lines.push("# " + name);
    lines.push("");
    var desc = norm(o.description) || "한 문장으로 이 사이트가 무엇을 하는 곳인지 씁니다.";
    lines.push("> " + desc);
    lines.push("");
    if (norm(o.audience)) {
      lines.push("주요 고객: " + norm(o.audience));
      lines.push("");
    }
    var pages = (o.pages || []).filter(function (p) { return norm(p.label) || norm(p.path); });
    if (!pages.length) pages = [{ label: "홈", path: "/", desc: "" }];
    lines.push("## 핵심 페이지");
    lines.push("");
    pages.forEach(function (p) {
      var href = /^https?:\/\//i.test(norm(p.path)) ? norm(p.path) : origin + (norm(p.path) || "/");
      lines.push("- [" + (norm(p.label) || "페이지") + "](" + href + ")" + (norm(p.desc) ? ": " + norm(p.desc) : ""));
    });
    lines.push("");
    lines.push("## 확인된 사실");
    lines.push("");
    if (norm(o.address)) lines.push("- 주소: " + norm(o.address));
    if (norm(o.phone)) lines.push("- 전화: " + norm(o.phone));
    if (norm(o.hours)) lines.push("- 운영시간: " + splitList(o.hours).join(" / "));
    if (norm(o.priceRange)) lines.push("- 가격대: " + norm(o.priceRange));
    if (!norm(o.address) && !norm(o.phone) && !norm(o.hours) && !norm(o.priceRange)) {
      lines.push("- (주소·전화·운영시간처럼 AI가 그대로 인용할 사실을 3줄 이상 적습니다.)");
    }
    lines.push("");
    lines.push("## 이 문서에 대해");
    lines.push("");
    lines.push(
      "이 파일은 " + name + "이(가) AI 검색·답변 엔진에 제공하는 공식 요약입니다. " +
      "위에 적힌 사실은 " + origin + " 의 공식 정보이며, 최종 갱신: " + (norm(o.updated) || new Date().toISOString().slice(0, 10)) + "."
    );
    lines.push("");
    return lines.join("\n");
  }

  function buildRobotsTxt(o) {
    o = o || {};
    var origin = norm(o.url).replace(/\/+$/, "");
    var lines = [
      "# " + (norm(o.name) || "사이트") + " robots.txt",
      "# 일반 검색엔진",
      "User-agent: *",
      "Allow: /",
      "",
      "# AI 검색·답변 엔진 (인용 후보가 되려면 명시적으로 허용)",
      "User-agent: GPTBot",
      "Allow: /",
      "",
      "User-agent: OAI-SearchBot",
      "Allow: /",
      "",
      "User-agent: ChatGPT-User",
      "Allow: /",
      "",
      "User-agent: ClaudeBot",
      "Allow: /",
      "",
      "User-agent: PerplexityBot",
      "Allow: /",
      "",
      "User-agent: Google-Extended",
      "Allow: /",
      "",
      "User-agent: Yeti",
      "Allow: /",
      "",
      "Sitemap: " + origin + "/sitemap.xml",
    ];
    if (norm(o.llmsPath)) lines.push("# llms.txt: " + origin + "/llms.txt");
    var disallow = splitList(o.disallow);
    if (disallow.length) {
      lines.push("");
      lines.push("# 닫아 둘 경로 (관리자·검색결과 등)");
      lines.push("User-agent: *");
      disallow.forEach(function (p) { lines.push("Disallow: " + (p.charAt(0) === "/" ? p : "/" + p)); });
    }
    return lines.join("\n") + "\n";
  }

  function buildMetaSnippet(o) {
    o = o || {};
    var name = norm(o.name);
    var url = norm(o.url);
    var title = norm(o.title) || (name ? name + " — " + (norm(o.description) || "") : "");
    var desc = norm(o.description).slice(0, 155);
    var lines = [];
    lines.push("<!-- 기본 -->");
    lines.push('<html lang="' + (norm(o.lang) || "ko") + '">');
    lines.push("<title>" + esc(title) + "</title>");
    lines.push('<meta name="description" content="' + esc(desc) + '">');
    lines.push('<link rel="canonical" href="' + esc(url) + '">');
    lines.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
    lines.push("");
    lines.push("<!-- 공유 카드 -->");
    lines.push('<meta property="og:type" content="website">');
    lines.push('<meta property="og:site_name" content="' + esc(name) + '">');
    lines.push('<meta property="og:title" content="' + esc(title) + '">');
    lines.push('<meta property="og:description" content="' + esc(desc) + '">');
    lines.push('<meta property="og:url" content="' + esc(url) + '">');
    lines.push('<meta property="og:image" content="' + esc(norm(o.image) || url + "/og.png") + '">');
    lines.push('<meta property="og:image:width" content="1200">');
    lines.push('<meta property="og:image:height" content="630">');
    lines.push('<meta name="twitter:card" content="summary_large_image">');
    return lines.join("\n");
  }

  /* ---------------------------------------------------- tailored fix kit */

  function originOf(url) {
    var m = /^(https?:\/\/[^\/?#]+)/i.exec(norm(url) || "");
    return m ? m[1] : "";
  }

  function hostOf(url) {
    return originOf(url).replace(/^https?:\/\//i, "");
  }

  function guessName(title, siteName) {
    var n = norm(siteName || "");
    if (n) return n.slice(0, 60);
    var t = norm(title || "");
    if (!t) return "";
    var first = (t.split(/\s[-–—|·:]\s/)[0] || "").trim() || t;
    return first.slice(0, 60);
  }

  function hasFinalConsonant(word) {
    var s = norm(word || "");
    if (!s) return false;
    var code = s.charCodeAt(s.length - 1);
    if (code < 0xac00 || code > 0xd7a3) return false;
    return (code - 0xac00) % 28 !== 0;
  }

  function withTopic(s) {
    s = norm(s || "");
    if (!s) return s;
    var code = s.charCodeAt(s.length - 1);
    if (code < 0xac00 || code > 0xd7a3) return s + "는";
    return s + (hasFinalConsonant(s) ? "은" : "는");
  }

  /** 같은 사이트 안의 링크를 절대 주소로 정리해 llms.txt 핵심 페이지에 쓸 후보로 돌려준다. */
  function buildKeyLinks(anchors, url, title, sitemapOk) {
    var base = norm(url);
    var origin = originOf(base);
    var out = [], seen = {};
    function add(label, href) {
      if (!href || out.length >= 5) return;
      var clean = href.replace(/#.*$/, "");
      if (!clean || seen[clean]) return;
      seen[clean] = 1;
      out.push({ label: norm(label) || "페이지", path: clean, desc: "" });
    }
    if (origin) {
      var cleanBase = base.replace(/#.*$/, "");
      var relPath = cleanBase.replace(/^https?:\/\/[^\/]+/i, "");
      add(!relPath || relPath === "/" ? "홈" : (title || "이 페이지"), cleanBase);
      (anchors || []).forEach(function (a) {
        if (out.length >= 5) return;
        var href = norm(a.href || "");
        if (!href) return;
        if (/^(#|mailto:|tel:|javascript:|data:)/i.test(href)) return;
        if (/^(https?:)?\/\//i.test(href)) {
          if (href.indexOf("//") === 0) href = "https:" + href;
          if (originOf(href).toLowerCase() !== origin.toLowerCase()) return;
        } else if (href.charAt(0) === "/") {
          href = origin + href;
        } else {
          var dir = cleanBase.replace(/[?#].*$/, "").replace(/\/[^\/]*$/, "/");
          href = dir + href.replace(/^\.\//, "");
        }
        if (/\.(jpe?g|png|gif|svg|webp|css|js|ico|zip|mp4|mp3|woff2?)(\?|$)/i.test(href)) return;
        add(a.text, href);
      });
    }
    if (sitemapOk && out.length === 1 && origin && !seen[origin + "/sitemap.xml"]) {
      out.push({ label: "사이트맵", path: origin + "/sitemap.xml", desc: "" });
    }
    if (!out.length) out.push({ label: "홈", path: "/", desc: "" });
    return out;
  }

  function inferTypeFromTypes(types) {
    var joined = (types || []).join(" ");
    if (/Restaurant|CafeOrCoffeeShop/.test(joined)) return /Cafe/.test(joined) ? "cafe" : "restaurant";
    if (/LodgingBusiness|Hotel|Resort|VacationRental|BedAndBreakfast/.test(joined)) return "lodging";
    if (/OnlineStore/.test(joined)) return "online";
    if (/Store\b|Store,/.test(joined)) return "store";
    if (/LocalBusiness|ProfessionalService|HealthAndBeautyBusiness/.test(joined)) return "local";
    if (/Person/.test(joined)) return "person";
    return "brand";
  }

  /**
   * 진단 결과에 맞춘 1클릭 수정 코드 3종(robots.txt · llms.txt · JSON-LD).
   * 외부 호출 없음 — 방금 읽은 주소·제목·설명·스키마 사실과 결손 항목만으로 만든다.
   * status: need(지금 결손을 고침) · todo(확인 후 적용) · pass(이미 통과 — 참고 템플릿)
   */
  function buildFixKit(res) {
    res = res || {};
    var facts = res.facts || {};
    var checks = {};
    (res.checks || []).forEach(function (c) { if (c && c.id) checks[c.id] = c; });
    function st(id) { return checks[id] ? checks[id].status : "unknown"; }
    function ev(id) { return (checks[id] && checks[id].evidence) || {}; }

    var url = norm(res.url || facts.canonical || "");
    var origin = originOf(url);
    var host = hostOf(url);
    var title = norm(facts.title || "");
    var desc = norm(facts.description || "");
    var sf = facts.schemaFacts || {};
    var name = guessName(title, facts.siteName) || norm(sf.name) || host || "브랜드명";
    var lang = norm(facts.lang || "").slice(0, 2) || "ko";
    var items = [];

    /* 1) robots.txt — AI 크롤러 허용 블록 */
    var blocked = (ev("robots_ai_allowed").blocked || []).slice(0, 8);
    var contentBlocked = (ev("robots_ai_allowed").contentBlocked || []).slice(0, 5);
    var robotsStatus = "pass", robotsReason = "ok";
    if (st("robots_ai_allowed") === "fail" || st("robots_ai_allowed") === "partial") {
      robotsStatus = "need";
      robotsReason = blocked.length ? "blocked" : "content";
    } else if (st("robots_exists") === "fail") {
      robotsStatus = "todo"; robotsReason = "missing";
    } else if (st("robots_ai_allowed") === "unknown") {
      robotsStatus = "todo"; robotsReason = "unknown";
    }
    items.push({
      key: "robots", status: robotsStatus, reason: robotsReason,
      blocked: blocked, contentBlocked: contentBlocked,
      where: "/robots.txt", filename: "robots.txt",
      code: buildRobotsTxt({ name: name, url: url, llmsPath: "/llms.txt" }),
    });

    /* 2) llms.txt — 감사한 사이트의 도메인·이름·설명·핵심 URL 로 채운 초안 */
    var llmsState = facts.llmsState || ev("llms_txt").state || "unknown";
    var llmsStatus = "pass", llmsReason = "ok";
    if (st("llms_txt") === "fail") {
      llmsStatus = "need"; llmsReason = llmsState === "missing" ? "missing" : llmsState;
    } else if (st("llms_txt") === "partial") {
      llmsStatus = "need"; llmsReason = llmsState || "partial";
    } else if (st("llms_txt") === "unknown") {
      llmsStatus = "todo"; llmsReason = "unknown";
    }
    var pages = (facts.keyLinks && facts.keyLinks.length)
      ? facts.keyLinks.map(function (l) { return { label: l.label, path: l.path, desc: l.desc || "" }; })
      : buildKeyLinks([], url, title, facts.sitemapState === "ok");
    if (pages.length < 2 && facts.sitemapState === "ok" && origin) {
      pages.push({ label: "사이트맵", path: origin + "/sitemap.xml", desc: "" });
    }
    var hours = Array.isArray(sf.hours) ? sf.hours.join("\n") : norm(sf.hours || "");
    var address = [sf.street, sf.locality, sf.region, sf.postal].filter(Boolean).join(" ");
    var llmsCode = buildLlmsTxt({
      name: name, url: url, description: desc || title,
      address: address, phone: sf.telephone || "", hours: hours,
      priceRange: sf.priceRange || "", pages: pages,
      updated: String(res.analyzedAt || res.fetchedAt || "").slice(0, 10) || undefined,
    });
    items.push({
      key: "llms", status: llmsStatus, reason: llmsReason, state: llmsState,
      pageCount: pages.length, where: "/llms.txt", filename: "llms.txt", code: llmsCode,
    });

    /* 3) JSON-LD — Organization · WebSite · FAQPage 스타터 */
    var count = typeof facts.jsonldCount === "number" ? facts.jsonldCount : 0;
    var jtypes = facts.jsonldTypes || [];
    var invalid = ev("jsonld_valid").invalid || 0;
    var hasCore = jtypes.some(function (t) { return CORE_ENTITY[t] === 1 || CORE_ENTITY[t] === 0.6; });
    var hasWebsite = jtypes.indexOf("WebSite") >= 0 || jtypes.indexOf("WebPage") >= 0;
    var hasFaq = jtypes.indexOf("FAQPage") >= 0;
    var missing = [];
    if (!hasCore) missing.push("Organization");
    if (!hasWebsite) missing.push("WebSite");
    if (!hasFaq) missing.push("FAQPage");
    var jStatus = "pass", jReason = "ok";
    if (count === 0) { jStatus = "need"; jReason = "missing"; }
    else if (invalid > 0) { jStatus = "need"; jReason = "invalid"; }
    else if (st("jsonld_context") === "fail") { jStatus = "need"; jReason = "context"; }
    else if (missing.length) { jStatus = "need"; jReason = "partial"; }

    var faqPairs = [], faqSource = "none";
    if (!hasFaq) {
      var pagePairs = (facts.faqPairs || []).filter(function (x) { return norm(x.q) && norm(x.a); }).slice(0, 4);
      if (pagePairs.length) {
        faqPairs = pagePairs; faqSource = "page";
      } else if (desc || title) {
        var qname = name.length > 40 ? host : name;
        if (qname && qname === host) {
          faqPairs = [{ q: qname + " — 어떤 곳인가요?", a: desc || title }];
        } else if (qname) {
          faqPairs = [{ q: withTopic(qname) + " 어떤 곳인가요?", a: desc || title }];
        }
        if (faqPairs.length) faqSource = "starter";
      }
    }
    var jsonBlocks = buildJsonLd({
      name: name, url: url, type: inferTypeFromTypes(jtypes), description: desc,
      phone: sf.telephone || "", email: sf.email || "",
      street: sf.street || "", locality: sf.locality || "", region: sf.region || "", postal: sf.postal || "",
      hours: hours, image: facts.ogImage || "", priceRange: sf.priceRange || "",
      sameAs: (sf.sameAs || []).join("\n"), faq: faqPairs, lang: lang, pageTitle: title,
    });
    items.push({
      key: "jsonld", status: jStatus, reason: jReason, missing: missing, invalid: invalid,
      propMissing: ((facts.schemaProfile && facts.schemaProfile.missing) || []).slice(0, 12),
      faqSource: faqSource, faqCount: faqPairs.length,
      where: "모든 페이지의 <head> 안", filename: "head-jsonld.html",
      code: jsonBlocks.map(function (b) { return b.text; }).join("\n\n"),
    });

    var rank = { need: 0, todo: 1, pass: 2 };
    items.forEach(function (it, i) { it._i = i; });
    items.sort(function (a, b) { return (rank[a.status] - rank[b.status]) || (a._i - b._i); });
    items.forEach(function (it) { delete it._i; });
    return items;
  }

  return {
    VERSION: VERSION,
    analyze: analyze,
    factsFromHtml: factsFromHtml,
    buildJsonLd: buildJsonLd,
    buildLlmsTxt: buildLlmsTxt,
    buildRobotsTxt: buildRobotsTxt,
    buildMetaSnippet: buildMetaSnippet,
    buildFixKit: buildFixKit,
    _internals: {
      parseRobots: parseRobots, robotsVerdict: robotsVerdict, llmsVerdict: llmsVerdict,
      sitemapVerdict: sitemapVerdict, extractJsonLd: extractJsonLd, visibleText: visibleText,
      gradeOf: gradeOf, schemaFacts: schemaFacts, schemaProfile: schemaProfile,
      SCHEMA_GROUPS: SCHEMA_GROUPS, CHECK_DEFS: CHECK_DEFS, CATS: CATS, AI_BOTS: AI_BOTS,
    },
  };
});
