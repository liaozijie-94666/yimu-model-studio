/* 衣模 YIMU — 站点通用脚本（无依赖、无构建） */
(function () {
  "use strict";

  /* ---------- 对比滑尺 ---------- */
  var cmp = document.getElementById("compare");
  var range = document.getElementById("compareRange");

  if (cmp && range) {
    var sync = function () {
      cmp.style.setProperty("--pos", range.value + "%");
    };
    range.addEventListener("input", sync);
    range.addEventListener("change", sync);
    // 键盘：range 原生支持左右方向键，无需额外处理
    sync();
  }

  /* ---------- toast ---------- */
  var host = document.getElementById("toastHost");
  var toast = function (message, isError) {
    if (!host) return;
    var el = document.createElement("div");
    el.className = "toast" + (isError ? " toast--err" : "");
    el.textContent = message;
    host.appendChild(el);
    window.setTimeout(function () {
      el.style.opacity = "0";
      el.style.transform = "translateY(6px)";
      el.style.transition = "opacity .25s, transform .25s";
      window.setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 260);
    }, isError ? 4200 : 2600);
  };

  /* ---------- 复制文本 ---------- */
  var copyText = function (text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "readonly");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        ok ? resolve() : reject(new Error("copy failed"));
      } catch (err) {
        reject(err);
      }
    });
  };

  window.YIMU = { toast: toast, copyText: copyText };
})();
