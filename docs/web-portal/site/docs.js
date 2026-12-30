/* Reintest 用户文档站点脚本 */
(function () {
  "use strict";

  var root = document.body.getAttribute("data-root") || "./";
  var html = document.documentElement;

  /* ---------- 主题 ---------- */
  function applyTheme(theme) {
    if (theme === "dark") html.setAttribute("data-theme", "dark");
    else html.removeAttribute("data-theme");
    var btn = document.getElementById("theme-toggle");
    if (btn) {
      btn.setAttribute("aria-label", theme === "dark" ? "切换到浅色" : "切换到深色");
      btn.textContent = theme === "dark" ? "☀ 浅色" : "☾ 深色";
    }
  }

  var savedTheme = null;
  try {
    savedTheme = localStorage.getItem("reintest-docs-theme");
  } catch (e) {}
  var currentTheme = savedTheme === "dark" ? "dark" : "light";
  applyTheme(currentTheme);

  var themeBtn = document.getElementById("theme-toggle");
  if (themeBtn) {
    themeBtn.addEventListener("click", function () {
      currentTheme = currentTheme === "dark" ? "light" : "dark";
      applyTheme(currentTheme);
      try {
        localStorage.setItem("reintest-docs-theme", currentTheme);
      } catch (e) {}
      rerenderMermaid();
    });
  }

  /* ---------- 移动端导航 ---------- */
  var menuBtn = document.getElementById("menu-toggle");
  var backdrop = document.getElementById("sidebar-backdrop");
  function setNav(open) {
    document.body.classList.toggle("nav-open", open);
    if (menuBtn) menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  if (menuBtn) {
    menuBtn.addEventListener("click", function () {
      setNav(!document.body.classList.contains("nav-open"));
    });
  }
  if (backdrop) backdrop.addEventListener("click", function () { setNav(false); });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") setNav(false);
  });
  document.querySelectorAll(".sidebar a").forEach(function (a) {
    a.addEventListener("click", function () { setNav(false); });
  });

  /* ---------- 表格横向滚动包装 ---------- */
  document.querySelectorAll(".prose table").forEach(function (table) {
    if (table.parentElement && table.parentElement.classList.contains("table-wrap")) return;
    var wrap = document.createElement("div");
    wrap.className = "table-wrap";
    table.parentNode.insertBefore(wrap, table);
    wrap.appendChild(table);
  });

  /* ---------- 标题锚点 ---------- */
  document.querySelectorAll(".prose h2[id], .prose h3[id]").forEach(function (h) {
    var a = document.createElement("a");
    a.className = "heading-anchor";
    a.href = "#" + h.id;
    a.setAttribute("aria-label", "复制此章节链接");
    a.title = "链接到此章节";
    a.textContent = "#";
    h.appendChild(a);
  });

  /* ---------- 代码复制按钮 ---------- */
  document.querySelectorAll(".prose pre > code").forEach(function (code) {
    var pre = code.parentElement;
    if (!pre || pre.querySelector(".copy-btn")) return;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "copy-btn";
    btn.textContent = "复制";
    btn.addEventListener("click", function () {
      var text = code.innerText;
      var done = function () {
        btn.textContent = "已复制";
        setTimeout(function () { btn.textContent = "复制"; }, 1500);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () {
          fallbackCopy(text);
          done();
        });
      } else {
        fallbackCopy(text);
        done();
      }
    });
    pre.appendChild(btn);
  });

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) {}
    document.body.removeChild(ta);
  }

  /* ---------- Mermaid ---------- */
  var mermaidNodes = Array.prototype.slice.call(document.querySelectorAll(".prose pre.mermaid"));
  mermaidNodes.forEach(function (pre) {
    var div = document.createElement("div");
    div.className = "mermaid";
    div.setAttribute("data-src", pre.textContent || "");
    div.textContent = pre.textContent || "";
    pre.parentNode.replaceChild(div, pre);
  });

  function mermaidTheme() {
    return currentTheme === "dark"
      ? {
          startOnLoad: false,
          securityLevel: "strict",
          theme: "dark",
          themeVariables: {
            fontFamily: '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
            fontSize: "14px",
          },
        }
      : {
          startOnLoad: false,
          securityLevel: "strict",
          theme: "base",
          themeVariables: {
            fontFamily: '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
            fontSize: "14px",
            primaryColor: "#f6f6f7",
            primaryTextColor: "#18181b",
            primaryBorderColor: "#d4d4d8",
            lineColor: "#71717a",
            secondaryColor: "#fdf2f4",
            tertiaryColor: "#ffffff",
            background: "transparent",
          },
        };
  }

  function runMermaid() {
    if (!window.mermaid) return;
    var nodes = document.querySelectorAll(".prose .mermaid");
    if (!nodes.length) return;
    try {
      window.mermaid.initialize(mermaidTheme());
      window.mermaid.run({ nodes: nodes }).catch(function (err) {
        if (window.console) console.error("mermaid render failed", err);
      });
    } catch (err) {
      if (window.console) console.error("mermaid init failed", err);
    }
  }

  var mermaidReady = null;
  function ensureMermaid() {
    if (window.mermaid) return Promise.resolve();
    if (mermaidReady) return mermaidReady;
    mermaidReady = new Promise(function (resolve) {
      var s = document.createElement("script");
      s.src = root + "vendor/mermaid.min.js";
      s.onload = function () { resolve(); };
      s.onerror = function () { resolve(); };
      document.head.appendChild(s);
    });
    return mermaidReady;
  }

  function rerenderMermaid() {
    var nodes = document.querySelectorAll(".prose .mermaid");
    if (!nodes.length) return;
    nodes.forEach(function (node) {
      var src = node.getAttribute("data-src") || "";
      node.removeAttribute("data-processed");
      node.innerHTML = "";
      node.textContent = src;
    });
    ensureMermaid().then(runMermaid);
  }

  if (mermaidNodes.length) {
    ensureMermaid().then(runMermaid);
  }

  /* ---------- 搜索 ---------- */
  var searchInput = document.getElementById("search-input");
  var resultsBox = document.getElementById("search-results");
  var searchIndex = null;
  var loadingIndex = null;
  var activeIndex = -1;

  function loadIndex() {
    if (searchIndex) return Promise.resolve(searchIndex);
    if (loadingIndex) return loadingIndex;
    loadingIndex = fetch(root + "search-index.json")
      .then(function (r) { return r.json(); })
      .then(function (data) {
        searchIndex = data;
        return data;
      })
      .catch(function (err) {
        if (window.console) console.error("search index load failed", err);
        searchIndex = [];
        return [];
      });
    return loadingIndex;
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function highlight(text, terms) {
    var out = escapeHtml(text);
    terms.forEach(function (term) {
      if (!term) return;
      try {
        out = out.replace(new RegExp(escapeRegExp(escapeHtml(term)), "ig"), function (m) {
          return "<mark>" + m + "</mark>";
        });
      } catch (e) {}
    });
    return out;
  }

  function snippetFor(item, terms) {
    var text = item.text || "";
    var lower = text.toLowerCase();
    var pos = -1;
    for (var i = 0; i < terms.length; i++) {
      var p = lower.indexOf(terms[i]);
      if (p >= 0 && (pos < 0 || p < pos)) pos = p;
    }
    if (pos < 0) pos = 0;
    var start = Math.max(0, pos - 46);
    var end = Math.min(text.length, pos + 150);
    return (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
  }

  function renderResults(items, terms, query) {
    if (!resultsBox) return;
    resultsBox.hidden = false;
    if (!items.length) {
      resultsBox.innerHTML =
        '<div class="search-empty">没有找到包含「' + escapeHtml(query) + '」的页面。</div>';
      activeIndex = -1;
      return;
    }
    resultsBox.innerHTML = items
      .map(function (item, i) {
        return (
          '<a class="search-result" data-idx="' + i + '" href="' + root + item.url + '">' +
          '<span class="sr-title">' + highlight(item.title, terms) + "</span>" +
          '<span class="sr-meta">' + escapeHtml(item.section || "文档") + "</span>" +
          '<span class="sr-snippet">' + highlight(snippetFor(item, terms), terms) + "</span>" +
          "</a>"
        );
      })
      .join("");
    activeIndex = -1;
  }

  function runSearch(query) {
    var q = query.trim().toLowerCase();
    if (!q) {
      if (resultsBox) resultsBox.hidden = true;
      return;
    }
    var terms = q.split(/\s+/).filter(Boolean);
    loadIndex().then(function (index) {
      var hits = [];
      index.forEach(function (item) {
        var haystack = (item.title + " " + (item.section || "") + " " + (item.text || "")).toLowerCase();
        var ok = terms.every(function (t) { return haystack.indexOf(t) >= 0; });
        if (!ok) return;
        var score = 0;
        var titleLower = item.title.toLowerCase();
        terms.forEach(function (t) {
          if (titleLower.indexOf(t) >= 0) score += 12;
          if ((item.section || "").toLowerCase().indexOf(t) >= 0) score += 3;
        });
        score += Math.min(6, (item.text || "").toLowerCase().split(terms[0]).length - 1);
        hits.push({ item: item, score: score });
      });
      hits.sort(function (a, b) { return b.score - a.score; });
      renderResults(hits.slice(0, 12).map(function (h) { return h.item; }), terms, query.trim());
    });
  }

  if (searchInput && resultsBox) {
    var timer = null;
    searchInput.addEventListener("input", function () {
      clearTimeout(timer);
      var value = searchInput.value;
      timer = setTimeout(function () { runSearch(value); }, 110);
    });
    searchInput.addEventListener("focus", function () {
      if (searchInput.value.trim()) runSearch(searchInput.value);
    });
    searchInput.addEventListener("keydown", function (ev) {
      var links = Array.prototype.slice.call(resultsBox.querySelectorAll(".search-result"));
      if (ev.key === "Escape") {
        resultsBox.hidden = true;
        searchInput.blur();
        return;
      }
      if (!links.length) return;
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        activeIndex += ev.key === "ArrowDown" ? 1 : -1;
        if (activeIndex < 0) activeIndex = links.length - 1;
        if (activeIndex >= links.length) activeIndex = 0;
        links.forEach(function (l, i) { l.classList.toggle("is-active", i === activeIndex); });
        var active = links[activeIndex];
        if (active && active.scrollIntoView) active.scrollIntoView({ block: "nearest" });
      } else if (ev.key === "Enter") {
        var target = links[activeIndex >= 0 ? activeIndex : 0];
        if (target) {
          ev.preventDefault();
          window.location.href = target.getAttribute("href");
        }
      }
    });
    document.addEventListener("click", function (ev) {
      if (!resultsBox.hidden && !resultsBox.contains(ev.target) && ev.target !== searchInput) {
        resultsBox.hidden = true;
      }
    });
    document.addEventListener("keydown", function (ev) {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        searchInput.focus();
        searchInput.select();
      }
    });
  }
})();
