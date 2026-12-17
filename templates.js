/* templates.js — templates.html 의 '복사' 버튼만 담당한다.
 *
 *  · 실행 코드는 이 파일 하나뿐이다(CSP script-src 'self').
 *  · 클립보드 API 가 막힌 브라우저(http·구형)에서는 상자 전체를 선택해 직접 복사하도록 안내한다.
 *  · 서버도 계정도 필요 없다. 아무것도 전송하지 않는다.
 */
(function () {
  "use strict";

  function selectNode(node) {
    try {
      var range = document.createRange();
      range.selectNodeContents(node);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    } catch (e) {
      return false;
    }
  }

  function fallback(node, btn) {
    selectNode(node);
    btn.textContent = "직접 복사(Ctrl/⌘+C)";
    btn.classList.add("done");
    window.setTimeout(function () {
      btn.textContent = "복사";
      btn.classList.remove("done");
    }, 2400);
  }

  function flash(btn, word) {
    btn.textContent = word;
    btn.classList.add("done");
    window.setTimeout(function () {
      btn.textContent = "복사";
      btn.classList.remove("done");
    }, 1600);
  }

  function copy(text, node, btn) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        flash(btn, "복사됨");
      }, function () {
        fallback(node, btn);
      });
      return;
    }
    // Clipboard API 가 없는 브라우저: 임시 textarea + execCommand
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) {
        flash(btn, "복사됨");
        return;
      }
    } catch (e) {
      /* 아래 fallback 으로 */
    }
    fallback(node, btn);
  }

  document.addEventListener("click", function (ev) {
    var el = ev.target;
    var btn = null;
    while (el && el !== document) {
      if (el.nodeType === 1 && el.hasAttribute && el.hasAttribute("data-copy")) {
        btn = el;
        break;
      }
      el = el.parentNode;
    }
    if (!btn) return;
    var id = btn.getAttribute("data-copy");
    var box = document.getElementById(id);
    if (!box) return;
    ev.preventDefault();
    copy(box.textContent, box, btn);
  });

  // 코드 상자를 누르면 전체가 선택되게 (복사 권한이 없는 환경의 대비책)
  document.addEventListener("click", function (ev) {
    var el = ev.target;
    if (!el || !el.id || el.tagName !== "CODE") return;
    if (el.parentNode && el.parentNode.tagName === "PRE") selectNode(el);
  });
})();
