/* 衣模 YIMU — 旧浏览器兜底提示（ES5 写法，保证 IE11 下也能解析）
   检测到 IE / 缺少现代网页能力时，在页面顶部插入一条内联样式的提示，
   避免在老引擎里只剩一个放大的图标、看不到任何可用入口。 */
(function () {
  "use strict";

  var ua = navigator.userAgent || "";
  var isIE = /MSIE |Trident\//.test(ua);
  var hasModern =
    typeof window.Promise !== "undefined" &&
    typeof window.fetch === "function" &&
    typeof window.CSS !== "undefined" &&
    typeof document.querySelector === "function";

  if (!isIE && hasModern) return;

  function showBanner() {
    var root = document.body || document.documentElement;
    if (!root) return;
    var b = document.createElement("div");
    b.setAttribute(
      "style",
      "max-width:560px;margin:24px auto;padding:20px;font:15px/1.7 -apple-system,'PingFang SC','Microsoft YaHei',sans-serif;background:#fff8ec;color:#24211c;border:1px solid #d9c9a8;border-radius:12px;box-sizing:border-box;"
    );
    b.innerHTML =
      "<b>当前浏览器版本过旧，页面可能显示异常。</b><br>" +
      "本站使用了现代网页技术，请改用 Edge、Chrome 等现代浏览器打开；若你在用兼容模式，可在地址栏右侧的模式切换里选择「极速 / 标准模式」后刷新页面。";
    root.insertBefore(b, root.firstChild);
  }

  if (document.body) {
    showBanner();
  } else {
    document.addEventListener("DOMContentLoaded", showBanner);
  }
})();
