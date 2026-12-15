/* 衣模 YIMU — 邮件重置链接落地页：设置新密码
   由登录页「忘记密码」触发的重置邮件链接带恢复会话，这里只负责更新密码并进入工作台。 */
(function () {
  "use strict";

  var DB = window.YIMU_DB || null;
  var el = {
    form: document.getElementById("resetForm"),
    pw: document.getElementById("newPassword"),
    pw2: document.getElementById("newPassword2"),
    error: document.getElementById("resetError"),
    submit: document.getElementById("resetSubmit"),
    email: document.getElementById("resetEmail")
  };

  var toast = (window.YIMU && window.YIMU.toast) || function () {};

  function errText(msg) {
    if (el.error) el.error.textContent = msg;
  }

  function friendly(err) {
    var msg = (err && err.message) || "";
    if (/session|token|invalid|expired|expire/i.test(msg)) return "重置链接已失效或已过期，请回登录页重新点「忘记密码」";
    if (/weak password/i.test(msg)) return "密码太弱，至少 6 位";
    if (/rate limit/i.test(msg)) return "操作太频繁，稍等一会儿再试";
    if (/Failed to fetch|NetworkError|Load failed|TypeError|fetch/i.test(msg)) return "认证服务暂时连不上（项目可能已暂停或网络受限），请稍后重试";
    return msg || "更新失败，请重试";
  }

  function studioHref() {
    var seen = false;
    try { seen = window.localStorage.getItem("yimu.tourDone") === "1"; } catch (e) { seen = false; }
    return seen ? "studio.html" : "studio.html?tour=1";
  }

  function submitReset(event) {
    event.preventDefault();
    var pw = (el.pw.value || "").trim();
    var pw2 = (el.pw2.value || "").trim();
    if (pw.length < 6) { errText("新密码至少 6 位"); return; }
    if (pw !== pw2) { errText("两次输入的密码不一致"); return; }
    if (!DB) { errText("云端服务不可用，请稍后再试"); return; }
    if (!DB.currentUser()) { errText("重置链接已失效或已过期，请回登录页重新点「忘记密码」"); return; }

    el.submit.disabled = true;
    errText("");

    DB.updatePassword(pw)
      .then(function () {
        toast("密码已更新");
        window.location.href = studioHref();
      })
      .catch(function (err) {
        errText(friendly(err));
        el.submit.disabled = false;
      });
  }

  function bind() {
    DB = window.YIMU_DB || null;
    if (DB && DB.onAuth) {
      DB.onAuth(function (user) {
        if (user && el.email) el.email.textContent = user.email || "你的账号";
      });
    }
    if (el.form) el.form.addEventListener("submit", submitReset);
  }

  if (window.YIMU_DB) {
    bind();
  } else {
    document.addEventListener("yimu:db-ready", bind);
  }
})();
