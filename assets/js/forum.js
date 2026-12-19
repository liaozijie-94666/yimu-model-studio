/* 衣模 YIMU — 社区论坛：列表 / 搜索 / 分类 / 点赞 / 评论 / 发帖 */
(function () {
  "use strict";

  var DB = null;
  var authUser = null;

  var CATEGORIES = ["穿搭分享", "单品展示", "求搭配建议", "上新预告", "日常闲聊"];
  var MAX_IMAGES = 4;

  var state = {
    q: "",
    category: "全部",
    sort: "latest",
    posts: [],
    liked: {},
    detail: null,
    comments: [],
    ready: false,
    net: { status: "idle", query: "", images: [], message: "" }
  };
  var draftImages = [];
  var selectedCategory = CATEGORIES[0];
  var authMode = "signin";
  var pendingEditorAfterLogin = false;

  var CFG = window.YIMU_CONFIG || {};
  var toast = (window.YIMU && window.YIMU.toast) || function () {};

  function $(id) { return document.getElementById(id); }

  var el = {
    listView: $("forumListView"),
    detailView: $("forumDetailView"),
    search: $("searchInput"),
    sortSeg: $("sortSeg"),
    chips: $("categoryChips"),
    postList: $("postList"),
    flow: $("imageFlow"),
    detailBody: $("detailBody"),
    backToList: $("backToList"),
    openEditor: $("openEditor"),
    editorModal: $("editorModal"),
    editorForm: $("editorForm"),
    editorCategory: $("editorCategory"),
    postTitle: $("postTitle"),
    postTags: $("postTags"),
    postBody: $("postBody"),
    postFile: $("postFile"),
    postThumbs: $("postThumbs"),
    editorError: $("editorError"),
    editorSubmit: $("editorSubmit"),
    authSlot: $("authSlot"),
    authModal: $("authModal"),
    authForm: $("authForm"),
    authEmail: $("authEmail"),
    authPassword: $("authPassword"),
    authError: $("authError"),
    authSubmit: $("authSubmit")
  };

  /* ---------- 工具 ---------- */
  function friendly(err) {
    var msg = (err && err.message) || "";
    if (/Invalid login credentials/i.test(msg)) return "邮箱或密码不正确";
    if (/Email not confirmed/i.test(msg)) return "注册成功，但邮箱还没确认，先去收件箱点确认链接";
    if (/already registered/i.test(msg)) return "这个邮箱已经注册过了，直接登录";
    if (/weak password/i.test(msg)) return "密码太弱，至少 6 位";
    if (/rate limit/i.test(msg)) return "操作太频繁，稍等一会儿再试";
    if (/Failed to fetch|NetworkError|Load failed|TypeError|fetch/i.test(msg)) return "服务暂时连不上（网络受限或项目已暂停），请稍后再试";
    return msg || "操作失败，请重试";
  }

  function apiBase() { return (CFG.apiBase || "/api").replace(/\/+$/, ""); }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function relTime(iso) {
    if (!iso) return "";
    var t = new Date(iso).getTime();
    if (isNaN(t)) return "";
    var diff = Date.now() - t;
    var m = Math.floor(diff / 60000);
    if (m < 1) return "刚刚";
    if (m < 60) return m + " 分钟前";
    var h = Math.floor(m / 60);
    if (h < 24) return h + " 小时前";
    var d = Math.floor(h / 24);
    if (d < 30) return d + " 天前";
    return new Date(iso).toLocaleDateString("zh-CN");
  }

  function parseTags(str) {
    return (str || "").split(/[,，、\s]+/).map(function (s) { return s.trim(); })
      .filter(Boolean).slice(0, 5);
  }

  function readImage(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\//.test(file.type)) return reject(new Error("「" + file.name + "」不是图片文件"));
      if (file.size > (CFG.maxFileMB || 8) * 1024 * 1024) return reject(new Error("「" + file.name + "」超过大小限制"));
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var edge = CFG.maxEdge || 1600;
          var scale = Math.min(1, edge / Math.max(img.naturalWidth, img.naturalHeight));
          var cw = Math.max(1, Math.round(img.naturalWidth * scale));
          var ch = Math.max(1, Math.round(img.naturalHeight * scale));
          var cv = document.createElement("canvas");
          cv.width = cw; cv.height = ch;
          var ctx = cv.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          URL.revokeObjectURL(url);
          resolve({ name: file.name, dataUrl: cv.toDataURL("image/jpeg", 0.86) });
        } catch (e) {
          URL.revokeObjectURL(url);
          reject(new Error("这张图处理失败了，换一张试试"));
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("「" + file.name + "」打不开，可能已损坏"));
      };
      img.src = url;
    });
  }

  /* ---------- 登录状态 ---------- */
  function cloudReady() { return DB && DB.cloudReady && DB.cloudReady(); }

  function renderAuth() {
    if (!el.authSlot) return;
    el.authSlot.innerHTML = "";
    if (!cloudReady()) return;

    if (authUser) {
      var badge = document.createElement("span");
      badge.className = "tag tag--ok";
      badge.textContent = authUser.email || "已登录";
      var out = document.createElement("button");
      out.type = "button";
      out.className = "btn btn--sm btn--ghost";
      out.textContent = "退出";
      out.addEventListener("click", function () {
        DB.signOut().then(function () { toast("已退出登录"); });
      });
      el.authSlot.appendChild(badge);
      el.authSlot.appendChild(out);
    } else {
      var open = document.createElement("button");
      open.type = "button";
      open.className = "btn btn--sm btn--primary";
      open.textContent = "登录 / 注册";
      open.addEventListener("click", function () { openAuthModal(); });
      el.authSlot.appendChild(open);
    }
  }

  function requireLogin() {
    if (authUser) return true;
    openAuthModal();
    return false;
  }

  function isOwner(row) {
    return Boolean(authUser && row && row.user_id && String(authUser.id) === String(row.user_id));
  }

  function deletePost(p) {
    if (!requireLogin()) return;
    if (!confirm("删除这条帖子？点赞和评论会一并移除，且不可恢复。")) return;
    DB.forumDeletePost(p.id)
      .then(function () {
        toast("帖子已删除");
        showListView();
        loadList();
      })
      .catch(function (err) { toast(friendly(err), true); });
  }

  function deleteComment(c, p) {
    if (!requireLogin()) return;
    if (!confirm("删除这条评论？")) return;
    DB.forumDeleteComment(c.id)
      .then(function () {
        toast("评论已删除");
        return DB.forumComments(p.id);
      })
      .then(function (commentsData) {
        state.comments = commentsData || [];
        p.comments_count = state.comments.length;
        renderDetail();
      })
      .catch(function (err) { toast(friendly(err), true); });
  }

  /* ---------- 列表 ---------- */
  function loadList() {
    if (!DB || !DB.configured) {
      state.posts = [];
      renderList();
      return;
    }
    /* 云端客户端尚未就绪：先显示加载占位，不把「加载中」误报成「暂不可用」 */
    if (!state.ready || !cloudReady()) {
      state.posts = [];
      renderList();
      return;
    }
    DB.forumList({ q: state.q, category: state.category === "全部" ? null : state.category, sort: state.sort })
      .then(function (res) {
        state.posts = res.posts || [];
        state.liked = res.liked || {};
        renderList();
      })
      .catch(function (err) {
        if (el.postList) el.postList.innerHTML = '<div class="empty"><p>' + friendly(err) + "</p></div>";
      });
  }

  function renderChips() {
    var cats = ["全部"].concat(CATEGORIES);
    el.chips.innerHTML = "";
    cats.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = c;
      b.setAttribute("aria-pressed", String(state.category === c));
      b.addEventListener("click", function () {
        state.category = c;
        renderChips();
        loadList();
      });
      el.chips.appendChild(b);
    });
  }

  function imgGrid(images) {
    var wrap = document.createElement("div");
    wrap.className = "forum-imgs";
    (images || []).forEach(function (g) {
      var src = g.path ? DB.forumPublicUrl(g.path) : g.url;
      if (!src) return;
      var a = document.createElement("a");
      a.className = "forum-imgs__item";
      a.href = src;
      a.target = "_blank";
      a.rel = "noopener";
      var img = document.createElement("img");
      img.src = src;
      img.alt = g.name || "帖子图片";
      img.loading = "lazy";
      a.appendChild(img);
      wrap.appendChild(a);
    });
    return wrap;
  }

  function tagsRow(tags) {
    if (!tags || !tags.length) return null;
    var row = document.createElement("div");
    row.className = "forum-tags";
    tags.forEach(function (t) {
      var s = document.createElement("span");
      s.className = "tag";
      s.textContent = "#" + t;
      row.appendChild(s);
    });
    return row;
  }

  function buildCard(p) {
    var card = document.createElement("article");
    card.className = "forum-card";

    var head = document.createElement("div");
    head.className = "forum-card__head";
    var cat = document.createElement("span");
    cat.className = "tag tag--warn";
    cat.textContent = p.category || "未分类";
    var meta = document.createElement("span");
    meta.className = "small forum-card__meta";
    meta.textContent = (p.author_name || "匿名用户") + " · " + relTime(p.created_at);
    head.appendChild(cat);
    head.appendChild(meta);

    var title = document.createElement("h3");
    title.className = "forum-card__title";
    title.textContent = p.title;

    var body = document.createElement("p");
    body.className = "forum-card__body";
    body.textContent = (p.body || "").length > 120 ? (p.body || "").slice(0, 120) + "…" : (p.body || "");

    card.appendChild(head);
    card.appendChild(title);
    if (p.body) card.appendChild(body);
    if (p.images && p.images.length) card.appendChild(imgGrid(p.images));
    var tags = tagsRow(p.tags);
    if (tags) card.appendChild(tags);

    var foot = document.createElement("div");
    foot.className = "forum-card__foot";

    var liked = !!state.liked[p.id];
    var like = document.createElement("button");
    like.type = "button";
    like.className = "forum-like" + (liked ? " is-liked" : "");
    like.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 20.5 4.6 13a4.4 4.4 0 0 1 0-6.3 4.4 4.4 0 0 1 6.3 0l1.1 1.1 1.1-1.1a4.4 4.4 0 0 1 6.3 0 4.4 4.4 0 0 1 0 6.3Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"></path></svg>';
    var likeCount = document.createElement("span");
    likeCount.textContent = String(p.likes_count || 0);
    like.appendChild(likeCount);
    like.addEventListener("click", function (e) {
      e.stopPropagation();
      toggleLike(p, like, likeCount);
    });

    var comment = document.createElement("button");
    comment.type = "button";
    comment.className = "forum-comment-link";
    comment.textContent = "评论 " + (p.comments_count || 0);
    comment.addEventListener("click", function (e) {
      e.stopPropagation();
      openDetail(p.id);
    });

    foot.appendChild(like);
    foot.appendChild(comment);
    if (isOwner(p)) {
      var del = document.createElement("button");
      del.type = "button";
      del.className = "forum-del";
      del.textContent = "删除";
      del.addEventListener("click", function (e) { e.stopPropagation(); deletePost(p); });
      foot.appendChild(del);
    }
    card.appendChild(foot);

    card.addEventListener("click", function () { openDetail(p.id); });
    return card;
  }

  function renderList() {
    renderChips();
    el.postList.innerHTML = "";
    if (!state.posts.length) {
      var empty = document.createElement("div");
      empty.className = "empty";
      var msg;
      if (!DB || !DB.configured) {
        msg = "云端服务暂不可用，暂时无法加载社区内容。";
      } else if (!state.ready) {
        msg = "正在加载社区内容…";
      } else if (!cloudReady()) {
        msg = "云端服务暂不可用，暂时无法加载社区内容。";
      } else if (state.q.trim() || state.category !== "全部") {
        msg = "没有找到相关内容，换个关键词或分类试试。";
      } else {
        msg = "还没有帖子，来发布第一条穿搭分享吧。";
      }
      empty.innerHTML = "<p>" + msg + "</p>";

      /* 站内无匹配且有关键词时，提供手动触发的网上穿搭图片流（不自动调用） */
      if (state.q.trim() && cloudReady()) {
        var netBtn = document.createElement("button");
        netBtn.type = "button";
        netBtn.className = "btn btn--ghost btn--sm net-trigger";
        netBtn.textContent = state.net.status === "loading" ? "正在联网找相关穿搭…" : "看看网上相关穿搭";
        netBtn.disabled = state.net.status === "loading";
        netBtn.addEventListener("click", askImages);
        empty.appendChild(netBtn);
      }
      el.postList.appendChild(empty);
      return;
    }
    if (el.flow) el.flow.hidden = true;
    state.posts.forEach(function (p) { el.postList.appendChild(buildCard(p)); });
  }

  /* ---------- 网上穿搭图片流（站内无匹配时的手动兜底） ---------- */
  function resetNet() {
    state.net = { status: "idle", query: "", images: [], message: "" };
    renderFlow();
  }

  function askImages() {
    var q = state.q.trim();
    if (q.length < 2) { toast("输入至少 2 个字再搜", true); return; }
    state.net = { status: "loading", query: q, images: [], message: "" };
    renderFlow();
    renderList();

    var controller = ("AbortController" in window) ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 20000) : null;

    fetch(apiBase() + "/image-search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: q }),
      signal: controller ? controller.signal : undefined
    })
      .then(function (res) {
        return res.json().then(function (data) { return { ok: res.ok, status: res.status, data: data }; });
      })
      .then(function (r) {
        if (!r.ok) throw new Error((r.data && r.data.error && r.data.error.message) || ("HTTP " + r.status));
        state.net = { status: "done", query: q, images: r.data.images || [], message: "" };
      })
      .catch(function (err) {
        var message = (err && err.name === "AbortError")
          ? "联网搜索超时（20 秒），网络较慢，请稍后重试"
          : friendly(err);
        state.net = { status: "error", query: q, images: [], message: message };
      })
      .then(function () {
        if (timer) clearTimeout(timer);
        renderFlow();
        renderList();
      });
  }

  function renderFlow() {
    var box = el.flow;
    if (!box) return;
    var net = state.net;
    if (net.status === "idle") { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    box.innerHTML = "";

    var head = document.createElement("div");
    head.className = "image-flow__head";

    if (net.status === "loading") {
      head.innerHTML = "<h3>网上相关穿搭</h3><p class=\"small\">正在联网查找「" + escapeHtml(net.query) + "」…</p>";
      box.appendChild(head);
      return;
    }

    if (net.status === "error") {
      head.innerHTML = "<h3>网上相关穿搭</h3><p class=\"small\">" + escapeHtml(net.message) + "</p>";
      var retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn--ghost btn--sm";
      retry.textContent = "重试";
      retry.addEventListener("click", askImages);
      head.appendChild(retry);
      box.appendChild(head);
      return;
    }

    if (!net.images.length) {
      head.innerHTML = "<h3>网上相关穿搭</h3><p class=\"small\">没搜到与「" + escapeHtml(net.query) + "」相关的图片，换个关键词试试。</p>";
      box.appendChild(head);
      return;
    }

    var title = document.createElement("h3");
    title.textContent = "网上相关穿搭 · " + net.query;
    head.appendChild(title);
    box.appendChild(head);

    var grid = document.createElement("div");
    grid.className = "image-flow__grid";
    net.images.forEach(function (it) {
      var a = document.createElement("a");
      a.className = "image-flow__card";
      a.href = it.url || it.thumbnail || it.image || "#";
      a.target = "_blank";
      a.rel = "noopener";

      var wrap = document.createElement("div");
      wrap.className = "image-flow__img-wrap";
      var img = document.createElement("img");
      img.src = it.thumbnail || it.image;
      img.alt = it.title || "穿搭图片";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.onerror = function () {
        // 缩略图挂掉时先尝试原图地址，仍失败再标记为占位
        if (it.image && img.src !== it.image) { img.src = it.image; return; }
        wrap.classList.add("is-broken");
      };
      wrap.appendChild(img);

      var meta = document.createElement("div");
      meta.className = "image-flow__meta";
      var t = document.createElement("span");
      t.className = "image-flow__title";
      t.textContent = it.title || "穿搭图片";
      var s = document.createElement("span");
      s.className = "image-flow__source";
      s.textContent = it.source || "";
      meta.appendChild(t);
      meta.appendChild(s);

      a.appendChild(wrap);
      a.appendChild(meta);
      grid.appendChild(a);
    });
    box.appendChild(grid);

    var note = document.createElement("p");
    note.className = "image-flow__note small";
    note.textContent = "图片来自公开网络，仅供穿搭参考，版权归原作者与来源页面所有；点击卡片可查看来源。";
    box.appendChild(note);
  }

  /* ---------- 详情 ---------- */
  function showDetailView() {
    el.listView.hidden = true;
    el.detailView.hidden = false;
  }

  function showListView() {
    el.detailView.hidden = true;
    el.listView.hidden = false;
    state.detail = null;
    state.comments = [];
  }

  function openDetail(id) {
    if (!DB || !DB.configured || !cloudReady()) { toast("云端服务暂不可用", true); return; }
    DB.forumGet(id)
      .then(function (p) {
        state.detail = p;
        return DB.forumComments(id);
      })
      .then(function (comments) {
        state.comments = comments || [];
        showDetailView();
        renderDetail();
      })
      .catch(function (err) { toast(friendly(err), true); });
  }

  function renderDetail() {
    var p = state.detail;
    el.detailBody.innerHTML = "";
    if (!p) return;

    var card = document.createElement("article");
    card.className = "forum-card forum-card--detail";

    var head = document.createElement("div");
    head.className = "forum-card__head";
    var cat = document.createElement("span");
    cat.className = "tag tag--warn";
    cat.textContent = p.category || "未分类";
    var meta = document.createElement("span");
    meta.className = "small forum-card__meta";
    meta.textContent = (p.author_name || "匿名用户") + " · " + relTime(p.created_at);
    head.appendChild(cat); head.appendChild(meta);

    var title = document.createElement("h2");
    title.className = "forum-card__title";
    title.textContent = p.title;

    card.appendChild(head);
    card.appendChild(title);

    if (p.body) {
      var body = document.createElement("p");
      body.className = "forum-detail__body";
      body.textContent = p.body;
      card.appendChild(body);
    }
    if (p.images && p.images.length) card.appendChild(imgGrid(p.images));
    var tags = tagsRow(p.tags);
    if (tags) card.appendChild(tags);

    var foot = document.createElement("div");
    foot.className = "forum-card__foot";
    var liked = !!state.liked[p.id];
    var like = document.createElement("button");
    like.type = "button";
    like.className = "forum-like" + (liked ? " is-liked" : "");
    like.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 20.5 4.6 13a4.4 4.4 0 0 1 0-6.3 4.4 4.4 0 0 1 6.3 0l1.1 1.1 1.1-1.1a4.4 4.4 0 0 1 6.3 0 4.4 4.4 0 0 1 0 6.3Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"></path></svg>';
    var likeCount = document.createElement("span");
    likeCount.textContent = String(p.likes_count || 0);
    like.appendChild(likeCount);
    like.addEventListener("click", function () { toggleLike(p, like, likeCount); });
    foot.appendChild(like);
    if (isOwner(p)) {
      var del = document.createElement("button");
      del.type = "button";
      del.className = "forum-del";
      del.textContent = "删除帖子";
      del.addEventListener("click", function () { deletePost(p); });
      foot.appendChild(del);
    }
    card.appendChild(foot);

    el.detailBody.appendChild(card);

    /* 评论区 */
    var comments = document.createElement("section");
    comments.className = "forum-comments";
    var ch = document.createElement("h3");
    ch.className = "forum-comments__title";
    ch.textContent = "评论 " + state.comments.length;
    comments.appendChild(ch);

    var list = document.createElement("div");
    list.className = "forum-comments__list";
    if (!state.comments.length) {
      var empty = document.createElement("p");
      empty.className = "small";
      empty.style.color = "var(--muted)";
      empty.textContent = "还没有评论，来说两句吧。";
      list.appendChild(empty);
    }
    state.comments.forEach(function (c) {
      var item = document.createElement("div");
      item.className = "forum-comment";
      var top = document.createElement("div");
      top.className = "forum-comment__top";
      var name = document.createElement("span");
      name.className = "forum-comment__author";
      name.textContent = c.author_name || "匿名用户";
      var time = document.createElement("span");
      time.className = "small";
      time.textContent = relTime(c.created_at);
      top.appendChild(name); top.appendChild(time);
      if (isOwner(c)) {
        var delC = document.createElement("button");
        delC.type = "button";
        delC.className = "forum-del forum-del--sm";
        delC.textContent = "删除";
        delC.addEventListener("click", function () { deleteComment(c, p); });
        top.appendChild(delC);
      }
      var txt = document.createElement("p");
      txt.className = "forum-comment__body";
      txt.textContent = c.body;
      item.appendChild(top); item.appendChild(txt);
      list.appendChild(item);
    });
    comments.appendChild(list);

    var form = document.createElement("form");
    form.className = "forum-comment__form";
    var input = document.createElement("input");
    input.className = "text-input";
    input.type = "text";
    input.maxLength = 500;
    input.placeholder = authUser ? "写下你的评论…" : "登录后参与评论";
    input.value = "";
    var send = document.createElement("button");
    send.type = "submit";
    send.className = "btn btn--sm btn--primary";
    send.textContent = "发送";
    form.appendChild(input); form.appendChild(send);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!requireLogin()) return;
      var text = input.value.trim();
      if (!text) { toast("评论内容不能为空", true); return; }
      DB.forumAddComment(p.id, text)
        .then(function () {
          toast("评论已发布");
          return DB.forumComments(p.id);
        })
        .then(function (commentsData) {
          state.comments = commentsData || [];
          p.comments_count = state.comments.length;
          renderDetail();
        })
        .catch(function (err) { toast(friendly(err), true); });
    });
    comments.appendChild(form);
    el.detailBody.appendChild(comments);
  }

  /* ---------- 点赞 ---------- */
  function toggleLike(p, likeBtn, countEl) {
    if (!requireLogin()) return;
    var liked = !!state.liked[p.id];
    DB.forumToggleLike(p.id, liked)
      .then(function () {
        state.liked[p.id] = !liked;
        p.likes_count = Math.max(0, (p.likes_count || 0) + (liked ? -1 : 1));
        if (likeBtn) likeBtn.classList.toggle("is-liked", !liked);
        if (countEl) countEl.textContent = String(p.likes_count || 0);
        if (DB && DB.localFavoriteToggle) {
          DB.localFavoriteToggle(p.id, { title: p.title || "" });
        }
      })
      .catch(function (err) { toast(friendly(err), true); });
  }

  /* ---------- 发帖编辑器 ---------- */
  function renderEditorCategories() {
    el.editorCategory.innerHTML = "";
    CATEGORIES.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = c;
      b.setAttribute("aria-pressed", String(selectedCategory === c));
      b.addEventListener("click", function () {
        selectedCategory = c;
        renderEditorCategories();
      });
      el.editorCategory.appendChild(b);
    });
  }

  function renderThumbs() {
    el.postThumbs.innerHTML = "";
    draftImages.forEach(function (g, i) {
      var t = document.createElement("div");
      t.className = "thumb";
      var img = document.createElement("img");
      img.src = g.dataUrl;
      img.alt = g.name;
      var del = document.createElement("button");
      del.type = "button";
      del.className = "thumb__del";
      del.textContent = "删";
      del.addEventListener("click", function () {
        draftImages.splice(i, 1);
        renderThumbs();
        persistDraft();
      });
      t.appendChild(img);
      t.appendChild(del);
      el.postThumbs.appendChild(t);
    });
  }

  function gatherDraft() {
    return {
      title: el.postTitle.value || "",
      body: el.postBody.value || "",
      tags: parseTags(el.postTags.value),
      category: selectedCategory,
      images: draftImages
    };
  }

  function persistDraft() {
    if (DB && DB.localDraftSave) DB.localDraftSave(gatherDraft());
  }

  function restoreDraft() {
    if (!DB || !DB.localDraftLoad) return;
    DB.localDraftLoad().then(function (d) {
      if (!d) return;
      el.postTitle.value = d.title || "";
      el.postBody.value = d.body || "";
      el.postTags.value = (d.tags || []).join("，");
      selectedCategory = d.category || CATEGORIES[0];
      draftImages = d.images || [];
      renderEditorCategories();
      renderThumbs();
    });
  }

  function openEditor() {
    if (!requireLogin()) { pendingEditorAfterLogin = true; return; }
    renderEditorCategories();
    renderThumbs();
    if (el.editorError) el.editorError.textContent = "";
    el.editorModal.hidden = false;
    restoreDraft();
  }

  function closeEditor() {
    persistDraft();
    el.editorModal.hidden = true;
  }

  function onPickFiles(list) {
    var files = Array.prototype.slice.call(list || []);
    files.forEach(function (file) {
      if (draftImages.length >= MAX_IMAGES) { toast("最多上传 " + MAX_IMAGES + " 张图片", true); return; }
      readImage(file)
        .then(function (img) {
          draftImages.push(img);
          renderThumbs();
          persistDraft();
        })
        .catch(function (err) { toast(err.message || err, true); });
    });
    el.postFile.value = "";
  }

  function submitPost(e) {
    e.preventDefault();
    var title = (el.postTitle.value || "").trim();
    var body = (el.postBody.value || "").trim();
    var tags = parseTags(el.postTags.value);
    if (!title) { el.editorError.textContent = "请填写标题"; return; }
    if (!body && !draftImages.length) { el.editorError.textContent = "写点正文，或至少上传一张图片"; return; }

    el.editorSubmit.disabled = true;
    el.editorError.textContent = "";
    DB.forumCreate({ title: title, body: body, category: selectedCategory, tags: tags, images: draftImages })
      .then(function () {
        toast("帖子已发布");
        draftImages = [];
        el.editorForm.reset();
        if (DB && DB.localDraftClear) DB.localDraftClear();
        el.editorModal.hidden = true;
        showListView();
        loadList();
      })
      .catch(function (err) { el.editorError.textContent = friendly(err); })
      .then(function () { el.editorSubmit.disabled = false; });
  }

  /* ---------- 登录 / 注册弹窗 ---------- */
  function openAuthModal() {
    if (!el.authModal) return;
    el.authModal.hidden = false;
    if (el.authError) el.authError.textContent = "";
    if (el.authEmail) el.authEmail.focus();
  }
  function closeAuthModal() { el.authModal.hidden = true; }

  function setAuthMode(mode) {
    authMode = mode;
    Array.prototype.forEach.call(el.authModal.querySelectorAll(".auth-tabs__btn"), function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-mode") === mode);
    });
    if (el.authSubmit) el.authSubmit.textContent = mode === "signin" ? "登录" : "注册";
    if (el.authPassword) el.authPassword.autocomplete = mode === "signin" ? "current-password" : "new-password";
    if (el.authError) el.authError.textContent = "";
  }

  function submitAuth(e) {
    e.preventDefault();
    if (!DB || !DB.configured) { el.authError.textContent = "云端登录暂不可用"; return; }
    var email = (el.authEmail.value || "").trim();
    var password = el.authPassword.value || "";
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { el.authError.textContent = "请填写合法的邮箱地址"; return; }
    if (password.length < 6) { el.authError.textContent = "密码至少 6 位"; return; }
    el.authSubmit.disabled = true;
    el.authError.textContent = "";
    var action = authMode === "signin" ? DB.signIn(email, password) : DB.signUp(email, password);
    action
      .then(function (data) {
        if (authMode === "signup" && (!data || !data.session)) {
          toast("注册成功，请到邮箱确认后再登录");
          setAuthMode("signin");
          return;
        }
        toast(authMode === "signin" ? "登录成功" : "注册成功");
        closeAuthModal();
        if (pendingEditorAfterLogin) { pendingEditorAfterLogin = false; openEditor(); }
      })
      .catch(function (err) { el.authError.textContent = friendly(err); })
      .then(function () { el.authSubmit.disabled = false; });
  }

  /* ---------- 绑定 ---------- */
  function bind() {
    if (el.openEditor) el.openEditor.addEventListener("click", openEditor);
    if (el.backToList) el.backToList.addEventListener("click", showListView);

    if (el.search) el.search.addEventListener("input", function () {
      state.q = el.search.value;
      if (DB && DB.localSettingsSet) DB.localSettingsSet("lastSearch", state.q);
      resetNet();
      loadList();
    });
    if (el.sortSeg) el.sortSeg.addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (!b) return;
      state.sort = b.getAttribute("data-sort");
      Array.prototype.forEach.call(el.sortSeg.querySelectorAll("button"), function (x) {
        x.setAttribute("aria-pressed", String(x === b));
      });
      loadList();
    });

    if (el.editorForm) el.editorForm.addEventListener("submit", submitPost);
    [el.postTitle, el.postBody, el.postTags].forEach(function (inp) {
      if (inp) inp.addEventListener("input", persistDraft);
    });
    if (el.postFile) el.postFile.addEventListener("change", function () { onPickFiles(el.postFile.files); });

    if (el.authModal) {
      el.authModal.addEventListener("click", function (e) {
        if (e.target && e.target.hasAttribute("data-close")) closeAuthModal();
      });
      Array.prototype.forEach.call(el.authModal.querySelectorAll(".auth-tabs__btn"), function (btn) {
        btn.addEventListener("click", function () { setAuthMode(btn.getAttribute("data-mode")); });
      });
    }
    if (el.editorModal) {
      el.editorModal.addEventListener("click", function (e) {
        if (e.target && e.target.hasAttribute("data-close")) closeEditor();
      });
    }
    if (el.authForm) el.authForm.addEventListener("submit", submitAuth);
  }

  function init() {
    DB = window.YIMU_DB || null;
    bind();
    if (DB && DB.localSettingsGet) {
      DB.localSettingsGet("lastSearch", "").then(function (kw) {
        if (kw) { state.q = kw; if (el.search) el.search.value = kw; }
      });
    }
    renderChips();
    renderAuth();
    if (DB && DB.onAuth) {
      DB.onAuth(function (user) {
        authUser = user;
        renderAuth();
        loadList();
      });
    }
    /* 先等云端客户端就绪，再首次拉列表，避免首屏竞态误报「云端暂不可用」 */
    if (DB && DB.whenReady) {
      DB.whenReady()
        .then(function () { state.ready = true; loadList(); })
        .catch(function () { state.ready = true; loadList(); });
    } else {
      state.ready = true;
      loadList();
    }
  }

  if (window.YIMU_DB) {
    init();
  } else {
    document.addEventListener("yimu:db-ready", init);
  }
})();
