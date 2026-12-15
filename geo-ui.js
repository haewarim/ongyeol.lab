/* ============================================================================
 * geo-ui.js — 온결랩 GEO/AEO 셀프 진단 화면
 * 계산은 geo-analyzer.js, 문구는 geo-i18n.js. 여기서는 그리기·입출력만 한다.
 * mount(win, doc) 로 화면에 붙는다. (테스트에서는 가짜 DOM을 넘긴다)
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.GeoUI = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // UMD 바깥 인자(root)는 factory 안에서 보이지 않으므로 전역을 직접 잡는다.
  var G = typeof globalThis !== "undefined" ? globalThis : {};

  var state = {
    lang: "ko",
    mode: "url",
    result: null,
    meta: { via: "", url: "", fetchedAt: "" },
    gen: {},
    pages: [],
    faq: [],
    backend: false,
  };

  var doc = null, win = null;

  /* ------------------------------------------------------------ tiny utils */

  function $(id) {
    if (!doc) return null;
    try { return doc.getElementById(id); } catch (e) { return null; }
  }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function dict() { return (G.GEOI18N || { ko: {}, en: {} }).get(state.lang); }
  function t(key, vars) {
    var d = dict(), cur = d;
    String(key).split(".").forEach(function (k) {
      cur = cur && cur[k] !== undefined ? cur[k] : undefined;
    });
    if (cur === undefined) return key;
    var out = typeof cur === "string" ? cur : key;
    if (vars) Object.keys(vars).forEach(function (k) {
      out = out.split("{" + k + "}").join(String(vars[k]));
    });
    return out;
  }
  function checkText(id, idx) {
    var d = dict();
    var c = d.checks && d.checks[id];
    return c ? c[idx] : ["", "", ""];
  }
  function setHtml(el, html) { if (el) el.innerHTML = html; }
  function show(el, yes) { if (el) el.hidden = !yes; }

  function effortLabel(eff) {
    if (eff === "twoweek") return t("ui.effortTwoWeek");
    if (eff === "month") return t("ui.effortMonth");
    return t("ui.effortWeek");
  }

  function llmsLabel(s) {
    var map = { good: "ui.llmsGood", partial: "ui.llmsPartial", generic: "ui.llmsGeneric", thin: "ui.llmsThin", missing: "ui.llmsMissing" };
    return map[s] ? t(map[s]) : t("ui.unknownShort");
  }
  function sitemapLabel(s) {
    var map = { ok: "ui.smOk", missing: "ui.smMissing", html: "ui.smHtml", odd: "ui.smOdd" };
    return map[s] ? t(map[s]) : t("ui.unknownShort");
  }

  /* -------------------------------------------------------------- evidence */

  function evidenceText(c) {
    var e = c.evidence || {};
    switch (c.id) {
      case "title": return (e.len || 0) + "자 · " + (e.value ? "“" + e.value + "”" : t("ui.none"));
      case "description": return (e.len || 0) + "자" + (e.value ? " · “" + e.value + "”" : "");
      case "robots_ai_allowed":
        if (e.blocked && e.blocked.length) return "차단: " + e.blocked.join(", ");
        if (e.contentBlocked && e.contentBlocked.length) return "색인 막힌 경로: " + e.contentBlocked.join(", ");
        return e.note || "차단 없음";
      case "robots_exists": return e.groups != null ? "규칙 " + e.groups + "묶음 · sitemap " + (e.sitemaps || 0) + "건" : "";
      case "llms_txt": return llmsLabel(e.state) + (e.length ? " · " + e.length + "자 · 링크 " + e.links : "");
      case "sitemap": return sitemapLabel(e.state) + (e.count ? " · URL " + e.count : "");
      case "jsonld_present": return (e.count || 0) + "블록";
      case "jsonld_valid": return e.invalid ? "오류 " + e.invalid + "개" : "오류 없음";
      case "schema_core_entity":
      case "schema_page_types": return (e.types || e.found || []).join(", ") || t("ui.none");
      case "schema_contact_facts": return (e.facts || []).join(", ");
      case "h1": return (e.count || 0) + "개" + (e.value ? " · “" + e.value + "”" : "");
      case "h2_structure": return (e.count || 0) + "개";
      case "text_length": return (e.chars || 0).toLocaleString() + "자";
      case "faq": return e.schema ? "FAQPage 스키마" : "";
      case "qa_headings": return (e.count || 0) + "개";
      case "lists_tables": return (e.ul ? "목록 " : "") + (e.table ? "표 " : "") + (e.details || e.dl ? "정의목록 " : "");
      case "lang": case "canonical": case "og_image": case "twitter_card": case "viewport":
        return e.value ? String(e.value).slice(0, 90) : "";
      case "verification": return (e.engines || []).join(", ") || t("ui.none");
      case "analytics": return (e.found || []).join(", ");
      case "contact_link": return "링크 " + (e.link ? "O" : "X") + " · 스키마 " + (e.schema ? "O" : "X");
      case "date_signals": return [e.published, e.modified].filter(Boolean).join(" / ");
      default: return "";
    }
  }

  /* ---------------------------------------------------------------- summary */

  function summaryLine(res) {
    var g = res.grade;
    var topId = res.topFixes.length ? res.topFixes[0].id : "";
    return t("summaryTpl." + g, {
      name: res.facts.title || res.url || "이 사이트",
      top: topId ? checkText(topId, 0) : "-",
    });
  }

  /* ------------------------------------------------------------ score block */

  function scoreBlock(res) {
    var d = dict();
    var score = res.score;
    var grade = res.grade;
    var catRows = Object.keys(d.cats).map(function (k) {
      var c = res.categories[k];
      var pct = c.score == null ? 0 : c.score;
      var cls = pct < 40 ? "bad" : pct < 70 ? "low" : "";
      return '<div class="cat ' + cls + '"><span class="nm">' + esc(d.cats[k][0]) + '</span>' +
        '<span class="bar"><i style="width:' + pct + '%"></i></span>' +
        '<span class="pc">' + (c.score == null ? "–" : pct) + '</span></div>';
    }).join("");

    var m = t("ui.measured", { m: Math.round(res.measuredMax), u: res.unknownCount });
    return '<div class="scoregrid">' +
      '<div>' +
        '<span class="stack">' + esc(t("ui.score")) + '</span>' +
        '<div class="bigscore"><span class="n">' + score + '</span><span class="of">/100</span>' +
        '<span class="grade g' + grade + '">' + grade + '</span></div>' +
        '<p class="gdesc">' + esc(d.grades[grade] || "") + '</p>' +
      '</div>' +
      '<div class="cats">' + catRows + '</div>' +
      '</div>' +
      '<div class="pills">' +
        '<span class="p"><b>' + res.counts.pass + '</b>' + esc(t("ui.countsPass")) + '</span>' +
        '<span class="pa"><b>' + res.counts.partial + '</b>' + esc(t("ui.countsPartial")) + '</span>' +
        '<span class="f"><b>' + res.counts.fail + '</b>' + esc(t("ui.countsFail")) + '</span>' +
        '<span class="u"><b>' + res.counts.unknown + '</b>' + esc(t("ui.countsUnknown")) + '</span>' +
      '</div>' +
      '<p class="note">' + esc(m) + '</p>';
  }

  function fixesBlock(res) {
    if (!res.topFixes.length) {
      return '<h3 class="sec"><span class="n">01</span>' + esc(t("ui.topFixes")) + '</h3>' +
        '<p class="lead">' + esc(t("ui.noFixes")) + '</p>';
    }
    var items = res.topFixes.map(function (f, i) {
      var ct = checkText(f.id, 0), ca = checkText(f.id, 2);
      return '<div class="fix"><div class="n">0' + (i + 1) + '</div>' +
        '<div class="t">' + esc(ct) + '</div>' +
        '<div class="a">' + esc(ca) + '</div>' +
        '<div class="e">' + esc(t("ui.impact")) + ' +' + f.impact + ' · ' + esc(effortLabel(f.effort)) + '</div></div>';
    }).join("");
    return '<h3 class="sec"><span class="n">01</span>' + esc(t("ui.topFixes")) + '</h3>' +
      '<div class="fixes">' + items + '</div>';
  }

  function checklistBlock(res) {
    var d = dict();
    var byCat = {};
    res.checks.forEach(function (c) { (byCat[c.cat] = byCat[c.cat] || []).push(c); });
    var rows = "";
    Object.keys(d.cats).forEach(function (k) {
      rows += '<tr class="catrow"><td colspan="4">' + esc(d.cats[k][0]) + ' — ' + esc(d.cats[k][1]) + '</td></tr>';
      (byCat[k] || []).forEach(function (c) {
        var ev = evidenceText(c);
        rows += '<tr class="chk">' +
          '<td class="st"><span class="pill ' + c.status + '">' + esc(t("status." + c.status)) + '</span></td>' +
          '<td><div class="ttl">' + esc(checkText(c.id, 0)) + '</div>' +
            (c.status !== "pass" ? '<div class="act">' + esc(checkText(c.id, 2)) + '</div>' : '') +
            (ev ? '<div class="ev">' + esc(ev) + '</div>' : '') +
          '</td>' +
          '<td class="w">' + (c.status === "unknown" ? "–" : "+" + c.earned) + '</td>' +
        '</tr>';
      });
    });
    return '<h3 class="sec"><span class="n">02</span>' + esc(t("ui.checklist")) + '</h3>' +
      '<table class="chk"><thead><tr><th></th><th></th><th style="text-align:right">' +
      esc(state.lang === "en" ? "pts" : "점") + '</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function factsBlock(res) {
    var f = res.facts;
    var items = [
      [t("ui.fTitle"), f.title],
      [t("ui.fDesc"), f.description],
      [t("ui.fLang"), f.lang],
      [t("ui.fCanonical"), f.canonical],
      [t("ui.fJsonld"), f.jsonldCount + (f.jsonldTypes.length ? " · " + f.jsonldTypes.slice(0, 6).join(", ") : "")],
      [t("ui.fH1"), f.h1[0] || ""],
      [t("ui.fText"), f.textLength.toLocaleString() + (state.lang === "en" ? " chars" : "자")],
      [t("ui.fRobots"), (f.robotsBlocked || []).length ? f.robotsBlocked.join(", ") : t("ui.none")],
      [t("ui.fLlms"), f.llmsState === "unknown" ? t("ui.unknownShort") : llmsLabel(f.llmsState)],
      [t("ui.fSitemap"), f.sitemapState === "unknown" ? t("ui.unknownShort") : sitemapLabel(f.sitemapState)],
      [t("ui.fAnalytics"), (f.analytics || []).join(", ") || t("ui.none")],
    ];
    return '<h3 class="sec"><span class="n">03</span>' + esc(t("ui.factTitle")) + '</h3>' +
      '<div class="facts">' + items.map(function (it) {
        return '<div class="fact"><div class="k">' + esc(it[0]) + '</div><div class="v">' +
          esc(it[1] || t("ui.none")) + '</div></div>';
      }).join("") + '</div>';
  }

  /* ------------------------------------------------------------ generators */

  var TYPE_OPTIONS = [
    ["brand", "gen.typeBrand"], ["store", "gen.typeStore"], ["online", "gen.typeOnline"],
    ["local", "gen.typeLocal"], ["restaurant", "gen.typeRestaurant"], ["cafe", "gen.typeCafe"],
    ["lodging", "gen.typeLodging"], ["service", "gen.typeService"], ["beauty", "gen.typeBeauty"],
    ["person", "gen.typePerson"],
  ];

  function genField(id, label, value, opts) {
    opts = opts || {};
    if (opts.textarea) {
      return '<div class="' + (opts.wide ? "wide" : "") + '"><label for="' + id + '">' + esc(label) +
        '</label><textarea id="' + id + '" rows="' + (opts.rows || 2) + '" data-g="' + id.replace(/^gen-/, "") +
        '">' + esc(value) + '</textarea></div>';
    }
    return '<div class="' + (opts.wide ? "wide" : "") + '"><label for="' + id + '">' + esc(label) +
      '</label><input id="' + id + '" type="text" data-g="' + id.replace(/^gen-/, "") + '" value="' + esc(value) + '"></div>';
  }

  function generatorForm(res) {
    var g = state.gen;
    var typeOpts = TYPE_OPTIONS.map(function (o) {
      return '<option value="' + o[0] + '"' + (g.type === o[0] ? " selected" : "") + '>' + esc(t(o[1])) + '</option>';
    }).join("");
    var faqRows = state.faq.map(function (q, i) {
      return '<div class="faqrow"><input type="text" data-faq="q" data-i="' + i + '" value="' + esc(q.q) +
        '" placeholder="' + esc(t("gen.faqQ")) + '"><input type="text" data-faq="a" data-i="' + i +
        '" value="' + esc(q.a) + '" placeholder="' + esc(t("gen.faqA")) + '">' +
        '<button type="button" class="del-faq" data-i="' + i + '" aria-label="remove">×</button></div>';
    }).join("");

    return '<div class="gform" id="gen-form">' +
      genField("gen-name", t("gen.name"), g.name) +
      genField("gen-url", t("gen.url"), g.url) +
      '<div><label for="gen-type">' + esc(t("gen.type")) + '</label>' +
        '<select id="gen-type" data-g="type" style="width:100%;padding:8px 9px;border:1px solid var(--rule);border-radius:4px;font:inherit;font-size:12.5px;background:#fff">' + typeOpts + '</select></div>' +
      genField("gen-desc", t("gen.description"), g.description, { wide: true, textarea: true, rows: 2 }) +
      genField("gen-phone", t("gen.phone"), g.phone) +
      genField("gen-email", t("gen.email"), g.email) +
      genField("gen-price", t("gen.priceRange"), g.priceRange) +
      genField("gen-street", t("gen.street"), g.street) +
      genField("gen-locality", t("gen.locality"), g.locality) +
      genField("gen-region", t("gen.region"), g.region) +
      genField("gen-postal", t("gen.postal"), g.postal) +
      genField("gen-hours", t("gen.hours"), g.hours, { textarea: true, rows: 2 }) +
      genField("gen-image", t("gen.image"), g.image, { wide: true }) +
      genField("gen-sameas", t("gen.sameAs"), g.sameAs, { textarea: true, rows: 2, wide: true }) +
      '<div class="wide"><label>' + esc(t("gen.faqQ")) + ' / ' + esc(t("gen.faqA")) + '</label>' +
        faqRows + '<button type="button" id="add-faq" class="ghost" style="margin-top:4px">' + esc(t("gen.addFaq")) + '</button></div>' +
      genField("gen-pages", t("gen.pagesLabel"), g.pagesText, { textarea: true, rows: 3, wide: true }) +
      '</div>';
  }

  function codeBox(title, where, text, extraClass) {
    return '<div class="code ' + (extraClass || "") + '"><div class="hd">' +
      '<span class="lbl">' + esc(title) + (where ? ' <span class="where">· ' + esc(where) + '</span>' : '') + '</span>' +
      '<button type="button" class="copy" data-copy="1">' + esc(t("ui.copy")) + '</button></div>' +
      '<pre>' + esc(text) + '</pre></div>';
  }

  function genSources(res) {
    var g = state.gen;
    var geo = G.GeoAudit;
    var jsonld = geo.buildJsonLd({
      name: g.name, url: g.url, type: g.type, description: g.description,
      phone: g.phone, email: g.email, street: g.street, locality: g.locality,
      region: g.region, postal: g.postal, hours: g.hours, image: g.image,
      priceRange: g.priceRange, sameAs: g.sameAs, faq: state.faq, lang: g.lang,
      pageTitle: res.facts.title,
    });
    var llms = geo.buildLlmsTxt({
      name: g.name, url: g.url, description: g.description,
      address: [g.street, g.locality, g.region, g.postal].filter(Boolean).join(" "),
      phone: g.phone, hours: g.hours, priceRange: g.priceRange, audience: g.audience,
      pages: parsePages(g.pagesText, g.url),
    });
    var robots = geo.buildRobotsTxt({ name: g.name, url: g.url, llmsPath: "/llms.txt" });
    var meta = geo.buildMetaSnippet({
      name: g.name, url: g.url, title: res.facts.title || g.name, description: g.description || res.facts.description,
      image: g.image, lang: g.lang || "ko",
    });
    return { jsonld: jsonld, llms: llms, robots: robots, meta: meta };
  }

  function parsePages(text, origin) {
    return String(text || "").split(/\r?\n/).map(function (line) {
      var s = line.trim();
      if (!s) return null;
      var label = s, path = "", desc = "";
      var m = /^(.+?)\s*[|｜]\s*(\S+)(?:\s*[|｜]\s*(.+))?$/.exec(s);
      if (m) { label = m[1].trim(); path = m[2].trim(); desc = (m[3] || "").trim(); }
      else { path = s; label = s; }
      if (!/^https?:\/\//i.test(path)) path = origin + (path.charAt(0) === "/" ? path : "/" + path);
      return { label: label, path: path, desc: desc };
    }).filter(Boolean);
  }

  function generatorsBlock(res) {
    if (!res) return '<h3 class="sec"><span class="n">04</span>' + esc(t("ui.generators")) +
      '</h3><p class="lead">' + esc(t("ui.genEmpty")) + '</p>';
    var src = genSources(res);
    var tabs = [
      ["jsonld", t("ui.tabJsonld")], ["llms", t("ui.tabLlms")],
      ["robots", t("ui.tabRobots")], ["meta", t("ui.tabMeta")],
    ];
    var tabBtns = tabs.map(function (x, i) {
      return '<button type="button" class="gtab' + (i === 0 ? " on" : "") + '" data-gtab="' + x[0] + '">' + esc(x[1]) + '</button>';
    }).join("");

    var jsonld = src.jsonld.map(function (b) { return codeBox(b.title, b.where, b.text); }).join("");
    var body =
      '<div class="gbody" data-gbody="jsonld">' + jsonld + '<p class="note">' + esc(t("gen.jsonldNote")) + '</p></div>' +
      '<div class="gbody" data-gbody="llms" hidden>' + codeBox("llms.txt", "/llms.txt", src.llms) +
        '<p class="note">' + esc(t("gen.llmsNote")) + '</p></div>' +
      '<div class="gbody" data-gbody="robots" hidden>' + codeBox("robots.txt", "/robots.txt", src.robots) +
        '<p class="note">' + esc(t("gen.robotsNote")) + '</p></div>' +
      '<div class="gbody" data-gbody="meta" hidden>' + codeBox("<head> 블록", "", src.meta) +
        '<p class="note">' + esc(t("gen.metaNote")) + '</p></div>';

    return '<h3 class="sec"><span class="n">04</span>' + esc(t("ui.generators")) + '</h3>' +
      '<p class="lead">' + esc(t("ui.generatorsSub", { name: "" })) + '</p>' +
      generatorForm(res) +
      '<div class="gtabs">' + tabBtns + '</div>' + body;
  }

  /* -------------------------------------------------------------- assembly */

  function renderResult() {
    var res = state.result;
    var el = $("result");
    if (!el || !res) return;
    var viaMap = { server: "ui.modeServer", paste: "ui.modePaste", file: "ui.modeFile" };
    var head =
      '<div class="rhead"><div><h2>' + esc(res.url || t("meta.title")) + '</h2>' +
      '<div class="meta">' + esc(t("ui.fetchedVia", { mode: t(viaMap[state.meta.via] || "ui.modePaste") })) +
      (state.meta.fetchedAt ? " · " + esc(state.meta.fetchedAt) : "") + '</div></div></div>';

    var summary = '<p class="lead" style="margin-top:12px;font-size:13.5px;color:var(--ink)">' + esc(summaryLine(res)) + '</p>';
    var disclaim = '<div class="disclaim"><b>' + esc(t("ui.disclaimerTitle")) + '</b><p>' + esc(t("ui.disclaimer")) + '</p></div>';
    var next = '<div class="next"><b>' + esc(t("ui.nextStepTitle")) + '</b><p>' + esc(t("ui.nextStepBody")) + '</p></div>';
    var actions = '<div class="actions">' +
      '<button type="button" id="print-btn" class="primary">' + esc(t("ui.print")) + '</button>' +
      '<button type="button" id="save-html" class="ghost">' + esc(t("ui.saveHtml")) + '</button>' +
      '<button type="button" id="save-json" class="ghost">' + esc(t("ui.saveJson")) + '</button>' +
      '<button type="button" id="reset-btn" class="ghost">' + esc(t("ui.reset")) + '</button>' +
      '</div>';

    el.innerHTML = head + scoreBlock(res) + summary +
      fixesBlock(res) + checklistBlock(res) + factsBlock(res) + generatorsBlock(res) +
      disclaim + next + actions;
    show(el, true);
    wireResult();
  }

  /* ------------------------------------------------------------- gen state */

  function inferType(facts) {
    var types = (facts.jsonldTypes || []).join(" ");
    if (/Restaurant|CafeOrCoffeeShop/.test(types)) return /Cafe/.test(types) ? "cafe" : "restaurant";
    if (/LodgingBusiness|Hotel|Resort|VacationRental|BedAndBreakfast/.test(types)) return "lodging";
    if (/OnlineStore/.test(types)) return "online";
    if (/Store\b|Store,/.test(types)) return "store";
    if (/LocalBusiness|ProfessionalService/.test(types)) return "local";
    if (/Person/.test(types)) return "person";
    return "brand";
  }

  function seedGen(res) {
    var f = res.facts;
    var sf = f.schemaFacts || {};
    var title = f.title || "";
    var guessName = sf.name || f.siteName ||
      (title.split(/\s[-–—|·:]\s/)[0] || "").trim();
    state.gen = {
      name: guessName.slice(0, 60),
      url: res.url || f.canonical || "",
      type: inferType(f),
      description: (f.description || "").slice(0, 200),
      phone: sf.telephone || "",
      email: sf.email || "",
      street: sf.street || "",
      locality: sf.locality || "",
      region: sf.region || "",
      postal: sf.postal || "",
      hours: (sf.hours || []).join("\n"),
      image: f.ogImage || "",
      priceRange: sf.priceRange || "",
      sameAs: (sf.sameAs || []).join("\n"),
      pagesText: "",
      audience: "",
      lang: (f.lang || "ko").slice(0, 2),
    };
    state.faq = [{ q: "", a: "" }];
  }

  function readGenForm() {
    if (!doc || !doc.querySelectorAll) return;
    var els;
    try { els = doc.querySelectorAll("[data-g]"); } catch (e) { return; }
    Array.prototype.forEach.call(els, function (el) {
      var k = el.getAttribute("data-g");
      if (k) state.gen[k] = el.value;
    });
    var fq;
    try { fq = doc.querySelectorAll("[data-faq]"); } catch (e) { return; }
    var list = [];
    Array.prototype.forEach.call(fq, function (el) {
      var i = parseInt(el.getAttribute("data-i"), 10) || 0;
      list[i] = list[i] || { q: "", a: "" };
      list[i][el.getAttribute("data-faq")] = el.value;
    });
    state.faq = list.filter(Boolean);
    if (!state.faq.length) state.faq = [{ q: "", a: "" }];
  }

  function refreshGen() {
    if (!state.result) return;
    var host = $("gen-form");
    if (!host) return;
    var src = genSources(state.result);
    var map = { jsonld: src.jsonld.map(function (b) { return codeBox(b.title, b.where, b.text); }).join(""), llms: codeBox("llms.txt", "/llms.txt", src.llms), robots: codeBox("robots.txt", "/robots.txt", src.robots), meta: codeBox("<head> 블록", "", src.meta) };
    Object.keys(map).forEach(function (k) {
      var target = doc.querySelector && doc.querySelector('[data-gbody="' + k + '"]');
      if (target) target.innerHTML = map[k];
    });
    wireCopy();
  }

  /* --------------------------------------------------------------- wire up */

  function copyText(text, btn) {
    function done() {
      if (!btn) return;
      var old = btn.textContent;
      btn.textContent = t("ui.copied");
      btn.classList.add("done");
      setTimeout(function () { btn.textContent = old; btn.classList.remove("done"); }, 1400);
    }
    try {
      if (win.navigator && win.navigator.clipboard && win.navigator.clipboard.writeText) {
        win.navigator.clipboard.writeText(text).then(done, fallback);
        return;
      }
    } catch (e) { /* fall through */ }
    fallback();

    function fallback() {
      try {
        var ta = doc.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        doc.body.appendChild(ta);
        ta.select();
        doc.execCommand("copy");
        doc.body.removeChild(ta);
        done();
      } catch (e) { /* 복사 실패는 조용히 넘긴다 */ }
    }
  }

  function wireCopy() {
    if (!doc || !doc.querySelectorAll) return;
    var btns;
    try { btns = doc.querySelectorAll(".copy"); } catch (e) { return; }
    Array.prototype.forEach.call(btns, function (btn) {
      if (btn.__wired) return;
      btn.__wired = true;
      btn.addEventListener("click", function () {
        var box = btn.closest ? btn.closest(".code") : null;
        var pre = box ? box.querySelector("pre") : null;
        if (pre) copyText(pre.textContent, btn);
      });
    });
  }

  function wireResult() {
    wireCopy();
    var gform = $("gen-form");
    if (gform && doc.getElementById) {
      var deb;
      var onChange = function () { readGenForm(); clearTimeout(deb); deb = setTimeout(refreshGen, 220); };
      Array.prototype.forEach.call(gform.querySelectorAll ? gform.querySelectorAll("input,textarea,select") : [], function (el) {
        if (el.__wired) return;
        el.__wired = true;
        el.addEventListener("input", onChange);
        el.addEventListener("change", onChange);
      });
    }
    var addFaq = $("add-faq");
    if (addFaq && !addFaq.__wired) {
      addFaq.__wired = true;
      addFaq.addEventListener("click", function () {
        readGenForm();
        state.faq.push({ q: "", a: "" });
        renderResult();
      });
    }
    if (doc.querySelectorAll && gform) {
      Array.prototype.forEach.call(gform.querySelectorAll(".del-faq") || [], function (btn) {
        if (btn.__wired) return;
        btn.__wired = true;
        btn.addEventListener("click", function () {
          readGenForm();
          var i = parseInt(btn.getAttribute("data-i"), 10) || 0;
          state.faq.splice(i, 1);
          if (!state.faq.length) state.faq = [{ q: "", a: "" }];
          renderResult();
        });
      });
    }
    var gtabBtns = doc.querySelectorAll ? doc.querySelectorAll(".gtab") : [];
    Array.prototype.forEach.call(gtabBtns, function (btn) {
      if (btn.__wired) return;
      btn.__wired = true;
      btn.addEventListener("click", function () {
        var key = btn.getAttribute("data-gtab");
        Array.prototype.forEach.call(doc.querySelectorAll(".gtab"), function (b) { b.classList.remove("on"); });
        btn.classList.add("on");
        Array.prototype.forEach.call(doc.querySelectorAll("[data-gbody]"), function (b) {
          b.hidden = b.getAttribute("data-gbody") !== key;
        });
      });
    });

    var p = $("print-btn"); if (p && !p.__wired) { p.__wired = true; p.addEventListener("click", doPrint); }
    var sh = $("save-html"); if (sh && !sh.__wired) { sh.__wired = true; sh.addEventListener("click", function () { saveFile(reportHtml(), "geoaudit-report.html", "text/html"); }); }
    var sj = $("save-json"); if (sj && !sj.__wired) { sj.__wired = true; sj.addEventListener("click", function () { saveFile(JSON.stringify(state.result, null, 2), "geoaudit.json", "application/json"); }); }
    var rb = $("reset-btn"); if (rb && !rb.__wired) { rb.__wired = true; rb.addEventListener("click", resetAll); }
  }

  function doPrint() { try { win.print(); } catch (e) { /* 무시 */ } }

  function saveFile(text, name, mime) {
    try {
      var blob = new win.Blob([text], { type: (mime || "text/plain") + ";charset=utf-8" });
      var url = win.URL.createObjectURL(blob);
      var a = doc.createElement("a");
      a.href = url;
      a.download = name;
      doc.body.appendChild(a);
      a.click();
      setTimeout(function () { doc.body.removeChild(a); win.URL.revokeObjectURL(url); }, 300);
    } catch (e) {
      try { win.open("data:" + (mime || "text/plain") + ";charset=utf-8," + encodeURIComponent(text)); } catch (e2) { /* 무시 */ }
    }
  }

  /* ------------------------------------------------------------ the report */

  function reportHtml() {
    var res = state.result, d = dict();
    if (!res) return "";
    var src = genSources(res);
    var date = new Date().toISOString().slice(0, 10);
    var rows = "";
    var byCat = {};
    res.checks.forEach(function (c) { (byCat[c.cat] = byCat[c.cat] || []).push(c); });
    Object.keys(d.cats).forEach(function (k) {
      rows += '<tr class="catrow"><td colspan="3">' + esc(d.cats[k][0]) + '</td></tr>';
      (byCat[k] || []).forEach(function (c) {
        var ev = evidenceText(c);
        rows += '<tr><td><span class="pill ' + c.status + '">' + esc(t("status." + c.status)) + '</span></td>' +
          '<td><b>' + esc(checkText(c.id, 0)) + '</b>' + (ev ? '<div class="ev">' + esc(ev) + '</div>' : '') +
          (c.status !== "pass" ? '<div class="act">→ ' + esc(checkText(c.id, 2)) + '</div>' : '') + '</td>' +
          '<td class="w">' + (c.status === "unknown" ? "–" : "+" + c.earned) + '</td></tr>';
      });
    });
    var code = [
      '<h2>' + esc(t("ui.generators")) + '</h2>',
      src.jsonld.map(function (b) { return '<h3>' + esc(b.title) + '</h3><pre>' + esc(b.text) + '</pre>'; }).join(""),
      '<h3>llms.txt</h3><pre>' + esc(src.llms) + '</pre>',
      '<h3>robots.txt</h3><pre>' + esc(src.robots) + '</pre>',
    ].join("\n");

    return '<!DOCTYPE html><html lang="' + state.lang + '"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + esc(t("meta.title")) + ' — ' + esc(res.url || "") + '</title><style>' +
      'body{font-family:Pretendard,"Malgun Gothic",system-ui,sans-serif;color:#191D20;background:#fff;max-width:820px;margin:0 auto;padding:28px 22px;line-height:1.6;font-size:13px}' +
      'h1{font-size:22px;margin:0 0 4px;letter-spacing:-.02em}h2{font-size:15px;margin:26px 0 8px;border-bottom:1px solid #E2DED4;padding-bottom:4px}' +
      'h3{font-size:12.5px;margin:14px 0 4px;color:#1D5C4A}' +
      '.meta{color:#5D6469;font-size:11.5px;margin-bottom:14px}' +
      '.big{font-family:ui-monospace,monospace;font-size:44px;font-weight:700;letter-spacing:-.04em}.of{font-size:12px;color:#868C90}' +
      '.grade{display:inline-block;font-size:12px;font-weight:700;padding:2px 8px;border-radius:3px;background:#E8F0EC;color:#1D5C4A;margin-left:8px;vertical-align:10px}' +
      'table{width:100%;border-collapse:collapse;font-size:12px}td,th{padding:6px 5px;border-bottom:1px solid #EFEBE2;vertical-align:top;text-align:left}' +
      '.pill{font-size:10px;font-weight:700;padding:1px 5px;border-radius:3px;white-space:nowrap}' +
      '.pill.pass{background:#E8F0EC;color:#1D5C4A}.pill.partial{background:#F6EEDC;color:#7C5F22}.pill.fail{background:#F7E6E2;color:#9E2B1F}.pill.unknown{background:#F0EEE8;color:#868C90}' +
      '.catrow td{background:#F7F5EF;font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:#5D6469}' +
      '.ev{font-family:ui-monospace,monospace;font-size:10px;color:#868C90}.act{font-size:11px;color:#5D6469}.w{text-align:right;font-family:ui-monospace,monospace;font-size:10.5px;color:#868C90;white-space:nowrap}' +
      'pre{background:#FCFBF7;border:1px solid #E2DED4;border-radius:4px;padding:9px;font-size:10.5px;overflow-x:auto;white-space:pre-wrap;word-break:break-word}' +
      '.disclaim{border-left:3px solid #1D5C4A;background:#E8F0EC;padding:10px 12px;font-size:11.5px;margin-top:18px}' +
      '.fix{border:1px solid #E2DED4;border-left:3px solid #B08A3E;padding:9px 11px;margin-bottom:6px;font-size:12px}' +
      'footer{margin-top:22px;border-top:1px solid #E2DED4;padding-top:8px;font-size:10.5px;color:#868C90}' +
      '@media print{@page{size:A4;margin:14mm}pre{font-size:8.5pt}}' +
      '</style></head><body>' +
      '<div class="meta">' + esc(t("meta.brandline")) + '</div>' +
      '<h1>' + esc(res.url || t("meta.title")) + '</h1>' +
      '<div class="meta">' + esc(t("ui.printFoot", { date: date, url: res.url || "-" })) + '</div>' +
      '<div class="big">' + res.score + '<span class="of">/100</span><span class="grade">' + res.grade + '</span></div>' +
      '<p>' + esc(summaryLine(res)) + '</p>' +
      '<p class="meta">' + esc(t("ui.measured", { m: Math.round(res.measuredMax), u: res.unknownCount })) + '</p>' +
      '<h2>' + esc(t("ui.topFixes")) + '</h2>' +
      res.topFixes.map(function (f, i) {
        return '<div class="fix"><b>' + (i + 1) + '. ' + esc(checkText(f.id, 0)) + '</b> <span class="meta">(+' +
          f.impact + ' · ' + esc(effortLabel(f.effort)) + ')</span><br>' + esc(checkText(f.id, 2)) + '</div>';
      }).join("") +
      '<h2>' + esc(t("ui.checklist")) + '</h2><table>' + rows + '</table>' +
      code +
      '<div class="disclaim"><b>' + esc(t("ui.disclaimerTitle")) + '</b><br>' + esc(t("ui.disclaimer")) + '</div>' +
      '<footer><b>온결랩 Ongyeol Lab</b> · ongyeollab.official@gmail.com</footer>' +
      '</body></html>';
  }

  /* --------------------------------------------------------------- running */

  function setError(msg) {
    var el = $("error-box");
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ""; return; }
    el.hidden = false;
    el.textContent = msg;
  }

  function normalizeUrl(u) {
    var s = String(u || "").trim();
    if (!s) return "";
    if (!/^https?:\/\//i.test(s)) s = "https://" + s;
    return s;
  }

  function advancedInputs() {
    var r = $("robots-input"), l = $("llms-input"), s = $("sitemap-input");
    var out = {};
    if (r && String(r.value || "").trim()) out.robots = r.value;
    if (l && String(l.value || "").trim()) out.llms = l.value;
    if (s && String(s.value || "").trim()) out.sitemap = s.value;
    return out;
  }

  function finish(result) {
    state.result = result;
    seedGen(result);
    renderResult();
    setError("");
    try {
      var el = $("result");
      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { /* 무시 */ }
    return result;
  }

  function runPaste(html, via) {
    var g = G.GeoAudit;
    if (!g) { setError("analyzer missing"); return null; }
    if (!html || String(html).length < 60) { setError(t("ui.errHtml")); return null; }
    var adv = advancedInputs();
    var typed = (($("html-url-input") || {}).value) || (($("url-input") || {}).value) || "";
    var res = g.analyze({
      html: String(html),
      url: normalizeUrl(typed) || "",
      robots: adv.robots, llms: adv.llms, sitemap: adv.sitemap,
      analyzedAt: new Date().toISOString(),
    });
    // 주소를 비워 두고 HTML 만 넣은 경우, 페이지가 스스로 밝힌 canonical 을 주소로 쓴다.
    if (!res.url && res.facts.canonical) res.url = res.facts.canonical;
    state.meta = { via: via || "paste", url: res.url, fetchedAt: "" };
    return finish(res);
  }

  function runUrl() {
    var raw = ($("url-input") || {}).value || "";
    var url = normalizeUrl(raw);
    if (!url) { setError(t("ui.errUrl")); return null; }
    setError("");
    var btn = $("run-btn");
    if (btn) { btn.disabled = true; btn.textContent = t("ui.running"); }

    var timer = setTimeout(function () {
      if (btn) { btn.disabled = false; btn.textContent = t("ui.run"); }
      setError(t("ui.errNetwork"));
    }, 25000);

    return fetch("api/audit?url=" + encodeURIComponent(url))
      .then(function (r) { return r.json(); })
      .then(function (data) {
        clearTimeout(timer);
        if (btn) { btn.disabled = false; btn.textContent = t("ui.run"); }
        if (!data || !data.ok) {
          setError(t("ui.errFetch"));
          switchMode("html");
          var hint = $("url-hint");
          if (hint) hint.textContent = t("ui.helpCorsBody");
          return null;
        }
        var adv = advancedInputs();
        var res = G.GeoAudit.analyze({
          html: data.html || "",
          url: data.finalUrl || url,
          robots: data.robots != null ? data.robots : adv.robots,
          llms: data.llms != null ? data.llms : adv.llms,
          sitemap: data.sitemap != null ? data.sitemap : adv.sitemap,
          fetchedAt: data.fetchedAt || "",
          analyzedAt: new Date().toISOString(),
        });
        state.meta = { via: "server", url: res.url, fetchedAt: data.fetchedAt || "" };
        return finish(res);
      })
      .catch(function () {
        clearTimeout(timer);
        if (btn) { btn.disabled = false; btn.textContent = t("ui.run"); }
        setError(t("ui.errFetch"));
        switchMode("html");
        return null;
      });
  }

  function runFile() {
    var input = $("file-input");
    if (!input || !input.files || !input.files[0]) { setError(t("ui.errHtml")); return null; }
    var file = input.files[0];
    var reader = new win.FileReader();
    reader.onload = function () { runPaste(String(reader.result || ""), "file"); };
    reader.onerror = function () { setError(t("ui.errNetwork")); };
    reader.readAsText(file, "utf-8");
    return null;
  }

  function switchMode(mode) {
    state.mode = mode;
    if (!doc || !doc.querySelectorAll) return;
    Array.prototype.forEach.call(doc.querySelectorAll(".tab"), function (b) {
      b.classList.toggle("on", b.getAttribute("data-mode") === mode);
    });
    Array.prototype.forEach.call(doc.querySelectorAll("[data-pane]"), function (p) {
      p.hidden = p.getAttribute("data-pane") !== mode;
    });
  }

  function resetAll() {
    state.result = null;
    state.gen = {}; state.faq = []; state.pages = [];
    var el = $("result"); if (el) { el.innerHTML = ""; el.hidden = true; }
    var html = $("html-input"); if (html) html.value = "";
    var url = $("url-input"); if (url) url.value = "";
    var url2 = $("html-url-input"); if (url2) url2.value = "";
    setError("");
    switchMode("url");
    try { win.scrollTo({ top: 0, behavior: "smooth" }); } catch (e) { /* 무시 */ }
  }

  /* ------------------------------------------------------------ sample data */

  function sampleHtml() {
    return '<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n' +
      '<title>제주 한림 독채 풀빌라 — 곁에 있는 별채, 온수풀 사우나 가족 숙소 | 제주스테이</title>\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
      '<meta property="og:title" content="제주 한림 독채 풀빌라 제주스테이">\n' +
      '</head>\n<body>\n<h1>제주 한림 독채 풀빌라 · 제주스테이</h1>\n' +
      '<h2>본채와 별채</h2><p>본채 40평, 별채 12평. 사계절 온수풀과 프라이빗 사우나가 있습니다.</p>\n' +
      '<h2>위치</h2><p>제주시 한림읍 한림로 224-6, 금능해변 도보 8분.</p>\n' +
      '<h2>요금</h2><p>주중 45만 원, 주말 55만 원. 기준 4인, 최대 6인.</p>\n' +
      '<h3>예약 문의</h3><p><a href="tel:0507-1323-6055">0507-1323-6055</a> · <a href="mailto:hello@example.com">메일</a></p>\n' +
      '<ul><li>온수풀 24시간</li><li>바비큐 가능</li><li>주차 2대</li></ul>\n' +
      '</body>\n</html>';
  }

  /* ---------------------------------------------------------------- mount */

  function applyI18n() {
    if (!doc || !doc.querySelectorAll) return;
    try {
      doc.documentElement.setAttribute("lang", state.lang);
      Array.prototype.forEach.call(doc.querySelectorAll("[data-i18n]"), function (el) {
        var k = el.getAttribute("data-i18n");
        el.textContent = t(k);
      });
      var ph = doc.querySelector("#html-input");
      if (ph) ph.setAttribute("placeholder", t("ui.htmlPh"));
      var u = doc.querySelector("#url-input");
      if (u) u.setAttribute("placeholder", t("ui.urlPh"));
    } catch (e) { /* 무시 */ }
  }

  function mount(windowObj, documentObj) {
    win = windowObj || G;
    doc = documentObj || (win && win.document);
    if (!doc) return state;

    var langBtns = doc.querySelectorAll ? doc.querySelectorAll("[data-lang]") : [];
    Array.prototype.forEach.call(langBtns, function (b) {
      b.addEventListener("click", function () {
        state.lang = b.getAttribute("data-lang") === "en" ? "en" : "ko";
        Array.prototype.forEach.call(doc.querySelectorAll("[data-lang]"), function (x) {
          x.classList.toggle("on", x.getAttribute("data-lang") === state.lang);
        });
        applyI18n();
        if (state.result) { seedGen(state.result); renderResult(); }
      });
    });

    var tabs = doc.querySelectorAll ? doc.querySelectorAll(".tab") : [];
    Array.prototype.forEach.call(tabs, function (b) {
      b.addEventListener("click", function () { switchMode(b.getAttribute("data-mode")); });
    });

    var runBtn = $("run-btn");
    if (runBtn) runBtn.addEventListener("click", function () { runUrl(); });
    var runHtml = $("run-html");
    if (runHtml) runHtml.addEventListener("click", function () {
      var ta = $("html-input");
      runPaste(ta ? ta.value : "", "paste");
    });
    var runFileBtn = $("run-file");
    if (runFileBtn) runFileBtn.addEventListener("click", function () { runFile(); });
    var sampleBtn = $("sample-btn");
    if (sampleBtn) sampleBtn.addEventListener("click", function () {
      var ta = $("html-input");
      if (ta) ta.value = sampleHtml();
      runPaste(sampleHtml(), "paste");
    });
    var urlInput = $("url-input");
    if (urlInput) urlInput.addEventListener("keydown", function (e) {
      if (e && (e.key === "Enter" || e.keyCode === 13)) runUrl();
    });

    applyI18n();
    probeBackend();
    return state;
  }

  function probeBackend() {
    var hint = $("url-hint");
    if (!win || typeof win.fetch !== "function") {
      if (hint) hint.textContent = t("ui.helpCorsBody");
      return;
    }
    try {
      win.fetch("api/health").then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          state.backend = !!(d && d.ok);
          if (hint) hint.textContent = state.backend ? "" : t("ui.helpCorsBody");
        })
        .catch(function () { if (hint) hint.textContent = t("ui.helpCorsBody"); });
    } catch (e) {
      if (hint) hint.textContent = t("ui.helpCorsBody");
    }
  }

  return {
    mount: mount,
    reportHtml: reportHtml,
    genSources: genSources,
    evidenceText: evidenceText,
    summaryLine: summaryLine,
    parsePages: parsePages,
    normalizeUrl: normalizeUrl,
    __state: state,
    __test: {
      setLang: function (l) { state.lang = l; },
      runPaste: runPaste,
      seedGen: seedGen,
      renderResult: renderResult,
      scoreBlock: scoreBlock,
      checklistBlock: checklistBlock,
      fixesBlock: fixesBlock,
      generatorsBlock: generatorsBlock,
      sampleHtml: sampleHtml,
      evidenceText: evidenceText,
      advancedInputs: advancedInputs,
      escape: esc,
    },
  };
});

/* ============================================================================
 * 자동 마운트 — index.html 에 inline <script> 를 두지 않기 위한 꼬리.
 * 배포 페이지는 CSP script-src 'self' 로 서비스되므로 inline 코드는 차단된다.
 * 브라우저에서만(전역 document·window 가 있을 때만) 스스로 붙는다.
 * 테스트(QuickJS/Node)에서는 document 가 없어 아무 것도 하지 않는다.
 * ========================================================================== */
(function () {
  if (typeof document === "undefined" || typeof window === "undefined") return;
  function boot() {
    if (window.GeoUI && typeof window.GeoUI.mount === "function") {
      window.GeoUI.mount(window, document);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
