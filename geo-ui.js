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
      case "schema_contact_facts": {
        var bits = [];
        if (e.facts && e.facts.length) bits.push(e.facts.join(", "));
        if (e.missing && e.missing.length) bits.push("빠짐: " + e.missing.join(", "));
        else if (e.groups && e.groups.length) bits.push(e.groups.join(", ") + " · " + t("ui.schemaAllPresent"));
        return bits.join(" · ");
      }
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
    var vars = {
      name: res.facts.title || res.url || "이 사이트",
      top: topId ? checkText(topId, 0) : "-",
    };
    if (!topId && g === "A") return t("summaryTpl.A_nofix", vars);
    return t("summaryTpl." + g, vars);
  }

  /* -------------------------------------------------- shareable summary text */

  function isoDay() {
    try {
      var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
      return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
    } catch (e) { return ""; }
  }

  function toolUrl() {
    try {
      var loc = win && win.location;
      var href = loc && (loc.href || loc.origin);
      if (href) return String(href).split("#")[0].split("?")[0];
    } catch (e) { /* 브라우저 밖이면 넣지 않는다 */ }
    return "";
  }

  function shareCats(res) {
    var d = dict();
    return Object.keys(d.cats).map(function (k) {
      var c = res.categories[k] || {};
      return { label: d.cats[k][0], score: c.score == null ? null : c.score };
    });
  }

  function catScoreText(c) { return c.score == null ? "–" : String(c.score); }

  function shareMarkdown(res) {
    var out = [];
    out.push("## " + t("share.headline", { score: res.score, grade: res.grade }) + (res.url ? " — " + res.url : ""));
    out.push(t("share.dateLine", { date: isoDay() }) + " · " + t("ui.measured", { m: Math.round(res.measuredMax), u: res.unknownCount }));
    out.push("");
    out.push("- " + t("share.countsLine", {
      pass: res.counts.pass, partial: res.counts.partial, fail: res.counts.fail, unknown: res.counts.unknown,
    }));
    out.push("");
    out.push("**" + t("share.catsHeading") + "**");
    shareCats(res).forEach(function (c) { out.push("- " + c.label + " " + catScoreText(c)); });
    out.push("");
    out.push("**" + t("ui.topFixes") + "**");
    if (!res.topFixes.length) out.push("- " + t("share.noFix"));
    res.topFixes.forEach(function (f, i) {
      out.push((i + 1) + ". **" + checkText(f.id, 0) + "** (+" + f.impact + " · " + effortLabel(f.effort) + ")");
      out.push("   " + checkText(f.id, 2));
    });
    out.push("");
    out.push("> " + t("share.disclaimer"));
    var u = toolUrl();
    if (u) out.push("> " + u);
    return out.join("\n");
  }

  function sharePlain(res) {
    var out = [];
    out.push(t("share.headline", { score: res.score, grade: res.grade }) + (res.url ? " — " + res.url : ""));
    out.push(t("share.dateLine", { date: isoDay() }) + " · " + t("ui.measured", { m: Math.round(res.measuredMax), u: res.unknownCount }));
    out.push(t("share.countsLine", {
      pass: res.counts.pass, partial: res.counts.partial, fail: res.counts.fail, unknown: res.counts.unknown,
    }));
    out.push("");
    out.push(t("share.catsHeading"));
    shareCats(res).forEach(function (c) { out.push("  " + c.label + ": " + catScoreText(c)); });
    out.push("");
    out.push(t("ui.topFixes"));
    if (!res.topFixes.length) out.push("  " + t("share.noFix"));
    res.topFixes.forEach(function (f, i) {
      out.push("  " + (i + 1) + ". " + checkText(f.id, 0) + " (+" + f.impact + " · " + effortLabel(f.effort) + ")");
      out.push("     " + checkText(f.id, 2));
    });
    out.push("");
    out.push(t("share.disclaimer"));
    var u = toolUrl();
    if (u) out.push(u);
    return out.join("\n");
  }

  function shareBlock(res) {
    return '<div class="share">' +
      '<div class="sh-hd"><b>' + esc(t("share.title")) + '</b>' +
      '<p>' + esc(t("share.sub")) + '</p></div>' +
      codeBox(t("share.mdLabel"), "", shareMarkdown(res), "sh-code") +
      codeBox(t("share.txtLabel"), "", sharePlain(res), "sh-code") +
      '<p class="note">' + esc(t("share.note")) + '</p>' +
      '</div>';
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

  /* ------------------------------------------------------ tailored fix kit */

  function fixKitItems(res) {
    var geo = G.GeoAudit;
    if (!geo || typeof geo.buildFixKit !== "function") return [];
    try { return geo.buildFixKit(res) || []; } catch (e) { return []; }
  }

  function fixKitIssue(it) {
    if (it.key === "robots") {
      if (it.reason === "blocked") return t("fixKit.robotsIssueBlocked", { bots: (it.blocked || []).join(", ") });
      if (it.reason === "content") return t("fixKit.robotsIssueContent", { paths: (it.contentBlocked || []).join(", ") });
      if (it.reason === "missing") return t("fixKit.robotsIssueMissing");
      if (it.reason === "unknown") return t("fixKit.robotsIssueUnknown");
      return t("fixKit.robotsIssueOk");
    }
    if (it.key === "llms") {
      if (it.reason === "missing") return t("fixKit.llmsIssueMissing");
      if (it.reason === "unknown") return t("fixKit.llmsIssueUnknown");
      if (it.status === "need") return t("fixKit.llmsIssuePartial", { state: llmsLabel(it.state) });
      return t("fixKit.llmsIssueOk");
    }
    if (it.key === "jsonld") {
      var out = [];
      if (it.invalid > 0) out.push(t("fixKit.jsonldIssueInvalid", { n: it.invalid }));
      if (it.reason === "missing") out.push(t("fixKit.jsonldIssueMissing"));
      else if (it.reason === "partial") out.push(t("fixKit.jsonldIssuePartial", { missing: (it.missing || []).join(", ") }));
      else if (it.reason === "context") out.push(t("fixKit.jsonldIssueContext"));
      if (it.faqSource === "page") out.push(t("fixKit.jsonldIssueFaqPage"));
      if (it.faqSource === "starter") out.push(t("fixKit.jsonldIssueFaqStarter"));
      if (it.propMissing && it.propMissing.length) out.push(t("fixKit.jsonldIssueProps", { props: it.propMissing.join(", ") }));
      if (!out.length) out.push(t("fixKit.jsonldIssueOk"));
      return out.join(" ");
    }
    return "";
  }

  function fixKitBlock(res) {
    var items = fixKitItems(res);
    if (!items.length) return "";
    var cards = items.map(function (it) {
      var issue = fixKitIssue(it);
      return '<div class="fk" data-fix="' + esc(it.key) + '" data-status="' + esc(it.status) + '">' +
        '<div class="fk-hd"><span class="fk-badge" data-status="' + esc(it.status) + '">' +
          esc(t("fixKit.badge_" + it.status)) + '</span>' +
          '<span class="fk-title">' + esc(t("fixKit." + it.key + "Title")) + '</span></div>' +
        (issue ? '<p class="fk-issue">' + esc(issue) + '</p>' : '') +
        '<p class="fk-why">' + esc(t("fixKit." + it.key + "Why")) + '</p>' +
        codeBox(t("fixKit." + it.key + "File"), t("fixKit." + it.key + "Where"), it.code, "fk-code") +
        '</div>';
    }).join("");
    return '<h3 class="sec"><span class="n">02</span>' + esc(t("fixKit.title")) + '</h3>' +
      '<p class="lead">' + esc(t("fixKit.sub")) + '</p>' +
      '<div class="fixkit">' + cards + '</div>';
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
    return '<h3 class="sec"><span class="n">03</span>' + esc(t("ui.checklist")) + '</h3>' +
      '<table class="chk"><thead><tr><th></th><th></th><th style="text-align:right">' +
      esc(state.lang === "en" ? "pts" : "점") + '</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function schemaBlock(res) {
    var f = res.facts || {};
    var types = f.jsonldTypes || [];
    var prof = f.schemaProfile || { groups: [] };
    var groups = prof.groups || [];
    var head = '<h3 class="sec"><span class="n">04</span>' + esc(t("ui.schemaDetail")) + '</h3>' +
      '<p class="lead">' + esc(t("ui.schemaDetailLead")) + '</p>';
    var body;
    if (!f.jsonldCount) {
      body = '<p class="sp-empty">' + esc(t("ui.schemaNone")) + '</p>';
    } else {
      var tags = types.map(function (x) { return '<span class="sp-tag">' + esc(x) + '</span>'; }).join("");
      body = '<div class="sp-types"><span class="sp-k">' + esc(t("ui.schemaTypes")) + '</span>' +
        (tags || esc(t("ui.none"))) + '</div>';
      if (!groups.length) {
        body += '<p class="sp-empty">' + esc(t("ui.schemaNoGroups")) + '</p>';
      } else {
        body += '<div class="sp-groups">' + groups.map(function (g) {
          var req = g.required || [], miss = g.missing || [];
          var ratio = req.length ? (req.length - miss.length) / req.length : 0;
          var st = !miss.length ? "pass" : ratio > 0 ? "partial" : "fail";
          var chips = req.map(function (p) {
            var bad = miss.indexOf(p) >= 0;
            return '<span class="sp-chip ' + (bad ? "miss" : "ok") + '">' + (bad ? "✗ " : "✓ ") + esc(p) + '</span>';
          }).join("");
          var opt = (g.optionalMissing || []).slice(0, 4).map(function (p) {
            return '<span class="sp-chip opt">' + esc(p) + '</span>';
          }).join("");
          var extra = "";
          if (g.questionCount != null) extra += '<div class="sp-row"><span class="sp-k">FAQ</span><span class="sp-chip ok">' +
            esc(t("ui.schemaQuestionCount", { n: g.questionCount, a: g.answeredCount })) + '</span></div>';
          if (opt) extra += '<div class="sp-row"><span class="sp-k">' + esc(t("ui.schemaPropsOptional")) + '</span>' + opt + '</div>';
          var missLine = miss.length ? '<div class="sp-miss">' + esc(t("ui.schemaMissing")) + ': ' + esc(miss.join(", ")) + '</div>' : '';
          return '<div class="sp-card" data-group="' + esc(g.id) + '" data-status="' + st + '">' +
            '<div class="sp-hd"><span class="sp-name">' + esc(t("ui.schemaGroup_" + g.id)) + '</span>' +
            '<span class="sp-type">' + esc((g.types || [g.type]).join(" / ")) + '</span>' +
            '<span class="sp-badge ' + st + '">' + esc(t("status." + st)) + '</span></div>' +
            '<div class="sp-row"><span class="sp-k">' + esc(t("ui.schemaPropsRequired")) + '</span>' + chips + '</div>' +
            missLine + extra + '</div>';
        }).join("") + '</div>';
      }
    }
    return head + '<div class="schema">' + body +
      '<p class="note">' + esc(t("ui.schemaNote")) + '</p>' +
      '<p class="note"><a href="guide.html#industries">' + esc(t("ui.schemaGuide")) + '</a></p></div>';
  }

  function factsBlock(res) {
    var f = res.facts;
    var jtypes = f.jsonldTypes || [];
    var jtypeText = jtypes.slice(0, 12).join(", ") + (jtypes.length > 12 ? " +" + (jtypes.length - 12) : "");
    var items = [
      [t("ui.fTitle"), f.title],
      [t("ui.fDesc"), f.description],
      [t("ui.fLang"), f.lang],
      [t("ui.fCanonical"), f.canonical],
      [t("ui.fJsonld"), f.jsonldCount + (jtypes.length ? " · " + jtypeText : "")],
      [t("ui.fH1"), f.h1[0] || ""],
      [t("ui.fText"), f.textLength.toLocaleString() + (state.lang === "en" ? " chars" : "자")],
      [t("ui.fRobots"), (f.robotsBlocked || []).length ? f.robotsBlocked.join(", ") : t("ui.none")],
      [t("ui.fLlms"), f.llmsState === "unknown" ? t("ui.unknownShort") : llmsLabel(f.llmsState)],
      [t("ui.fSitemap"), f.sitemapState === "unknown" ? t("ui.unknownShort") : sitemapLabel(f.sitemapState)],
      [t("ui.fAnalytics"), (f.analytics || []).join(", ") || t("ui.none")],
    ];
    return '<h3 class="sec"><span class="n">05</span>' + esc(t("ui.factTitle")) + '</h3>' +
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
      '<span class="copystate" role="status" aria-live="polite"></span>' +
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
    if (!res) return '<h3 class="sec"><span class="n">06</span>' + esc(t("ui.generators")) +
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

    return '<h3 class="sec"><span class="n">06</span>' + esc(t("ui.generators")) + '</h3>' +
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

    el.innerHTML = head + scoreBlock(res) + summary + shareBlock(res) +
      fixesBlock(res) + fixKitBlock(res) + checklistBlock(res) + schemaBlock(res) + factsBlock(res) + generatorsBlock(res) +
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
      if (!btn.__label) btn.__label = btn.textContent || t("ui.copy");
      btn.textContent = t("ui.copied");
      btn.classList.add("done");
      var box = btn.closest ? btn.closest(".code") : null;
      var stateEl = box && box.querySelector ? box.querySelector(".copystate") : null;
      if (stateEl) {
        stateEl.textContent = t("fixKit.copiedNote");
        if (stateEl.classList) stateEl.classList.add("show");
      }
      if (btn.__timer && typeof clearTimeout === "function") clearTimeout(btn.__timer);
      var reset = function () {
        btn.textContent = btn.__label;
        btn.classList.remove("done");
        if (stateEl) {
          stateEl.textContent = "";
          if (stateEl.classList) stateEl.classList.remove("show");
        }
      };
      if (typeof setTimeout === "function") btn.__timer = setTimeout(reset, 1800);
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
    var date = isoDay();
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
    var kit = fixKitItems(res);
    var kitHtml = kit.length ? ('<h2>' + esc(t("fixKit.title")) + '</h2>' + kit.map(function (it) {
      return '<div class="fk"><div class="fk-hd"><span class="fk-badge">' + esc(t("fixKit.badge_" + it.status)) +
        '</span> <b>' + esc(t("fixKit." + it.key + "Title")) + '</b></div>' +
        '<p>' + esc(fixKitIssue(it)) + '</p><p class="meta">' + esc(t("fixKit." + it.key + "Why")) + '</p>' +
        '<pre>' + esc(it.code) + '</pre></div>';
    }).join("")) : "";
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
      '.fk{border:1px solid #E2DED4;border-left:3px solid #1D5C4A;border-radius:4px;padding:9px 11px;margin-bottom:8px;break-inside:avoid}' +
      '.fk .fk-hd{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px}.fk-badge{font-size:10px;font-weight:700;padding:1px 6px;border-radius:3px;background:#E8F0EC;color:#1D5C4A}' +
      '.fk p{margin:3px 0;font-size:11.5px}' +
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
      '.schema{border:1px solid #E2DED4;border-radius:4px;padding:9px 11px;margin-bottom:8px;font-size:11.5px;break-inside:avoid}' +
      '.sp-types{margin-bottom:7px}.sp-k{display:inline-block;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:#868C90;font-weight:700;margin-right:5px}' +
      '.sp-tag{display:inline-block;font-size:10px;font-family:ui-monospace,monospace;background:#F4F1E9;border-radius:3px;padding:1px 5px;margin:2px 3px 2px 0}' +
      '.sp-card{border-top:1px solid #EFEBE2;padding:6px 0}.sp-hd{margin-bottom:3px}.sp-type{font-family:ui-monospace,monospace;font-size:10px;color:#5D6469;margin:0 5px}' +
      '.sp-badge{font-size:10px;font-weight:700;padding:1px 5px;border-radius:3px;background:#E8F0EC;color:#1D5C4A}' +
      '.sp-chip{display:inline-block;font-family:ui-monospace,monospace;font-size:10px;border-radius:3px;padding:1px 5px;margin:2px 3px 2px 0}' +
      '.sp-chip.ok{background:#E8F0EC;color:#1D5C4A}.sp-chip.miss{background:#F7E6E2;color:#9E2B1F}.sp-chip.opt{background:#F4F1E9;color:#868C90}' +
      '.sp-miss{color:#9E2B1F;font-size:10.5px}.sp-empty{color:#868C90;font-size:11px}' +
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
      '<h2>' + esc(t("share.title")) + '</h2><pre>' + esc(shareMarkdown(res)) + '</pre>' +
      '<h2>' + esc(t("ui.topFixes")) + '</h2>' +
      res.topFixes.map(function (f, i) {
        return '<div class="fix"><b>' + (i + 1) + '. ' + esc(checkText(f.id, 0)) + '</b> <span class="meta">(+' +
          f.impact + ' · ' + esc(effortLabel(f.effort)) + ')</span><br>' + esc(checkText(f.id, 2)) + '</div>';
      }).join("") +
      kitHtml +
      '<h2>' + esc(t("ui.checklist")) + '</h2><table>' + rows + '</table>' +
      schemaBlock(res) +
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

  /* ------------------------------------------------------- one-click presets */
  // 첫 방문자가 입력 없이 10초 안에 가치를 체감할 수 있게, 완성된 예시 3종을 둔다.
  // 클릭 → HTML·robots·sitemap 입력란을 채우고 같은 브라우저 안에서 즉시 채점·코드 생성.
  // 외부 네트워크 요청 없음. 도메인은 .example(예약된 도메인)이라 실제 사이트를 가리키지 않는다.
  var SAMPLE_PRESETS = {
    cafe: {
      url: "https://cafe-mora.example/",
      html: [
        '<!DOCTYPE html>',
        '<html lang="ko">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<title>한림 모라카페 — 제주 한림 스페셜티 커피</title>',
        '<meta name="description" content="제주 한림읍 해안도로 근처 스페셜티 커피 카페. 매주 직접 로스팅한 원두와 제주의 감귤·한라봉으로 만든 시즌 음료, 수제 디저트를 판매합니다.">',
        '</head>',
        '<body>',
        '<header>',
        '  <h1>한림 모라카페 — 제주 한림 스페셜티 커피</h1>',
        '  <p>제주 한림 바닷가 골목 안, 조용한 마을에 자리한 12석 작은 카페입니다. 매주 화요일 원두를 직접 로스팅하고, 제주 로컬 농가의 감귤과 한라봉으로 만든 시즌 음료를 냅니다.</p>',
        '</header>',
        '<main>',
        '  <h2>메뉴와 가격</h2>',
        '  <p>대표 메뉴는 직접 로스팅한 싱글 오리진 아메리카노와 제주 한라봉 에이드입니다. 원두는 200g 단위로 포장 판매하며, 매달 산지가 바뀝니다.</p>',
        '  <ul>',
        '    <li>아메리카노 4,500원 / 라테 5,000원</li>',
        '    <li>제주 한라봉 에이드 6,500원</li>',
        '    <li>수제 왕인절미 스콘 5,000원 · 흑임자 쿠키 3,500원</li>',
        '    <li>원두 200g 18,000원</li>',
        '  </ul>',
        '  <h2>영업시간</h2>',
        '  <p>매일 오전 10시부터 오후 7시까지 영업합니다. 매주 수요일은 정기 휴무이고, 명절 당일은 휴무입니다. 브런치는 오전 10시부터 오후 2시까지 주문할 수 있습니다.</p>',
        '  <h2>찾아오는 길</h2>',
        '  <p>제주특별자치도 제주시 한림읍 한림로 120. 한림항에서 차로 5분, 버스 정류장에서 도보 4분 거리입니다. 가게 뒤편에 차 5대까지 주차할 수 있습니다.</p>',
        '  <h2>문의와 예약</h2>',
        '  <p>단체 이용과 원두 정기 배송은 전화로 문의해 주세요. <a href="tel:064-796-1234">064-796-1234</a></p>',
        '</main>',
        '</body>',
        '</html>',
      ].join("\n"),
      robots: [
        'User-agent: *',
        'Allow: /',
        '',
        'Sitemap: https://cafe-mora.example/sitemap.xml',
      ].join("\n"),
      llms: "",
      sitemap: [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        '  <url>',
        '    <loc>https://cafe-mora.example/</loc>',
        '  </url>',
        '</urlset>',
      ].join("\n"),
    },
    beauty: {
      url: "https://yunsul-dew.example/",
      html: [
        '<!DOCTYPE html>',
        '<html lang="ko">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<title>윤슬 드롭 — 제주 감귤 수분 세럼 | 인디 뷰티 브랜드</title>',
        '<meta name="description" content="제주 감귤껍질 추출물과 히알루론산을 담은 윤슬 드롭 수분 세럼. 민감성 피부를 위해 만든 인디 뷰티 브랜드의 데일리 세럼입니다.">',
        '<meta property="og:type" content="website">',
        '<meta property="og:title" content="윤슬 드롭 — 제주 감귤 수분 세럼">',
        '<meta property="og:description" content="제주 감귤껍질 추출물과 히알루론산을 담은 데일리 수분 세럼.">',
        '<meta property="og:url" content="https://yunsul-dew.example/">',
        '<script type="application/ld+json">',
        '{',
        '  "@context": "https://schema.org",',
        '  "@graph": [',
        '    {',
        '      "@type": "Organization",',
        '      "@id": "https://yunsul-dew.example/#org",',
        '      "name": "윤슬 드롭",',
        '      "url": "https://yunsul-dew.example/",',
        '      "logo": "https://yunsul-dew.example/logo.png"',
        '    },',
        '    {',
        '      "@type": "WebSite",',
        '      "@id": "https://yunsul-dew.example/#website",',
        '      "url": "https://yunsul-dew.example/",',
        '      "name": "윤슬 드롭",',
        '      "inLanguage": "ko",',
        '      "publisher": { "@id": "https://yunsul-dew.example/#org" }',
        '    }',
        '  ]',
        '}',
        '</script>',
        '</head>',
        '<body>',
        '<header>',
        '  <h1>윤슬 드롭 — 제주 감귤 수분 세럼</h1>',
        '  <p>제주 서귀포의 감귤껍질에서 뽑은 추출물과 저분자 히알루론산을 담은 데일리 수분 세럼입니다. 향료와 에탄올을 넣지 않아 민감성 피부도 매일 쓸 수 있습니다.</p>',
        '</header>',
        '<main>',
        '  <h2>제품 소개</h2>',
        '  <p>윤슬 드롭은 2024년 제주에서 시작한 작은 인디 뷰티 브랜드입니다. 첫 제품인 수분 세럼 한 가지에만 집중해, 세 번째 양조 배치까지 직접 제주 공방에서 만들고 있습니다. 30ml 한 병에 감귤껍질 추출물 72%를 담았고, 피부 자극 테스트를 마친 포뮬러를 씁니다.</p>',
        '  <p>제형은 물처럼 가볍지만 마무리는 촉촉합니다. 세안 뒤 물기가 조금 남은 상태에서 두세 방울을 얼굴 전체에 펴 바르고, 손바닥으로 감싸 흡수시켜 주세요. 건조한 날에는 같은 부위에 한 번 더 겹쳐 바릅니다.</p>',
        '  <h2>이렇게 써요</h2>',
        '  <ol>',
        '    <li>세안 후 물기를 살짝 남기고 세럼 두세 방울을 손에 덜어냅니다.</li>',
        '    <li>볼과 이마에 고루 펴 바르고 손바닥으로 감싸 흡수시킵니다.</li>',
        '    <li>크림이나 선크림을 이어 바르면 됩니다. 아침저녁 모두 사용할 수 있습니다.</li>',
        '  </ol>',
        '  <h2>전성분과 피부 타입</h2>',
        '  <ul>',
        '    <li>감귤껍질 추출물 72% · 저분자 히알루론산 · 판테놀 2%</li>',
        '    <li>향료 없음 · 에탄올 없음 · 파라벤 없음 · 동물성 원료 없음</li>',
        '    <li>건성·지성·복합성·민감성 피부 모두 사용 가능</li>',
        '    <li>개봉 후 12개월 안에 사용 · 직사광선을 피해 서늘한 곳에 보관</li>',
        '  </ul>',
        '  <h2>자주 묻는 질문</h2>',
        '  <h3>민감성 피부에도 쓸 수 있나요?</h3>',
        '  <p>네. 향료와 에탄올을 넣지 않았고 피부 자극 테스트를 마쳤습니다. 다만 모든 피부가 다르므로 처음에는 귀 뒤쪽에 소량 테스트한 뒤 사용해 주세요.</p>',
        '  <h3>다른 제품과 같이 써도 되나요?</h3>',
        '  <p>레티놀이나 산 성분 제품 뒤에 바르면 건조함을 줄이는 데 도움이 됩니다. 사용 순서는 세럼 다음 단계에 크림이나 선크림을 올려 주세요.</p>',
        '  <h2>배송과 교환</h2>',
        '  <p>평일 오후 2시 이전에 주문하면 다음 날 발송됩니다. 제주도와 도서 산간 지역은 하루가 더 걸립니다. 제품을 받은 뒤 7일 안에 미개봉 제품은 교환·환불할 수 있습니다. 문의는 <a href="mailto:hello@yunsul-dew.example">hello@yunsul-dew.example</a> 로 보내 주세요.</p>',
        '</main>',
        '<footer>',
        '  <p>윤슬 드롭 · 제주특별자치도 서귀포시 안덕면 · 사업자등록번호 000-00-00000</p>',
        '</footer>',
        '</body>',
        '</html>',
      ].join("\n"),
      robots: [
        'User-agent: *',
        'Allow: /',
        '',
        'Sitemap: https://yunsul-dew.example/sitemap.xml',
      ].join("\n"),
      llms: [
        '# 윤슬 드롭',
        '',
        '> 제주 감귤 수분 세럼, 인디 뷰티 브랜드',
      ].join("\n"),
      sitemap: [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        '  <url>',
        '    <loc>https://yunsul-dew.example/</loc>',
        '  </url>',
        '</urlset>',
      ].join("\n"),
    },
    saas: {
      url: "https://ledgerly.example/",
      html: [
        '<!DOCTYPE html>',
        '<html lang="ko">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<title>Ledgerly — 팀 지출 관리·법인카드 자동 분류 SaaS</title>',
        '<meta name="description" content="Ledgerly는 팀 법인카드 내역을 자동으로 분류하고 증빙을 모아 월말 정산을 30분으로 줄여 주는 B2B 지출 관리 SaaS입니다. 카드 등록 없이 14일 무료 체험.">',
        '<link rel="canonical" href="https://ledgerly.example/">',
        '<meta name="google-site-verification" content="example-google-token-0000">',
        '<meta name="naver-site-verification" content="example-naver-token-0000">',
        '<meta property="og:type" content="website">',
        '<meta property="og:site_name" content="Ledgerly">',
        '<meta property="og:title" content="Ledgerly — 팀 지출 관리·법인카드 자동 분류 SaaS">',
        '<meta property="og:description" content="법인카드 내역 자동 분류, 증빙 수집, 월말 정산을 30분으로 줄이는 팀 지출 관리 SaaS.">',
        '<meta property="og:url" content="https://ledgerly.example/">',
        '<meta property="og:image" content="https://ledgerly.example/og-image.png">',
        '<meta name="twitter:card" content="summary_large_image">',
        '<meta name="twitter:title" content="Ledgerly — 팀 지출 관리 SaaS">',
        '<meta name="twitter:description" content="법인카드 내역 자동 분류, 증빙 수집, 월말 정산을 30분으로.">',
        '<meta name="twitter:image" content="https://ledgerly.example/og-image.png">',
        '<script type="application/ld+json">',
        '{',
        '  "@context": "https://schema.org",',
        '  "@graph": [',
        '    {',
        '      "@type": "Organization",',
        '      "@id": "https://ledgerly.example/#org",',
        '      "name": "Ledgerly",',
        '      "url": "https://ledgerly.example/",',
        '      "logo": "https://ledgerly.example/logo.png",',
        '      "email": "hello@ledgerly.example",',
        '      "telephone": "+82-2-555-0100",',
        '      "address": {',
        '        "@type": "PostalAddress",',
        '        "streetAddress": "테헤란로 123",',
        '        "addressLocality": "서울",',
        '        "addressRegion": "서울특별시",',
        '        "postalCode": "06234",',
        '        "addressCountry": "KR"',
        '      }',
        '    },',
        '    { "@type": "WebSite", "@id": "https://ledgerly.example/#website", "url": "https://ledgerly.example/", "name": "Ledgerly", "inLanguage": "ko", "publisher": { "@id": "https://ledgerly.example/#org" } },',
        '    { "@type": "WebPage", "@id": "https://ledgerly.example/#webpage", "url": "https://ledgerly.example/", "name": "Ledgerly — 팀 지출 관리 SaaS", "datePublished": "2026-01-15", "dateModified": "2026-12-10", "isPartOf": { "@id": "https://ledgerly.example/#website" } },',
        '    {',
        '      "@type": "Service",',
        '      "@id": "https://ledgerly.example/#service",',
        '      "name": "팀 지출 관리 SaaS",',
        '      "serviceType": "Corporate expense management software",',
        '      "provider": { "@id": "https://ledgerly.example/#org" },',
        '      "areaServed": { "@type": "Country", "name": "대한민국" },',
        '      "description": "법인카드 내역 자동 분류, 증빙 수집, 결재선 연동, 월말 정산 리포트."',
        '    },',
        '    { "@type": "BreadcrumbList", "itemListElement": [ { "@type": "ListItem", "position": 1, "name": "홈", "item": "https://ledgerly.example/" } ] },',
        '    {',
        '      "@type": "HowTo",',
        '      "name": "Ledgerly 시작하기",',
        '      "step": [',
        '        { "@type": "HowToStep", "position": 1, "name": "팀 만들기", "text": "회사 이메일로 팀을 만들고 구성원을 초대합니다." },',
        '        { "@type": "HowToStep", "position": 2, "name": "카드 연결", "text": "법인카드를 연결하면 사용 내역이 자동으로 들어옵니다." },',
        '        { "@type": "HowToStep", "position": 3, "name": "자동 분류 확인", "text": "자동으로 분류된 계정과 증빙을 검토하고 승인합니다." }',
        '      ]',
        '    },',
        '    {',
        '      "@type": "FAQPage",',
        '      "@id": "https://ledgerly.example/#faq",',
        '      "mainEntity": [',
        '        { "@type": "Question", "name": "Ledgerly는 어떤 팀에 맞나요?", "acceptedAnswer": { "@type": "Answer", "text": "월 법인카드 사용 내역이 100건 이상이거나 구성원이 10명 이상인 팀에 맞습니다. 5명 이하의 소규모 팀도 무료 체험으로 충분히 쓸 수 있습니다." } },',
        '        { "@type": "Question", "name": "기존 회계 프로그램과 연동되나요?", "acceptedAnswer": { "@type": "Answer", "text": "더존 위하고, 세일즈포스, 엑셀 내보내기를 지원합니다. 월말 정산 리포트를 CSV와 Excel로 내려받아 그대로 옮길 수 있습니다." } },',
        '        { "@type": "Question", "name": "14일 체험 뒤 요금은 어떻게 되나요?", "acceptedAnswer": { "@type": "Answer", "text": "팀당 월 49,000원부터이며, 체험 기간이 끝나기 전에 안내 메일을 보냅니다. 카드 등록 없이 시작하고 요금은 직접 결제할 때만 청구됩니다." } },',
        '        { "@type": "Question", "name": "증빙은 어떻게 모이나요?", "acceptedAnswer": { "@type": "Answer", "text": "영수증 사진을 올리거나 메일로 전달하면 금액·가맹점·사업자번호를 읽어 카드 내역에 자동으로 붙입니다. 세금계산서는 사업자번호로 대조합니다." } }',
        '      ]',
        '    }',
        '  ]',
        '}',
        '</script>',
        '<script async src="https://www.googletagmanager.com/gtag/js?id=G-EXAMPLE1234"></script>',
        '</head>',
        '<body>',
        '<header>',
        '  <h1>Ledgerly — 팀 지출 관리와 법인카드 자동 분류</h1>',
        '  <p>월말 정산에 쓰는 시간을 30분으로 줄이는 팀 지출 관리 SaaS입니다. 법인카드 내역을 자동으로 분류하고, 증빙을 모아 결재선에 올립니다.</p>',
        '</header>',
        '<main>',
        '  <h2>Ledgerly는 무엇을 하나요?</h2>',
        '  <p>Ledgerly는 회사의 법인카드와 세금계산서를 한곳에 모아 지출 내역을 자동으로 분류하는 서비스입니다. 담당자가 영수증을 일일이 확인하던 일을 줄이고, 팀원이 제출한 증빙과 카드 내역을 자동으로 짝지어 줍니다. 월말이 되면 계정별 합계와 부가세 신고용 자료를 바로 내려받을 수 있습니다.</p>',
        '  <p>국내에서 사업하는 10명 이상 300명 이하 팀을 주로 씁니다. 스타트업, 에이전시, 온라인 판매 회사처럼 카드 사용이 잦은 팀이 가장 자주 찾습니다. 회계 담당자가 따로 없는 회사도 월 30분 안에 정산을 끝낼 수 있도록 설계했습니다.</p>',
        '  <h2>주요 기능</h2>',
        '  <ul>',
        '    <li>법인카드 내역 자동 수집 — 국내 주요 카드사의 승인 내역을 5분마다 불러옵니다.</li>',
        '    <li>자동 계정 분류 — 가맹점 이름과 업종으로 계정 과목을 추천하고, 한 번 고친 규칙을 다음 달에도 적용합니다.</li>',
        '    <li>증빙 자동 매칭 — 영수증 사진과 메일 첨부를 읽어 금액·사업자번호·가맹점을 대조합니다.</li>',
        '    <li>결재선 연동 — 팀장 승인 뒤 경리로 넘어가는 흐름을 그대로 옮깁니다.</li>',
        '    <li>월말 정산 리포트 — 계정별 합계, 부가세 공제 내역, 프로젝트별 원가를 CSV와 Excel로 내보냅니다.</li>',
        '    <li>권한 관리 — 지점별·프로젝트별로 볼 수 있는 범위를 나눌 수 있습니다.</li>',
        '  </ul>',
        '  <h2>요금은 어떻게 되나요?</h2>',
        '  <p>모든 요금제는 카드 등록 없이 14일 동안 무료로 체험할 수 있습니다. 체험이 끝나면 자동으로 청구되지 않으며, 직접 결제를 시작할 때만 요금이 발생합니다.</p>',
        '  <table>',
        '    <tr><th>요금제</th><th>팀 규모</th><th>월 요금</th><th>포함 내용</th></tr>',
        '    <tr><td>Starter</td><td>15명까지</td><td>49,000원</td><td>카드 연동 3개, 자동 분류, 증빙 매칭</td></tr>',
        '    <tr><td>Team</td><td>50명까지</td><td>129,000원</td><td>결재선, 프로젝트 원가, 월말 리포트</td></tr>',
        '    <tr><td>Business</td><td>무제한</td><td>249,000원</td><td>지점 권한, 감사 로그, 전담 지원</td></tr>',
        '  </table>',
        '  <h2>시작하는 방법</h2>',
        '  <ol>',
        '    <li>회사 이메일로 팀을 만들고 구성원을 초대합니다.</li>',
        '    <li>법인카드를 연결하면 최근 3개월 사용 내역이 자동으로 들어옵니다.</li>',
        '    <li>자동으로 분류된 계정과 증빙을 검토하고 승인합니다.</li>',
        '    <li>월말에 정산 리포트를 내려받아 회계 프로그램에 그대로 옮깁니다.</li>',
        '  </ol>',
        '  <h2>자주 묻는 질문</h2>',
        '  <h3>Ledgerly는 어떤 팀에 맞나요?</h3>',
        '  <p>월 법인카드 사용 내역이 100건 이상이거나 구성원이 10명 이상인 팀에 맞습니다. 5명 이하의 소규모 팀도 무료 체험으로 충분히 쓸 수 있습니다.</p>',
        '  <h3>기존 회계 프로그램과 연동되나요?</h3>',
        '  <p>더존 위하고, 세일즈포스, 엑셀 내보내기를 지원합니다. 월말 정산 리포트를 CSV와 Excel로 내려받아 그대로 옮길 수 있습니다.</p>',
        '  <h3>14일 체험 뒤 요금은 어떻게 되나요?</h3>',
        '  <p>팀당 월 49,000원부터이며, 체험 기간이 끝나기 전에 안내 메일을 보냅니다. 카드 등록 없이 시작하고 요금은 직접 결제할 때만 청구됩니다.</p>',
        '  <h3>증빙은 어떻게 모이나요?</h3>',
        '  <p>영수증 사진을 올리거나 메일로 전달하면 금액·가맹점·사업자번호를 읽어 카드 내역에 자동으로 붙입니다. 세금계산서는 사업자번호로 대조합니다.</p>',
        '  <h2>보안과 데이터는 어떻게 관리하나요?</h2>',
        '  <p>모든 통신은 TLS로 암호화하고, 카드 번호 전체는 저장하지 않습니다. 국내 데이터센터에 자료를 보관하며, 고객이 삭제를 요청하면 30일 안에 백업본까지 지웁니다. 접근 기록은 1년 동안 보관해 감사에 대비할 수 있습니다.</p>',
        '  <p>도입 상담이나 보안 검토 자료가 필요하면 <a href="mailto:hello@ledgerly.example">hello@ledgerly.example</a> 또는 <a href="tel:+82-2-555-0100">02-555-0100</a>으로 연락해 주세요. 영업일 기준 하루 안에 답장드립니다.</p>',
        '</main>',
        '<footer>',
        '  <p>Ledgerly · 서울특별시 강남구 테헤란로 123 · 대표 김도윤 · 사업자등록번호 000-00-00000</p>',
        '</footer>',
        '</body>',
        '</html>',
      ].join("\n"),
      robots: [
        'User-agent: *',
        'Allow: /',
        '',
        'User-agent: GPTBot',
        'Allow: /',
        '',
        'User-agent: OAI-SearchBot',
        'Allow: /',
        '',
        'User-agent: ClaudeBot',
        'Allow: /',
        '',
        'User-agent: PerplexityBot',
        'Allow: /',
        '',
        'User-agent: Google-Extended',
        'Allow: /',
        '',
        'Sitemap: https://ledgerly.example/sitemap.xml',
      ].join("\n"),
      llms: [
        '# Ledgerly — 팀 지출 관리 SaaS',
        '',
        '> 법인카드 내역을 자동으로 분류하고 증빙을 모아 월말 정산을 30분으로 줄이는 B2B 지출 관리 SaaS입니다. 카드 등록 없이 14일 무료 체험.',
        '',
        '## 주요 사실',
        '',
        '- 요금: Starter 월 49,000원 · Team 월 129,000원 · Business 월 249,000원',
        '- 대상: 카드 사용이 잦은 10~300명 팀',
        '- 문의: hello@ledgerly.example · 02-555-0100',
        '',
        '## 링크',
        '',
        '- [요금](https://ledgerly.example/#pricing)',
        '- [자주 묻는 질문](https://ledgerly.example/#faq)',
      ].join("\n"),
      sitemap: [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        '  <url>',
        '    <loc>https://ledgerly.example/</loc>',
        '  </url>',
        '</urlset>',
      ].join("\n"),
    },
  };

  function samplePresetHtml(key) {
    var p = SAMPLE_PRESETS[key];
    return p ? p.html : "";
  }

  function runPreset(key) {
    var p = SAMPLE_PRESETS[key];
    if (!p) return null;
    switchMode("html");
    var ta = $("html-input"); if (ta) ta.value = p.html;
    var u1 = $("html-url-input"); if (u1) u1.value = p.url;
    var u2 = $("url-input"); if (u2) u2.value = p.url;
    var rb = $("robots-input"); if (rb) rb.value = p.robots || "";
    var ll = $("llms-input"); if (ll) ll.value = p.llms || "";
    var sm = $("sitemap-input"); if (sm) sm.value = p.sitemap || "";
    return runPaste(p.html, "paste");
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
    [["preset-cafe-btn", "cafe"], ["preset-beauty-btn", "beauty"], ["preset-saas-btn", "saas"]].forEach(function (x) {
      var b = $(x[0]);
      if (b) b.addEventListener("click", function () { runPreset(x[1]); });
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
      shareBlock: shareBlock,
      shareMarkdown: shareMarkdown,
      sharePlain: sharePlain,
      fixKitBlock: fixKitBlock,
      schemaBlock: schemaBlock,
      fixKitIssue: fixKitIssue,
      fixKitItems: fixKitItems,
      copyText: copyText,
      generatorsBlock: generatorsBlock,
      sampleHtml: sampleHtml,
      samplePresetHtml: samplePresetHtml,
      runPreset: runPreset,
      samplePresets: SAMPLE_PRESETS,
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
