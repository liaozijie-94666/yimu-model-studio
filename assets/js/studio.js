/* 衣模 YIMU — 工作台逻辑（无依赖、无构建）
   流程：上传服装图 → 设定模特与场景 → POST /tryon → 结果网格与下载
   存档：生成记录先落本机 IndexedDB；接入 Supabase 并登录后，自动归档到云端。
   没有配置 apiBase 时走演示模式：流程真实，最终图用 assets/img/after.jpg 代替 */
(function () {
  "use strict";

  var CFG = window.YIMU_CONFIG || {};
  var Y = window.YIMU || {};
  var toast = Y.toast || function () {};
  var copyText = Y.copyText || function () {};

  var LS_KEY = "yimu.apiBase";
  var MAX_GARMENTS = CFG.maxGarments || 5;
  var MAX_MB = CFG.maxFileMB || 8;
  var MAX_EDGE = CFG.maxEdge || 1600;
  var DEMO_IMAGE = "assets/img/after.jpg";

  var SCENES = ["米色影棚", "城市街拍", "咖啡馆", "户外自然光", "纯白底"];
  var RATIOS = [
    { v: "3:4", label: "3:4 竖图" },
    { v: "1:1", label: "1:1 方图" },
    { v: "9:16", label: "9:16 竖屏" }
  ];
  var COUNTS = [1, 2, 4];

  var SCHEMA = [
    { key: "gender", label: "性别", options: ["女", "男"] },
    { key: "age", label: "年龄段", options: ["18–24", "25–30", "31–40"] },
    { key: "body", label: "身形", options: ["纤细", "匀称", "丰腴", "高挑"] },
    { key: "skin", label: "肤色", options: ["冷白", "自然", "小麦", "深棕"] },
    { key: "hair", label: "发型", options: ["长直发", "大波浪", "齐肩短发", "盘发", "短发"] },
    { key: "pose", label: "姿态", options: ["正面站立", "侧身站立", "走路抓拍", "一手扶腰", "坐姿"] }
  ];

  var DEFAULT_MODEL = { gender: "女", age: "25–30", body: "匀称", skin: "自然", hair: "长直发", pose: "正面站立" };
  var DEFAULTS = { model: DEFAULT_MODEL, scene: "米色影棚", ratio: "3:4", count: 2 };

  var state = {
    garments: [],
    model: Object.assign({}, DEFAULT_MODEL),
    scene: DEFAULTS.scene,
    ratio: DEFAULTS.ratio,
    count: DEFAULTS.count,
    busy: false
  };

  var DB = window.YIMU_DB || null;
  var records = [];
  var authUser = null;
  var authMode = "signin";

  /* ---------- DOM ---------- */
  var el = {
    dropzone: document.getElementById("dropzone"),
    fileInput: document.getElementById("fileInput"),
    thumbs: document.getElementById("thumbs"),
    uploadHint: document.getElementById("uploadHint"),
    modelFields: document.getElementById("modelFields"),
    sceneSeg: document.getElementById("sceneSeg"),
    ratioSeg: document.getElementById("ratioSeg"),
    countSeg: document.getElementById("countSeg"),
    promptText: document.getElementById("promptText"),
    promptBox: document.getElementById("promptBox"),
    copyPrompt: document.getElementById("copyPrompt"),
    genBtn: document.getElementById("genBtn"),
    genLabel: document.getElementById("genLabel"),
    genCost: document.getElementById("genCost"),
    resetBtn: document.getElementById("resetBtn"),
    resultPane: document.getElementById("resultPane"),
    resultMeta: document.getElementById("resultMeta"),
    modeBadge: document.getElementById("modeBadge"),
    countBadge: document.getElementById("countBadge"),
    apiInput: document.getElementById("apiInput"),
    apiSave: document.getElementById("apiSave"),
    apiTest: document.getElementById("apiTest"),
    apiClear: document.getElementById("apiClear"),
    apiStatusTag: document.getElementById("apiStatusTag"),
    authSlot: document.getElementById("authSlot"),
    authModal: document.getElementById("authModal"),
    authForm: document.getElementById("authForm"),
    authEmail: document.getElementById("authEmail"),
    authPassword: document.getElementById("authPassword"),
    authError: document.getElementById("authError"),
    authSubmit: document.getElementById("authSubmit"),
    historyList: document.getElementById("historyList"),
    historyMeta: document.getElementById("historyMeta")
  };

  /* ---------- 工具 ---------- */
  function sleep(ms) {
    return new Promise(function (r) { window.setTimeout(r, ms); });
  }

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function uid() {
    return "g" + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
  }

  function getApiBase() {
    var fromLs = "";
    try { fromLs = window.localStorage.getItem(LS_KEY) || ""; } catch (e) { fromLs = ""; }
    var base = fromLs || CFG.apiBase || "";
    return base.replace(/\/+$/, "");
  }

  function fetchDataUrl(url) {
    return fetch(url, { mode: "cors" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.blob();
      })
      .then(function (blob) {
        return new Promise(function (resolve, reject) {
          var fr = new FileReader();
          fr.onload = function () { resolve(fr.result); };
          fr.onerror = function () { reject(fr.error); };
          fr.readAsDataURL(blob);
        });
      });
  }

  function fmtTime(iso) {
    var d = new Date(iso || Date.now());
    if (isNaN(d.getTime())) return "";
    function p(n) { return n < 10 ? "0" + n : "" + n; }
    return p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  /* ---------- 配置渲染 ---------- */
  function renderSeg(container, items, current, onPick) {
    if (!container) return;
    container.innerHTML = "";
    items.forEach(function (item) {
      var value = item.v !== undefined ? item.v : item;
      var label = item.label !== undefined ? item.label : item;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      btn.setAttribute("aria-pressed", value === current ? "true" : "false");
      btn.addEventListener("click", function () {
        onPick(value);
      });
      container.appendChild(btn);
    });
  }

  function renderModelFields() {
    if (!el.modelFields) return;
    el.modelFields.innerHTML = "";
    SCHEMA.forEach(function (field) {
      var wrap = document.createElement("div");
      wrap.className = "field";
      var label = document.createElement("span");
      label.className = "field__label";
      label.innerHTML = "<b>" + field.label + "</b>";
      var seg = document.createElement("div");
      seg.className = "seg";
      wrap.appendChild(label);
      wrap.appendChild(seg);
      el.modelFields.appendChild(wrap);
      renderSeg(seg, field.options, state.model[field.key], function (v) {
        state.model[field.key] = v;
        renderModelFields();
        syncAll();
      });
    });
  }

  function renderChoiceSegs() {
    renderSeg(el.sceneSeg, SCENES, state.scene, function (v) {
      state.scene = v;
      syncAll();
    });
    renderSeg(el.ratioSeg, RATIOS, state.ratio, function (v) {
      state.ratio = v;
      syncAll();
    });
    renderSeg(el.countSeg, COUNTS.map(function (n) {
      return { v: n, label: n + " 张" };
    }), state.count, function (v) {
      state.count = v;
      syncAll();
    });
  }

  /* ---------- 提示词 ---------- */
  function buildPrompt() {
    var m = state.model;
    var lines = [
      "把服装图里的这件衣服穿在模特身上，重新拍一张商品图。",
      "模特：" + m.gender + "性，" + m.age + " 岁，" + m.body + "身形，" + m.skin + "肤色，" + m.hair + "，" + m.pose + "。",
      "场景：" + state.scene + "，光线柔和统一，地面与背景的关系自然。",
      "服装：以第 1 张图为准，保留版型、领口、袖长、腰线、图案、纽扣与走线，颜色不偏移，不添加原图没有的装饰。",
      "构图：人物全身入画，服装是画面主体，" + state.ratio + " 比例，四周留安全边距。",
      "限制：画面里不出现文字、水印、品牌标识或多余配饰。"
    ];
    return lines.join("\n");
  }

  function syncAll() {
    if (el.promptText) el.promptText.textContent = buildPrompt();
    if (el.genLabel) el.genLabel.textContent = state.count + " 张";
    if (el.genCost) el.genCost.textContent = "预计每张 45–55 秒";
    if (el.countBadge) el.countBadge.textContent = "服装图 " + state.garments.length + " / " + MAX_GARMENTS;
    if (el.uploadHint) el.uploadHint.textContent = state.garments.length ? "已上传 " + state.garments.length + " 张" : "最多 " + MAX_GARMENTS + " 张";
    renderChoiceSegs();
    renderModelFields();
  }

  /* ---------- 读图与压缩 ---------- */
  function fileToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\//.test(file.type)) {
        reject(new Error("「" + file.name + "」不是图片文件"));
        return;
      }
      if (file.size > MAX_MB * 1024 * 1024) {
        reject(new Error("「" + file.name + "」超过 " + MAX_MB + "MB"));
        return;
      }
      var url = window.URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
          var cw = Math.max(1, Math.round(img.naturalWidth * scale));
          var ch = Math.max(1, Math.round(img.naturalHeight * scale));
          var cv = document.createElement("canvas");
          cv.width = cw;
          cv.height = ch;
          var ctx = cv.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          window.URL.revokeObjectURL(url);
          resolve(cv.toDataURL("image/jpeg", 0.86));
        } catch (err) {
          window.URL.revokeObjectURL(url);
          reject(new Error("这张图处理失败了，换一张试试"));
        }
      };
      img.onerror = function () {
        window.URL.revokeObjectURL(url);
        reject(new Error("「" + file.name + "」打不开，可能已损坏"));
      };
      img.src = url;
    });
  }

  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList).filter(function (f) {
      return f && /^image\//.test(f.type);
    });
    if (!files.length) return;

    var room = MAX_GARMENTS - state.garments.length;
    if (room <= 0) {
      toast("最多 " + MAX_GARMENTS + " 张，先删掉一张再加", true);
      return;
    }
    var take = files.slice(0, room);
    if (files.length > room) toast("只接收前 " + room + " 张，最多 " + MAX_GARMENTS + " 张", true);

    take.reduce(function (chain, file) {
      return chain.then(function () {
        return fileToDataUrl(file).then(function (dataUrl) {
          state.garments.push({ id: uid(), name: file.name, dataUrl: dataUrl });
          renderThumbs();
          syncAll();
        }).catch(function (err) {
          toast(err.message, true);
        });
      });
    }, Promise.resolve());
  }

  function renderThumbs() {
    if (!el.thumbs) return;
    el.thumbs.innerHTML = "";
    state.garments.forEach(function (g, index) {
      var box = document.createElement("div");
      box.className = "thumb";
      var img = document.createElement("img");
      img.src = g.dataUrl;
      img.alt = g.name;
      box.appendChild(img);

      if (index === 0) {
        var tag = document.createElement("span");
        tag.className = "thumb__tag";
        tag.textContent = "主图";
        box.appendChild(tag);
      }

      var del = document.createElement("button");
      del.type = "button";
      del.className = "thumb__del";
      del.textContent = "删除";
      del.setAttribute("aria-label", "删除 " + g.name);
      del.addEventListener("click", function () {
        state.garments = state.garments.filter(function (x) { return x.id !== g.id; });
        renderThumbs();
        syncAll();
      });
      box.appendChild(del);

      if (index > 0) {
        var main = document.createElement("button");
        main.type = "button";
        main.className = "thumb__main";
        main.textContent = "设为主图";
        main.addEventListener("click", function () {
          var picked = state.garments.splice(index, 1)[0];
          state.garments.unshift(picked);
          renderThumbs();
          syncAll();
        });
        box.appendChild(main);
      }

      el.thumbs.appendChild(box);
    });

    if (el.dropzone) {
      el.dropzone.classList.toggle("is-filled", state.garments.length > 0);
    }
  }

  /* ---------- 结果渲染 ---------- */
  function renderEmpty() {
    el.resultPane.innerHTML =
      '<div class="empty">' +
      '<svg class="empty__glyph" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M4 20V8.5L8 5l3 3.5L14 5l3 3.5L20 5.5V20H4Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"></path>' +
      '<path d="M4 13.5h16" stroke="currentColor" stroke-width="1.2" stroke-dasharray="3 3"></path>' +
      "</svg>" +
      "<p>这里会显示生成结果。先在左边上传至少一张服装图，选好模特与场景，再点「生成」。</p>" +
      "</div>";
  }

  function showProgress(label) {
    el.resultPane.innerHTML =
      '<div class="progress">' +
      '<div class="progress__text"><span id="progLabel">' + esc(label || "准备中…") + '</span><b class="num" id="progPct">0%</b></div>' +
      '<div class="progress__bar"><div class="progress__fill" id="progFill"></div></div>' +
      "</div>" +
      '<p class="small" style="margin-top: 10px;">' +
      (getApiBase() ? "正在通过 " + esc(getApiBase()) + " 调用生成接口。" : "演示模式：流程会真实走动，最终图像用示例图代替。") +
      "</p>";
  }

  function setProgress(pct, label) {
    var fill = document.getElementById("progFill");
    var pctEl = document.getElementById("progPct");
    var labelEl = document.getElementById("progLabel");
    if (fill) fill.style.width = Math.max(0, Math.min(100, pct)) + "%";
    if (pctEl) pctEl.textContent = Math.round(pct) + "%";
    if (labelEl && label) labelEl.textContent = label;
  }

  function normalizeImages(data) {
    var list = (data && data.images) || [];
    if (!Array.isArray(list)) return [];
    return list.map(function (item) {
      if (typeof item === "string") return { url: item };
      if (!item) return null;
      if (item.url) return { url: item.url };
      if (item.dataUrl) return { url: item.dataUrl };
      if (item.b64) return { url: "data:image/png;base64," + item.b64 };
      return null;
    }).filter(Boolean);
  }

  function renderResults(images, meta) {
    var grid = images.map(function (img, i) {
      return (
        '<div class="result">' +
        '<img src="' + esc(img.url) + '" alt="生成结果 ' + (i + 1) + '">' +
        '<div class="result__bar">' +
        '<span class="num">NO.' + (i + 1) + "</span>" +
        '<button type="button" data-dl="' + i + '">下载</button>' +
        "</div>" +
        "</div>"
      );
    }).join("");

    el.resultPane.innerHTML =
      '<div class="results">' + grid + "</div>" +
      (meta && meta.note ? '<p class="small" style="margin-top: 10px;">' + esc(meta.note) + "</p>" : "");

    Array.prototype.forEach.call(el.resultPane.querySelectorAll("[data-dl]"), function (btn) {
      btn.addEventListener("click", function () {
        var idx = Number(btn.getAttribute("data-dl"));
        var img = images[idx];
        if (img) downloadImage(img.url, "yimu-" + stamp() + "-" + (idx + 1) + ".jpg");
      });
    });

    if (el.resultMeta) el.resultMeta.textContent = images.length + " 张 · " + state.ratio;
  }

  function stamp() {
    var d = new Date();
    function p(n) { return n < 10 ? "0" + n : "" + n; }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes());
  }

  function downloadImage(url, name) {
    fetch(url, { mode: "cors" })
      .then(function (res) {
        if (!res.ok) throw new Error("bad status");
        return res.blob();
      })
      .then(function (blob) {
        var a = document.createElement("a");
        a.href = window.URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        window.setTimeout(function () {
          window.URL.revokeObjectURL(a.href);
          if (a.parentNode) a.parentNode.removeChild(a);
        }, 500);
      })
      .catch(function () {
        window.open(url, "_blank", "noopener");
      });
  }

  function renderError(message, canRetry) {
    el.resultPane.innerHTML =
      '<div class="studio-note" style="display: grid; gap: 8px;">' +
      "<span>" + esc(message) + "</span>" +
      "</div>" +
      (canRetry
        ? '<div class="prompt__actions" style="margin-top: 10px;"><button class="btn btn--sm btn--ghost" type="button" id="retryBtn">再试一次</button>' +
          '<button class="btn btn--sm btn--ghost" type="button" id="toDemoBtn">改用演示模式</button></div>'
        : "");
    var retry = document.getElementById("retryBtn");
    if (retry) retry.addEventListener("click", function () { runGenerate(); });
    var toDemo = document.getElementById("toDemoBtn");
    if (toDemo) {
      toDemo.addEventListener("click", function () {
        try { window.localStorage.removeItem(LS_KEY); } catch (e) {}
        if (el.apiInput) el.apiInput.value = "";
        refreshMode();
        toast("已切到演示模式");
        renderEmpty();
      });
    }
    if (el.resultMeta) el.resultMeta.textContent = "生成失败";
  }

  /* ---------- 生成 ---------- */
  function setBusy(busy) {
    state.busy = busy;
    if (el.genBtn) el.genBtn.disabled = busy;
    if (el.resetBtn) el.resetBtn.disabled = busy;
    if (el.fileInput) el.fileInput.disabled = busy;
    if (el.genBtn) {
      var label = el.genBtn.querySelector("#genLabel");
      if (!label) return;
      if (busy) {
        el.genLabel.textContent = "生成中…";
      } else {
        el.genLabel.textContent = state.count + " 张";
      }
    }
  }

  function summaryOf(model, scene) {
    var m = model || state.model;
    return m.gender + "性 · " + m.age + " · " + m.body + " · " + (scene || state.scene);
  }

  /* ---------- 存档：本机 + 云端 ---------- */
  function buildRecord(images, tagged, note) {
    return {
      id: uid(),
      createdAt: new Date().toISOString(),
      provider: tagged || "",
      model: Object.assign({}, state.model),
      scene: state.scene,
      ratio: state.ratio,
      count: state.count,
      prompt: buildPrompt(),
      garments: state.garments.map(function (g) {
        return { name: g.name, dataUrl: g.dataUrl };
      }),
      outputs: images.map(function (img) {
        return { url: img.url, dataUrl: img.dataUrl || null };
      }),
      note: note || "",
      synced: false,
      cloudId: null
    };
  }

  /* 把结果图字节拉下来存成 dataURL，避免 24 小时签名链接过期后本机记录也打不开 */
  function persistOutputBytes(record) {
    return Promise.all(record.outputs.map(function (o) {
      if (o.dataUrl || !o.url) return Promise.resolve();
      return fetchDataUrl(o.url)
        .then(function (dataUrl) { o.dataUrl = dataUrl; })
        .catch(function () { o.dataUrl = null; });
    }));
  }

  function saveRecord(record, localOnly) {
    if (!DB) return;
    persistOutputBytes(record)
      .then(function () { return DB.localSave(record); })
      .then(function () {
        loadHistory();
        /* localOnly：教程示例只留本机，不往账号里传示例图，省存储 */
        if (!localOnly && DB.cloudReady && DB.cloudReady() && DB.currentUser()) {
          archiveToCloud(record);
        }
      })
      .catch(function (err) {
        console.warn("本机存档失败：", err);
      });
  }

  function archiveToCloud(record) {
    DB.cloudSave(record)
      .then(function (cloudId) {
        return DB.localMarkSynced(record.id, cloudId);
      })
      .then(function () { loadHistory(); })
      .catch(function (err) {
        console.warn("云端归档失败，记录仍保存在本机：", err);
        toast("云端归档失败，记录已留在本机", true);
      });
  }

  function runDemo() {
    var stages = [
      [8, "读取服装版型与领型…"],
      [30, "匹配模特身形与站姿…"],
      [56, "重建面料褶皱与光影…"],
      [82, "按 " + state.ratio + " 裁切输出…"],
      [100, "完成"]
    ];
    showProgress(stages[0][1]);
    var i = 0;
    return new Promise(function (resolve) {
      function tick() {
        if (i >= stages.length) {
          resolve();
          return;
        }
        var s = stages[i];
        setProgress(s[0], s[1]);
        i += 1;
        window.setTimeout(tick, i === stages.length ? 320 : 780);
      }
      tick();
    }).then(function () {
      var images = [{ url: DEMO_IMAGE }];
      var note = "演示模式：这张结果是示例图，不是由你上传的服装生成。在「接入真实的生成接口」里填好地址后，同一套流程会走真实生成。";
      renderResults(images, { note: note });
      saveRecord(buildRecord(images, "演示", note));
    });
  }

  function runReal(base) {
    showProgress("上传素材到接口…");
    setProgress(10, "上传素材到接口…");

    var payload = {
      garments: state.garments.map(function (g) {
        return { name: g.name, dataUrl: g.dataUrl };
      }),
      model: state.model,
      scene: state.scene,
      ratio: state.ratio,
      count: state.count,
      prompt: buildPrompt()
    };

    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    /* 实测每张约 45–55 秒（走 Cloudflare 边缘访问方舟，网络占一半），4 张需要 3 分多钟 */
    var timer = controller ? window.setTimeout(function () { controller.abort(); }, 420000) : 0;

    return fetch(base + "/tryon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined
    })
      .then(function (res) {
        if (timer) window.clearTimeout(timer);
        setProgress(60, "正在生成，每张约 45–55 秒…");
        return res.text().then(function (text) {
          var data = null;
          try { data = JSON.parse(text); } catch (e) { data = null; }
          if (!res.ok || (data && data.error)) {
            var msg = (data && data.error && (data.error.message || data.error)) || ("接口返回 HTTP " + res.status);
            throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
          }
          if (!data) throw new Error("接口返回的不是 JSON，检查一下后端输出");
          return data;
        });
      })
      .then(function (data) {
        var images = normalizeImages(data);
        if (!images.length) throw new Error("接口没有返回图片，检查后端 images 字段");
        setProgress(100, "完成");
        var tagged = data.demo ? "演示" : (data.provider || "接口");
        var note = data.demo
          ? "后端返回的是演示图（provider = mock）。换成真实供应商后，这里就是生成结果。"
          : "由 " + (data.provider || "接口") + " 生成" + (data.ms ? "，耗时 " + Math.round(data.ms / 1000) + " 秒" : "") + "。";
        renderResults(images, { note: note });
        saveRecord(buildRecord(images, tagged, note));
      })
      .catch(function (err) {
        if (timer) window.clearTimeout(timer);
        var msg = err && err.name === "AbortError" ? "等待超时（7 分钟），接口没有返回" : (err && err.message) || "生成失败";
        renderError("生成失败：" + msg, true);
      });
  }

  function runGenerate() {
    if (state.busy) return;
    if (!state.garments.length) {
      toast("先上传至少一张服装图", true);
      if (el.dropzone) el.dropzone.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    /* 教程进行中一律走本地演示：不请求 /api/tryon，不花额度 */
    if (tourOn) {
      setBusy(true);
      runTourDemo().then(function () { setBusy(false); });
      return;
    }
    var base = getApiBase();
    setBusy(true);
    if (!base) {
      toast("演示模式：结果会用示例图代替");
      runDemo().then(function () { setBusy(false); });
    } else {
      runReal(base)
        .then(function () { setBusy(false); })
        .catch(function () { setBusy(false); });
    }
  }

  /* 教程专用：假装在生成，用案例 01 的成品图出结果，完全不碰生成接口 */
  function runTourDemo() {
    var stages = [
      [12, "教程：读取这张挂拍图的版型…"],
      [38, "教程：把裙子套到模特的站姿上…"],
      [68, "教程：补光影和面料褶皱…"],
      [92, "教程：按 3:4 裁切输出…"],
      [100, "教程示例已生成"]
    ];
    showProgress(stages[0][1]);
    var i = 0;
    return new Promise(function (resolve) {
      function tick() {
        if (i >= stages.length) { resolve(); return; }
        var s = stages[i];
        setProgress(s[0], s[1]);
        i += 1;
        window.setTimeout(tick, i === stages.length ? 260 : 620);
      }
      tick();
    }).then(function () {
      var images = [{ url: DEMO_IMAGE }, { url: DEMO_IMAGE }];
      var note = "教程示例：这是「案例 01」的成品图，用来演示完整链路，没有调用生成接口，也不消耗额度。";
      renderResults(images, { note: note });
      saveRecord(buildRecord(images, "教程示例", note), true);
      if (tourOn && tourIndex <= 2) tourGo(3);
      toast("教程示例生成好了，往下看最后一步");
    });
  }

  /* ---------- 历史记录 ---------- */
  function recordThumb(record) {
    var o = record.outputs && record.outputs[0];
    if (!o) return "";
    return o.dataUrl || o.url || "";
  }

  function renderHistory() {
    if (!el.historyList) return;
    if (!records.length) {
      el.historyList.innerHTML =
        '<div class="empty history__empty"><p>还没有生成记录。生成后的图会自动存在这里，刷新页面也不会丢。</p></div>';
      return;
    }

    el.historyList.innerHTML = "";
    records.forEach(function (record) {
      var thumb = recordThumb(record);
      var item = document.createElement("button");
      item.type = "button";
      item.className = "history__item";
      item.setAttribute("data-id", record.id);

      var thumbWrap = document.createElement("span");
      thumbWrap.className = "history__thumb";
      if (thumb) {
        var img = document.createElement("img");
        img.src = thumb;
        img.alt = record.scene || "生成结果";
        thumbWrap.appendChild(img);
      }

      var meta = document.createElement("span");
      meta.className = "history__meta";
      var title = document.createElement("span");
      title.className = "history__title";
      title.textContent = summaryOf(record.model, record.scene);
      var sub = document.createElement("span");
      sub.className = "small";
      var tag = record.synced ? "云端" : "本机";
      sub.textContent = fmtTime(record.createdAt) + " · " + (record.outputs ? record.outputs.length : 0) + " 张" + (record.ratio ? " · " + record.ratio : "") + " · " + tag;
      meta.appendChild(title);
      meta.appendChild(sub);

      item.appendChild(thumbWrap);
      item.appendChild(meta);
      item.addEventListener("click", function () { openRecord(record); });
      el.historyList.appendChild(item);
    });
  }

  function openRecord(record) {
    var images = (record.outputs || []).map(function (o) {
      return { url: o.dataUrl || o.url };
    }).filter(function (o) { return o.url; });
    if (!images.length) {
      toast("这条记录里没有可显示的图片", true);
      return;
    }
    state.ratio = record.ratio || state.ratio;
    renderResults(images, { note: record.note || "" });
    prependRecordDetail(record);
    if (el.resultMeta) el.resultMeta.textContent = images.length + " 张 · " + (record.ratio || "");
    el.resultPane.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function garmentUrl(g) {
    return g && (g.dataUrl || g.url) || "";
  }

  function modelChips(model) {
    var m = model || {};
    return SCHEMA.map(function (f) {
      var v = m[f.key];
      return v ? f.label + "：" + v : "";
    }).filter(Boolean);
  }

  /* 在结果区上方补一块「本次生成设定」，回看当时上传的服装与各项选择 */
  function prependRecordDetail(record) {
    if (!el.resultPane) return;

    var garments = record.garments || [];
    var garmentHtml = garments.map(function (g, i) {
      var src = garmentUrl(g);
      if (!src) return "";
      var name = g.name || ("服装 " + (i + 1));
      return (
        '<figure class="rd-garment">' +
        '<img src="' + esc(src) + '" alt="' + esc(name) + '">' +
        '<figcaption>' + esc(name) + "</figcaption>" +
        "</figure>"
      );
    }).join("");

    var metaPairs = [
      ["场景", record.scene],
      ["比例", record.ratio],
      ["张数", record.count ? record.count + " 张" : ""],
      ["来源", record.provider || (record.synced ? "云端" : "本机")]
    ].filter(function (p) { return p[1]; });
    var metaHtml = metaPairs.map(function (p) {
      return '<span class="rd-chip"><b>' + esc(p[0]) + "</b> " + esc(p[1]) + "</span>";
    }).join("");

    var chips = modelChips(record.model);
    var chipsHtml = chips.map(function (c) {
      return '<span class="rd-chip">' + esc(c) + "</span>";
    }).join("");

    var detail = document.createElement("div");
    detail.className = "record-detail";
    detail.innerHTML =
      '<div class="record-detail__head">' +
      '<span class="record-detail__title">本次生成设定</span>' +
      '<span class="small">' + esc(fmtTime(record.createdAt)) + "</span>" +
      "</div>" +
      (garmentHtml ? '<div class="record-detail__garments">' + garmentHtml + "</div>" : "") +
      '<div class="record-detail__meta">' + metaHtml + "</div>" +
      (chipsHtml ? '<div class="record-detail__chips">' + chipsHtml + "</div>" : "") +
      (record.prompt
        ? '<details class="record-detail__prompt"><summary>查看提示词</summary><p>' + esc(record.prompt) + "</p></details>"
        : "");

    el.resultPane.insertBefore(detail, el.resultPane.firstChild);
  }

  function loadHistory() {
    if (!DB) return;
    DB.localList()
      .then(function (locals) {
        var localView = (locals || []).filter(function (r) { return !r.synced; });
        if (DB.cloudReady && DB.cloudReady() && DB.currentUser()) {
          return DB.cloudList()
            .then(function (clouds) {
              records = mergeRecords(clouds, localView);
              renderHistory();
            })
            .catch(function () {
              records = localView;
              renderHistory();
            });
        }
        records = localView;
        renderHistory();
      })
      .catch(function () { renderHistory(); });
  }

  function mergeRecords(clouds, locals) {
    return clouds.concat(locals).sort(function (a, b) {
      return new Date(b.createdAt) - new Date(a.createdAt);
    });
  }

  /* ---------- 登录 / 注册 ---------- */
  function renderAuth() {
    if (!el.authSlot) return;
    el.authSlot.innerHTML = "";

    if (!DB || !DB.cloudReady || !DB.cloudReady()) {
      if (el.historyMeta) el.historyMeta.textContent = "本机存档";
      return;
    }

    if (authUser) {
      var email = authUser.email || "";
      var badge = document.createElement("span");
      badge.className = "tag tag--ok";
      badge.textContent = email;
      var out = document.createElement("button");
      out.type = "button";
      out.className = "btn btn--sm btn--ghost";
      out.textContent = "退出";
      out.addEventListener("click", function () {
        DB.signOut().then(function () { toast("已退出登录"); });
      });
      el.authSlot.appendChild(badge);
      el.authSlot.appendChild(out);
      if (el.historyMeta) el.historyMeta.textContent = "云端 + 本机存档";
    } else {
      var open = document.createElement("button");
      open.type = "button";
      open.className = "btn btn--sm btn--primary";
      open.textContent = "登录 / 注册";
      open.addEventListener("click", openModal);
      el.authSlot.appendChild(open);
      if (el.historyMeta) el.historyMeta.textContent = "本机存档 · 登录后归档到云端";
    }
  }

  function openModal() {
    if (!el.authModal) return;
    el.authModal.hidden = false;
    if (el.authError) el.authError.textContent = "";
    if (el.authEmail) el.authEmail.focus();
  }

  function closeModal() {
    if (el.authModal) el.authModal.hidden = true;
  }

  function setAuthMode(mode) {
    authMode = mode;
    Array.prototype.forEach.call(el.authModal.querySelectorAll(".auth-tabs__btn"), function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-mode") === mode);
    });
    if (el.authSubmit) el.authSubmit.textContent = mode === "signin" ? "登录" : "注册";
    if (el.authPassword) el.authPassword.autocomplete = mode === "signin" ? "current-password" : "new-password";
    if (el.authError) el.authError.textContent = "";
  }

  function friendlyAuthError(err) {
    var msg = (err && err.message) || "";
    if (/Invalid login credentials/i.test(msg)) return "邮箱或密码不正确";
    if (/Email not confirmed/i.test(msg)) return "注册成功，但邮箱还没确认，先去收件箱点确认链接";
    if (/already registered/i.test(msg)) return "这个邮箱已经注册过了，直接登录";
    if (/weak password/i.test(msg)) return "密码太弱，至少 6 位";
    if (/rate limit/i.test(msg)) return "操作太频繁，稍等一会儿再试";
    return msg || "操作失败，请重试";
  }

  function submitAuth(event) {
    event.preventDefault();
    if (!DB || !DB.configured) return;
    var email = (el.authEmail.value || "").trim();
    var password = el.authPassword.value || "";
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      if (el.authError) el.authError.textContent = "请填写合法的邮箱地址";
      return;
    }
    if (password.length < 6) {
      if (el.authError) el.authError.textContent = "密码至少 6 位";
      return;
    }
    if (el.authSubmit) el.authSubmit.disabled = true;
    if (el.authError) el.authError.textContent = "";

    var action = authMode === "signin" ? DB.signIn(email, password) : DB.signUp(email, password);
    action
      .then(function (data) {
        if (authMode === "signup" && (!data || !data.session)) {
          toast("注册成功，请到邮箱确认后再登录");
          setAuthMode("signin");
          return;
        }
        toast(authMode === "signin" ? "登录成功" : "注册成功");
        closeModal();
      })
      .catch(function (err) {
        if (el.authError) el.authError.textContent = friendlyAuthError(err);
      })
      .then(function () {
        if (el.authSubmit) el.authSubmit.disabled = false;
      });
  }

  function bindAuth() {
    if (!DB || !DB.cloudReady || !DB.cloudReady()) return;

    if (el.authModal) {
      el.authModal.addEventListener("click", function (e) {
        if (e.target && e.target.hasAttribute("data-close")) closeModal();
      });
      Array.prototype.forEach.call(el.authModal.querySelectorAll(".auth-tabs__btn"), function (btn) {
        btn.addEventListener("click", function () { setAuthMode(btn.getAttribute("data-mode")); });
      });
    }
    if (el.authForm) el.authForm.addEventListener("submit", submitAuth);

    DB.onAuth(function (user) {
      authUser = user;
      renderAuth();
      loadHistory();
    });
  }

  /* ---------- 接口配置 ---------- */
  function refreshMode() {
    var base = getApiBase();
    if (el.modeBadge) {
      if (base) {
        el.modeBadge.textContent = "已接入接口";
        el.modeBadge.className = "tag tag--ok";
      } else {
        el.modeBadge.textContent = "演示模式";
        el.modeBadge.className = "tag tag--warn";
      }
    }
    if (el.apiStatusTag) {
      if (base) {
        el.apiStatusTag.textContent = "已保存：" + base;
        el.apiStatusTag.className = "tag tag--ok";
      } else {
        el.apiStatusTag.textContent = "未配置";
        el.apiStatusTag.className = "tag";
      }
    }
  }

  function bindDevPanel() {
    if (el.apiInput) el.apiInput.value = getApiBase();

    if (el.apiSave) {
      el.apiSave.addEventListener("click", function () {
        var v = (el.apiInput.value || "").trim().replace(/\/+$/, "");
        if (v && !/^https?:\/\//i.test(v)) {
          toast("地址要以 http:// 或 https:// 开头", true);
          return;
        }
        try {
          if (v) window.localStorage.setItem(LS_KEY, v);
          else window.localStorage.removeItem(LS_KEY);
        } catch (e) {
          toast("这个浏览器不允许保存本地配置，改成在 config.js 里填 apiBase", true);
        }
        refreshMode();
        toast(v ? "已保存，下次生成走真实接口" : "已清空，回到演示模式");
      });
    }

    if (el.apiTest) {
      el.apiTest.addEventListener("click", function () {
        var v = (el.apiInput.value || "").trim().replace(/\/+$/, "");
        if (!v) {
          toast("先填接口地址", true);
          return;
        }
        toast("正在测试连通…");
        fetch(v + "/health", { method: "GET" })
          .then(function (res) {
            if (!res.ok) throw new Error("接口返回 HTTP " + res.status);
            return res.json().catch(function () { return null; });
          })
          .then(function (data) {
            toast("连通正常" + (data && data.provider ? "（provider: " + data.provider + "）" : ""));
          })
          .catch(function (err) {
            toast("连不上：" + err.message, true);
          });
      });
    }

    if (el.apiClear) {
      el.apiClear.addEventListener("click", function () {
        try { window.localStorage.removeItem(LS_KEY); } catch (e) {}
        if (el.apiInput) el.apiInput.value = "";
        refreshMode();
        toast("已清空，回到演示模式");
      });
    }
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    if (el.fileInput) {
      el.fileInput.addEventListener("change", function () {
        addFiles(el.fileInput.value ? el.fileInput.files : []);
        el.fileInput.value = "";
      });
    }

    if (el.dropzone) {
      ["dragenter", "dragover"].forEach(function (name) {
        el.dropzone.addEventListener(name, function (e) {
          e.preventDefault();
          e.stopPropagation();
          el.dropzone.classList.add("is-over");
        });
      });
      ["dragleave", "dragend"].forEach(function (name) {
        el.dropzone.addEventListener(name, function (e) {
          e.preventDefault();
          e.stopPropagation();
          el.dropzone.classList.remove("is-over");
        });
      });
      el.dropzone.addEventListener("drop", function (e) {
        e.preventDefault();
        e.stopPropagation();
        el.dropzone.classList.remove("is-over");
        if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
      });
    }

    if (el.resetBtn) {
      el.resetBtn.addEventListener("click", function () {
        state.model = Object.assign({}, DEFAULTS.model);
        state.scene = DEFAULTS.scene;
        state.ratio = DEFAULTS.ratio;
        state.count = DEFAULTS.count;
        syncAll();
        toast("已恢复默认设定");
      });
    }

    if (el.copyPrompt) {
      el.copyPrompt.addEventListener("click", function () {
        copyText(buildPrompt())
          .then(function () { toast("提示词已复制"); })
          .catch(function () { toast("复制失败，手动选中复制一下吧", true); });
      });
    }

    if (el.genBtn) el.genBtn.addEventListener("click", runGenerate);

    // 键盘快捷键：Ctrl / Cmd + Enter 触发生成
    document.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        runGenerate();
      }
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeModal();
    });
  }

  /* ---------- 新手引导：用首页「案例 01」那张挂拍图走一遍 ---------- */
  var TOUR_KEY = "yimu.tourDone";
  var TOUR_STEPS = [
    {
      sel: "#dropzone",
      title: "第一步：放一张服装图",
      text: "挂拍图、平铺图、详情页截图都行，单张不超过 8MB。上传后会自动压到长边 1600px，商家用手机拍的图也能直接用。",
      sample: true
    },
    {
      sel: ".studio-grid__config",
      title: "第二步：设定模特与场景",
      text: "性别、年龄段、身形、肤色、发型、姿态六项可调，场景五选一。同一批货设一次就够，不用每张重选。"
    },
    {
      sel: "#genBtn",
      title: "第三步：点生成",
      text: "教程里这一下走的是本地演示：用案例图直接给出成品示例，不请求生成接口，也不消耗额度。真实生成每张约 45–55 秒。"
    },
    {
      sel: "#resultPane",
      title: "第四步：预览与下载",
      text: "结果按张排开，点「下载」就存成 jpg，文件名带时间戳，多张不会互相覆盖。"
    },
    {
      sel: "#historyPanel",
      title: "最后：记录会自己留下",
      text: "游客的记录存在本机浏览器，刷新不丢；登录后自动归档到账号，换设备也能找回当时的设定和结果。"
    }
  ];

  var tourEl = {
    box: document.getElementById("tour"),
    spot: document.getElementById("tourSpot"),
    card: document.getElementById("tourCard"),
    step: document.getElementById("tourStep"),
    title: document.getElementById("tourTitle"),
    text: document.getElementById("tourText"),
    extra: document.getElementById("tourExtra"),
    sample: document.getElementById("tourSample"),
    dots: document.getElementById("tourDots"),
    prev: document.getElementById("tourPrev"),
    next: document.getElementById("tourNext"),
    close: document.getElementById("tourClose"),
    skip: document.getElementById("tourSkip"),
    start: document.getElementById("tourStart")
  };
  var tourIndex = 0;
  var tourOn = false;

  function tourStepEl(i) {
    var s = TOUR_STEPS[i];
    return s ? document.querySelector(s.sel) : null;
  }

  function placeSpot() {
    if (!tourOn || !tourEl.spot) return;
    var target = tourStepEl(tourIndex);
    if (!target) return;
    var r = target.getBoundingClientRect();
    var pad = 6;
    /* 目标比屏幕高时（比如整栏设定），框只罩住可见的一段，避免整屏都被点亮 */
    var maxH = window.innerHeight - 150;
    var holeH = Math.min(r.height + pad * 2, Math.max(maxH, 120));
    tourEl.spot.style.top = Math.max(3, r.top - pad) + "px";
    tourEl.spot.style.left = Math.max(3, r.left - pad) + "px";
    tourEl.spot.style.width = (r.width + pad * 2) + "px";
    tourEl.spot.style.height = holeH + "px";

    /* 目标在屏幕下半部时，卡片挪到上方，别挡住它 */
    if (tourEl.card) {
      var lower = r.top + r.height / 2 > window.innerHeight * 0.52;
      tourEl.card.style.top = lower ? "20px" : "auto";
      tourEl.card.style.bottom = lower ? "auto" : "20px";

      /* 宽屏时把卡片放到目标的另一侧，不遮住正在讲的那一栏 */
      var wide = window.innerWidth >= 1080;
      var full = r.width > window.innerWidth * 0.7;
      var cx = r.left + r.width / 2;
      if (!wide || full) {
        tourEl.card.style.left = "50%";
        tourEl.card.style.right = "auto";
        tourEl.card.style.transform = "translateX(-50%)";
      } else if (cx < window.innerWidth / 2) {
        tourEl.card.style.left = "auto";
        tourEl.card.style.right = "24px";
        tourEl.card.style.transform = "none";
      } else {
        tourEl.card.style.left = "24px";
        tourEl.card.style.right = "auto";
        tourEl.card.style.transform = "none";
      }
    }
  }

  function renderTour() {
    var s = TOUR_STEPS[tourIndex];
    if (!s || !tourEl.box) return;
    tourEl.step.textContent = "步骤 " + (tourIndex + 1) + " / " + TOUR_STEPS.length;
    tourEl.title.textContent = s.title;
    tourEl.text.textContent = s.text;
    tourEl.extra.hidden = !s.sample;
    tourEl.prev.disabled = tourIndex === 0;
    tourEl.next.textContent = tourIndex === TOUR_STEPS.length - 1 ? "开始试用" : "下一步";

    tourEl.dots.innerHTML = "";
    TOUR_STEPS.forEach(function (_, i) {
      var d = document.createElement("span");
      d.className = "tour__dot" + (i === tourIndex ? " is-on" : "");
      tourEl.dots.appendChild(d);
    });

    var target = tourStepEl(tourIndex);
    if (target) {
      /* 手动滚动：避开顶部固定导航；目标比屏幕高时贴顶显示，否则居中 */
      var r = target.getBoundingClientRect();
      var absTop = r.top + window.pageYOffset;
      var margin = 92;
      var vh = window.innerHeight;
      var y = r.height > vh * 0.62
        ? absTop - margin
        : absTop - Math.max(margin, (vh - r.height) / 2);
      /* 用 instant 绕过 body 上的 scroll-behavior: smooth，避免引导中滚动动画滞后 */
      try {
        window.scrollTo({ top: Math.max(0, y), behavior: "instant" });
      } catch (e) {
        window.scrollTo(0, Math.max(0, y));
      }
    }
    placeSpot();
    window.requestAnimationFrame(placeSpot);
    window.setTimeout(placeSpot, 240);
  }

  function tourGo(i) {
    if (!tourOn) return;
    tourIndex = Math.max(0, Math.min(TOUR_STEPS.length - 1, i));
    renderTour();
  }

  function startTour() {
    if (!tourEl.box) return;
    tourOn = true;
    tourIndex = 0;
    tourEl.box.hidden = false;
    /* 先把两张案例图放浏览器缓存里，弱网时点开教程不至于白框等图 */
    try {
      new Image().src = "assets/img/before.jpg";
      new Image().src = DEMO_IMAGE;
    } catch (e) {}
    renderTour();
  }

  function endTour(markDone) {
    if (!tourEl.box) return;
    tourOn = false;
    tourEl.box.hidden = true;
    if (markDone) {
      try { window.localStorage.setItem(TOUR_KEY, "1"); } catch (e) {}
    }
  }

  /* 把案例挂拍图直接载进上传区：新手不用自己找图就能跑通全流程 */
  function loadSampleGarment() {
    if (state.garments.length >= MAX_GARMENTS) {
      toast("已经有 " + MAX_GARMENTS + " 张了，先删一张再载入", true);
      return;
    }
    var btn = tourEl.sample;
    if (btn) btn.disabled = true;
    toast("正在载入案例图…");

    /* 弱网/冷启动时第一下可能连不上，自动重试一次再报错 */
    function grab(attempt) {
      return fetch("assets/img/before.jpg")
        .then(function (res) {
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.blob();
        })
        .catch(function (err) {
          if (attempt >= 1) throw err;
          return new Promise(function (r) { window.setTimeout(r, 900); }).then(function () { return grab(attempt + 1); });
        });
    }

    grab(0)
      .then(function (blob) {
        var name = "案例-米色针织裙.jpg";
        var file = new File([blob], name, { type: blob.type || "image/jpeg" });
        return fileToDataUrl(file);
      })
      .then(function (dataUrl) {
        state.garments.push({ id: uid(), name: "案例-米色针织裙.jpg", dataUrl: dataUrl });
        renderThumbs();
        syncAll();
        if (btn) btn.disabled = false;
        toast("案例图已载入，下一步点「生成」就行");
        tourGo(1);
      })
      .catch(function (err) {
        if (btn) btn.disabled = false;
        toast("案例图载入失败：" + err.message + "，可以再点一次或自己上传", true);
      });
  }

  function bindTour() {
    if (!tourEl.box) return;

    tourEl.next.addEventListener("click", function () {
      if (tourIndex >= TOUR_STEPS.length - 1) {
        endTour(true);
        toast("引导看完了，可以自己试了");
        return;
      }
      tourGo(tourIndex + 1);
    });

    tourEl.prev.addEventListener("click", function () { tourGo(tourIndex - 1); });
    tourEl.close.addEventListener("click", function () { endTour(true); });
    if (tourEl.skip) {
      tourEl.skip.addEventListener("click", function () {
        endTour(true);
        toast("已跳过教程，顶部「新手引导」随时可以重看");
      });
    }
    if (tourEl.sample) tourEl.sample.addEventListener("click", loadSampleGarment);
    if (tourEl.start) {
      tourEl.start.addEventListener("click", function () {
        if (!tourOn) startTour();
        else tourGo(0);
      });
    }

    window.addEventListener("scroll", function () {
      if (tourOn) window.requestAnimationFrame(placeSpot);
    }, { passive: true });
    window.addEventListener("resize", function () { if (tourOn) placeSpot(); });

    document.addEventListener("keydown", function (e) {
      if (!tourOn) return;
      if (e.key === "Escape") endTour(true);
      if (e.key === "ArrowRight") tourGo(tourIndex + 1);
      if (e.key === "ArrowLeft") tourGo(tourIndex - 1);
    });
  }

  function maybeAutoTour() {
    var m = /[?&]tour=(\d+)/.exec(window.location.search);
    var seen = false;
    try { seen = window.localStorage.getItem(TOUR_KEY) === "1"; } catch (e) { seen = false; }

    if (m) {
      var n = Math.max(1, Math.min(TOUR_STEPS.length, parseInt(m[1], 10)));
      window.setTimeout(function () {
        startTour();
        tourGo(n - 1);
      }, 300);
    } else if (!seen) {
      window.setTimeout(startTour, 700);
    }
  }

  /* ---------- 启动 ---------- */
  function boot() {
    renderModelFields();
    renderChoiceSegs();
    renderThumbs();
    refreshMode();
    bindDevPanel();
    bind();
    syncAll();
    bindAuth();
    loadHistory();
    maybeAutoTour();
    /* 从首页「登录 / 注册」带 #auth 跳过来时，自动弹出登录框；已登录则不打扰 */
    if (window.location.hash === "#auth" && !authUser) openModal();
  }

  /* 引导的点击绑定尽早生效（元素是静态的）；自动弹出则等界面渲染完再开始 */
  bindTour();

  if (window.YIMU_DB) {
    DB = window.YIMU_DB;
    boot();
  } else {
    document.addEventListener("yimu:db-ready", function () {
      DB = window.YIMU_DB;
      boot();
    });
  }
})();
