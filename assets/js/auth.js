/* 衣模 YIMU — 门禁页登录 / 注册接线（index.html）
   本机存档能力由 db.js 提供；登录成功后跳转工作台。未配置云端时，仍可走「游客进入」。 */
(function () {
  "use strict";

  var DB = window.YIMU_DB || null;
  var mode = "signin";

  var el = {
    form: document.getElementById("authForm"),
    email: document.getElementById("authEmail"),
    password: document.getElementById("authPassword"),
    fieldPassword: document.getElementById("fieldPassword"),
    error: document.getElementById("authError"),
    submit: document.getElementById("authSubmit"),
    forgotRow: document.getElementById("forgotRow"),
    backToSignin: document.getElementById("backToSignin"),
    tabs: document.querySelector(".auth-tabs"),
    title: document.getElementById("gateTitle"),
    lead: document.getElementById("gateLead")
  };

  var toast = (window.YIMU && window.YIMU.toast) || function () {};

  function setMode(next) {
    mode = next;
    Array.prototype.forEach.call(document.querySelectorAll(".auth-tabs__btn"), function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-mode") === mode);
    });

    var isForgot = mode === "forgot";
    if (el.fieldPassword) el.fieldPassword.hidden = isForgot;
    if (el.forgotRow) el.forgotRow.hidden = isForgot;
    if (el.backToSignin) el.backToSignin.hidden = !isForgot;
    if (el.tabs) el.tabs.hidden = isForgot;
    if (el.submit) el.submit.textContent = isForgot ? "发送重置邮件" : (mode === "signin" ? "登录" : "注册");
    if (el.password) el.password.autocomplete = mode === "signin" ? "current-password" : "new-password";
    if (el.error) el.error.textContent = "";

    if (el.title) {
      el.title.textContent = isForgot ? "找回密码" : "登录 / 注册";
    }
    if (el.lead) {
      el.lead.textContent = isForgot
        ? "输入注册时用的邮箱，我们给你发一封重置链接邮件；点链接回到本站即可设置新密码。"
        : "登录后把生成记录归档到账号，换设备也能查看；也可以先以游客身份进入工作台。";
    }
  }

  function friendlyAuthError(err) {
    var msg = (err && err.message) || "";
    if (/Invalid login credentials/i.test(msg)) return "邮箱或密码不正确";
    if (/Email not confirmed/i.test(msg)) return "注册成功，但邮箱还没确认，先去收件箱点确认链接";
    if (/already registered/i.test(msg)) return "这个邮箱已经注册过了，直接登录";
    if (/weak password/i.test(msg)) return "密码太弱，至少 6 位";
    if (/rate limit/i.test(msg)) return "操作太频繁，稍等一会儿再试";
    if (/Failed to fetch|NetworkError|Load failed|TypeError|fetch/i.test(msg)) return "认证服务暂时连不上（项目可能已暂停或网络受限），请稍后重试，或先点「游客进入工作台」";
    return msg || "操作失败，请重试";
  }

  /* 第一次来的人（无论登录还是游客）都直接进工作台的新手教程；看过的人按原样进工作台 */
  function tourSeen() {
    try { return window.localStorage.getItem("yimu.tourDone") === "1"; } catch (e) { return false; }
  }

  function studioHref() {
    return tourSeen() ? "studio.html" : "studio.html?tour=1";
  }

  function goStudio() {
    window.location.href = studioHref();
  }

  function markSignedIn(user) {
    var guest = document.getElementById("guestEnter");
    if (!guest) return;
    var email = (user && user.email) || "";
    guest.textContent = email ? "以 " + email + " 进入工作台" : "进入工作台";
    guest.setAttribute("href", studioHref());
  }

  function submitAuth(event) {
    event.preventDefault();
    if (!DB || !DB.configured) {
      if (el.error) el.error.textContent = "云端登录暂不可用，可以先点「游客进入工作台」";
      return;
    }
    var email = (el.email.value || "").trim();
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      if (el.error) el.error.textContent = "请填写合法的邮箱地址";
      return;
    }

    /* 忘记密码：发重置链接邮件，不返回原密码 */
    if (mode === "forgot") {
      if (el.submit) el.submit.disabled = true;
      if (el.error) el.error.textContent = "";
      DB.resetPassword(email)
        .then(function () {
          toast("重置链接已发到邮箱，点链接设新密码");
          setMode("signin");
        })
        .catch(function (err) {
          if (el.error) el.error.textContent = friendlyAuthError(err);
        })
        .then(function () {
          if (el.submit) el.submit.disabled = false;
        });
      return;
    }

    var password = el.password.value || "";
    if (password.length < 6) {
      if (el.error) el.error.textContent = "密码至少 6 位";
      return;
    }
    if (el.submit) el.submit.disabled = true;
    if (el.error) el.error.textContent = "";

    var action = mode === "signin" ? DB.signIn(email, password) : DB.signUp(email, password);
    action
      .then(function (data) {
        if (mode === "signup" && (!data || !data.session)) {
          toast("注册成功，请到邮箱确认后再登录");
          setMode("signin");
          return;
        }
        toast(mode === "signin" ? "登录成功" : "注册成功");
        goStudio();
      })
      .catch(function (err) {
        if (el.error) el.error.textContent = friendlyAuthError(err);
      })
      .then(function () {
        if (el.submit) el.submit.disabled = false;
      });
  }

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll(".auth-tabs__btn"), function (btn) {
      btn.addEventListener("click", function () {
        setMode(btn.getAttribute("data-mode"));
      });
    });
    if (el.form) el.form.addEventListener("submit", submitAuth);

    var forgotLink = document.getElementById("forgotLink");
    if (forgotLink) {
      forgotLink.addEventListener("click", function (e) {
        e.preventDefault();
        setMode("forgot");
      });
    }
    if (el.backToSignin) {
      el.backToSignin.addEventListener("click", function (e) {
        e.preventDefault();
        setMode("signin");
      });
    }

    /* 已看过教程就把入口指回普通工作台，没看过则带上 ?tour=1 */
    var guest = document.getElementById("guestEnter");
    if (guest) guest.setAttribute("href", studioHref());

    /* 已有登录态也不自动跳走：根路径始终先显示登录页，只把按钮文案换掉 */
    if (DB && DB.onAuth) {
      DB.onAuth(function (user) {
        if (user) markSignedIn(user);
      });
    }
  }

  function boot() {
    DB = window.YIMU_DB || null;
    bind();
  }

  if (window.YIMU_DB) {
    boot();
  } else {
    document.addEventListener("yimu:db-ready", boot);
  }
})();
