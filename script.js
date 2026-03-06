/* eslint-disable no-alert */
/**
 * 个人网站导航主页（纯前端 / 无后端）
 * - 数据：localStorage 持久化
 * - 展示：按分类分组 + Grid 卡片
 * - 交互：搜索、增删改、同分类拖拽排序、深色模式
 * - PWA：manifest + service worker（离线 App Shell）
 */

const STORAGE_KEY_SITES = "nav.sites.v1";
const STORAGE_KEY_THEME = "nav.theme.v1";
const THEME_PREFS = /** @type {const} */ (["system", "light", "dark"]);

/** @typedef {{ id:string; name:string; url:string; category:string; createdAt:number; order:number }} Site */

/** @type {Site[]} */
let sites = [];
let query = "";
let editingId = null;
let draggingId = null;
let draggingCategory = null;
let draggingOriginGrid = null;
let placeholderEl = null;
let lastDropKey = "";
let currentDropGrid = null;
let dragOverRaf = 0;
let pendingDragOver = null;
let themePref = "system";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const els = {
  statsText: $("#statsText"),
  searchInput: $("#searchInput"),
  clearSearchBtn: $("#clearSearchBtn"),
  addBtn: $("#addBtn"),
  emptyAddBtn: $("#emptyAddBtn"),
  themeBtn: $("#themeBtn"),
  themeText: $("#themeText"),
  categoryList: $("#categoryList"),
  emptyState: $("#emptyState"),
  toast: $("#toast"),

  modal: $("#siteModal"),
  modalTitle: $("#modalTitle"),
  form: $("#siteForm"),
  nameInput: $("#nameInput"),
  urlInput: $("#urlInput"),
  categoryInput: $("#categoryInput"),
  faviconPreview: $("#faviconPreview"),
  categoryChips: $("#categoryChips"),
};

function uid() {
  return `s_${Math.random().toString(16).slice(2)}_${Date.now().toString(16)}`;
}

function safeJsonParse(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function normalizeUrl(input) {
  const raw = (input ?? "").trim();
  if (!raw) return "";
  const noSpace = raw.replace(/\s+/g, "");
  if (noSpace.startsWith("http://") || noSpace.startsWith("https://")) return noSpace;
  if (noSpace.startsWith("//")) return `https:${noSpace}`;
  return `https://${noSpace}`;
}

function isValidUrl(input) {
  try {
    // URL 构造器会做基础校验
    // eslint-disable-next-line no-new
    new URL(normalizeUrl(input));
    return true;
  } catch {
    return false;
  }
}

function hostnameFromUrl(url) {
  try {
    return new URL(normalizeUrl(url)).hostname;
  } catch {
    return "";
  }
}

function faviconUrl(url) {
  const host = hostnameFromUrl(url);
  if (!host) return "";
  // Google S2 API：用域名获取 favicon
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`;
}

function humanizeDomain(host) {
  const clean = (host || "").replace(/^www\./i, "");
  const base = clean.split(".")[0] || clean;
  const map = new Map([
    ["github", "GitHub"],
    ["gitlab", "GitLab"],
    ["notion", "Notion"],
    ["figma", "Figma"],
    ["openai", "OpenAI"],
    ["google", "Google"],
    ["youtube", "YouTube"],
    ["bilibili", "Bilibili"],
    ["zhihu", "知乎"],
    ["taobao", "淘宝"],
    ["jd", "京东"],
    ["douban", "豆瓣"],
    ["x", "X"],
    ["twitter", "X"],
  ]);
  if (map.has(base.toLowerCase())) return map.get(base.toLowerCase());

  return base
    .split(/[-_]/g)
    .filter(Boolean)
    .map((s) => s.slice(0, 1).toUpperCase() + s.slice(1))
    .join(" ");
}

function suggestName(url) {
  const host = hostnameFromUrl(url);
  if (!host) return "";
  return humanizeDomain(host);
}

function categoryLabel(raw) {
  const c = (raw ?? "").trim();
  return c ? c : "未分类";
}

function normalizeCategory(raw) {
  return (raw ?? "").trim();
}

function categoryValueFromLabel(label) {
  const l = (label ?? "").trim();
  return l === "未分类" ? "" : l;
}

function tokenize(q) {
  return (q ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/g)
    .filter(Boolean);
}

function fuzzyMatch(site, q) {
  const tokens = tokenize(q);
  if (!tokens.length) return true;
  const hay = `${site.name} ${site.url} ${site.category}`.toLowerCase();
  return tokens.every((t) => hay.includes(t));
}

function loadSites() {
  const raw = localStorage.getItem(STORAGE_KEY_SITES);
  const parsed = safeJsonParse(raw ?? "[]", []);
  if (!Array.isArray(parsed)) return [];

  /** @type {Site[]} */
  const cleaned = parsed
    .filter((x) => x && typeof x === "object")
    .map((x) => ({
      id: String(x.id || uid()),
      name: String(x.name || ""),
      url: String(x.url || ""),
      category: String(x.category || ""),
      createdAt: Number.isFinite(x.createdAt) ? Number(x.createdAt) : Date.now(),
      order: Number.isFinite(x.order) ? Number(x.order) : 0,
    }))
    .filter((x) => x.url);

  return cleaned;
}

function saveSites() {
  localStorage.setItem(STORAGE_KEY_SITES, JSON.stringify(sites));
}

function seedIfEmpty() {
  if (sites.length) return;
  const now = Date.now();
  sites = [
    { id: uid(), name: "GitHub", url: "https://github.com", category: "开发工具", createdAt: now - 10000, order: 0 },
    { id: uid(), name: "MDN Web Docs", url: "https://developer.mozilla.org", category: "学习", createdAt: now - 9000, order: 0 },
    { id: uid(), name: "Notion", url: "https://notion.so", category: "效率", createdAt: now - 8000, order: 0 },
    { id: uid(), name: "Raycast", url: "https://raycast.com", category: "效率", createdAt: now - 7000, order: 1 },
    { id: uid(), name: "OpenAI", url: "https://openai.com", category: "AI 工具", createdAt: now - 6000, order: 0 },
    { id: uid(), name: "YouTube", url: "https://youtube.com", category: "娱乐", createdAt: now - 5000, order: 0 },
  ];
  // 统一按分类内顺序重排
  recomputeOrders();
  saveSites();
}

function loadThemePref() {
  const raw = localStorage.getItem(STORAGE_KEY_THEME);
  const pref = typeof raw === "string" ? raw : "system";
  return THEME_PREFS.includes(pref) ? pref : "system";
}

function saveThemePref() {
  localStorage.setItem(STORAGE_KEY_THEME, themePref);
}

function resolvedTheme(pref) {
  if (pref === "light" || pref === "dark") return pref;
  const m = window.matchMedia?.("(prefers-color-scheme: dark)");
  return m && m.matches ? "dark" : "light";
}

function applyTheme() {
  const resolved = resolvedTheme(themePref);
  document.documentElement.setAttribute("data-theme", resolved);
  const label = themePref === "system" ? "系统" : themePref === "light" ? "浅色" : "深色";
  els.themeText.textContent = label;
  const themeColor = resolved === "dark" ? "#0b1020" : "#f5f6f8";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", themeColor);
}

function nextThemePref() {
  const i = THEME_PREFS.indexOf(themePref);
  themePref = THEME_PREFS[(i + 1) % THEME_PREFS.length];
  saveThemePref();
  applyTheme();
  showToast(`主题：${themePref === "system" ? "系统" : themePref === "light" ? "浅色" : "深色"}`);
}

function categorySet() {
  const set = new Set();
  for (const s of sites) {
    const c = normalizeCategory(s.category);
    if (c) set.add(c);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, "zh-CN"));
}

function byCategory(s) {
  const map = new Map();
  for (const x of s) {
    const c = categoryLabel(x.category);
    if (!map.has(c)) map.set(c, []);
    map.get(c).push(x);
  }
  return map;
}

function recomputeOrders() {
  const map = byCategory(sites);
  for (const [, list] of map.entries()) {
    list.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
    list.forEach((item, idx) => {
      item.order = idx;
    });
  }
}

function formatStats(filteredCount) {
  const total = sites.length;
  const visible = filteredCount;
  if (!total) return "还没有网站";
  if (query.trim()) return `搜索结果：${visible} / ${total}`;
  return `共 ${total} 个网站`;
}

function openInNewTab(url) {
  window.open(normalizeUrl(url), "_blank", "noopener,noreferrer");
}

let toastTimer = null;
function showToast(text) {
  els.toast.textContent = text;
  els.toast.classList.add("is-show");
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => els.toast.classList.remove("is-show"), 2000);
}

function setModalOpen(open) {
  els.modal.classList.toggle("is-open", open);
  els.modal.setAttribute("aria-hidden", open ? "false" : "true");
  document.body.style.overflow = open ? "hidden" : "";
}

function closeModal() {
  setModalOpen(false);
  editingId = null;
  els.form.reset();
  els.faviconPreview.removeAttribute("src");
  els.faviconPreview.alt = "";
}

function updateCategoryChips() {
  const cats = categorySet();
  els.categoryChips.innerHTML = "";
  if (!cats.length) return;
  for (const c of cats.slice(0, 12)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chips__item";
    btn.textContent = c;
    btn.addEventListener("click", () => {
      els.categoryInput.value = c;
      els.categoryInput.focus();
    });
    els.categoryChips.appendChild(btn);
  }
}

function openAddModal(prefill = {}) {
  editingId = null;
  els.modalTitle.textContent = "添加网站";
  els.nameInput.value = prefill.name ?? "";
  els.urlInput.value = prefill.url ?? "";
  els.categoryInput.value = prefill.category ?? "";
  updateCategoryChips();
  updatePreviewFromUrl();
  setModalOpen(true);
  (els.urlInput.value ? els.nameInput : els.urlInput).focus();
}

function openEditModal(site) {
  editingId = site.id;
  els.modalTitle.textContent = "编辑网站";
  els.nameInput.value = site.name ?? "";
  els.urlInput.value = site.url ?? "";
  els.categoryInput.value = site.category ?? "";
  updateCategoryChips();
  updatePreviewFromUrl();
  setModalOpen(true);
  els.nameInput.focus();
}

function updatePreviewFromUrl() {
  const u = els.urlInput.value;
  const icon = faviconUrl(u);
  if (icon) {
    els.faviconPreview.src = icon;
    els.faviconPreview.alt = "favicon";
  } else {
    els.faviconPreview.removeAttribute("src");
    els.faviconPreview.alt = "";
  }
}

function ensureAutoName() {
  if (els.nameInput.value.trim()) return;
  const u = els.urlInput.value;
  const name = suggestName(u);
  if (name) els.nameInput.value = name;
}

function upsertSite({ name, url, category }) {
  const cleanUrl = normalizeUrl(url);
  const cleanCategory = normalizeCategory(category);
  const finalName = (name ?? "").trim() || suggestName(cleanUrl) || cleanUrl;

  if (editingId) {
    const idx = sites.findIndex((s) => s.id === editingId);
    if (idx >= 0) {
      sites[idx] = { ...sites[idx], name: finalName, url: cleanUrl, category: cleanCategory };
    }
  } else {
    const cLabel = categoryLabel(cleanCategory);
    const maxOrder = Math.max(
      -1,
      ...sites.filter((s) => categoryLabel(s.category) === cLabel).map((s) => s.order)
    );
    sites.push({
      id: uid(),
      name: finalName,
      url: cleanUrl,
      category: cleanCategory,
      createdAt: Date.now(),
      order: maxOrder + 1,
    });
  }

  recomputeOrders();
  saveSites();
  render();
}

function deleteSite(id) {
  const s = sites.find((x) => x.id === id);
  if (!s) return;
  const ok = window.confirm(`删除「${s.name}」？此操作不可撤销。`);
  if (!ok) return;
  sites = sites.filter((x) => x.id !== id);
  recomputeOrders();
  saveSites();
  render();
  showToast("已删除");
}

/**
 * FLIP 动画：拖拽时 DOM 重排更丝滑
 * - First: 记录当前坐标
 * - Last : 插入/移动后再记录坐标
 * - Invert: 设置 transform 抵消位移
 * - Play : 再过一帧回到 transform=0，触发过渡
 */
function flipAnimate(elements, beforeRects) {
  for (const el of elements) {
    const before = beforeRects.get(el);
    if (!before) continue;
    const after = el.getBoundingClientRect();
    const dx = before.left - after.left;
    const dy = before.top - after.top;
    if (!dx && !dy) continue;

    el.style.transition = "none";
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    // 强制重排
    // eslint-disable-next-line no-unused-expressions
    el.offsetHeight;
    el.style.transition = "transform 220ms var(--ease)";
    el.style.transform = "";
  }
}

/**
 * 计算拖拽插入参考节点：
 * - 光标落在某个卡片上：根据落点在该卡片“前半区/后半区”决定插到它前面或后面
 * - 光标落在空白区域：返回 null（表示 append 到末尾）
 *
 * 这种方式在 Grid 布局下更符合直觉，也能稳定拖到最后/空位。
 */
function getDropReference(container, x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;

  const card = el.closest?.(".card");
  if (!card) return null;
  if (!container.contains(card)) return null;
  if (card.classList.contains("is-dragging")) return null;
  if (card.classList.contains("card--placeholder")) return null;

  const r = card.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;

  // 在同一行附近时更看重左右；跨行时更看重上下
  const nearSameRow = Math.abs(y - cy) < r.height * 0.22;
  const after = nearSameRow ? x > cx : y > cy;

  return after ? card.nextElementSibling : card;
}

function createPlaceholderFromCard(cardEl) {
  const ph = document.createElement("div");
  ph.className = "card card--placeholder";
  ph.setAttribute("aria-hidden", "true");
  // 让占位符在视觉上更稳：保留内边距，但不渲染内容
  ph.innerHTML = `<div class="card__inner"></div>`;

  // 尽量匹配被拖拽卡片的高度（不同响应式下更稳定）
  const r = cardEl.getBoundingClientRect();
  if (r.height) ph.style.height = `${Math.round(r.height)}px`;
  return ph;
}

function clearDropHighlights() {
  $$(".grid.is-drop-target").forEach((g) => g.classList.remove("is-drop-target"));
}

function setCurrentDropGrid(grid) {
  if (currentDropGrid === grid) return;
  if (currentDropGrid) currentDropGrid.classList.remove("is-drop-target");
  currentDropGrid = grid;
  if (currentDropGrid) currentDropGrid.classList.add("is-drop-target");
}

function syncOrdersFromGrid(grid) {
  const label = categoryLabel(grid.getAttribute("data-category") || "");
  const ids = $$(".card[data-id]", grid)
    .map((el) => el.getAttribute("data-id"))
    .filter(Boolean);

  const idSet = new Set(ids);
  // 只更新属于该分类的站点（含被跨栏移动过来的）
  for (const s of sites) {
    if (categoryLabel(s.category) !== label) continue;
    if (!idSet.has(s.id)) continue;
    s.order = ids.indexOf(s.id);
  }
}

function setSiteCategoryByGrid(siteId, grid) {
  const label = categoryLabel(grid.getAttribute("data-category") || "");
  const s = sites.find((x) => x.id === siteId);
  if (!s) return;
  s.category = categoryValueFromLabel(label);
}

function applyOrderFromGrid(container) {
  const ids = $$(".card", container).map((el) => el.getAttribute("data-id")).filter(Boolean);
  const cat = container.getAttribute("data-category") || "";
  const label = categoryLabel(cat);
  const list = sites.filter((s) => categoryLabel(s.category) === label);
  const idToSite = new Map(list.map((s) => [s.id, s]));
  ids.forEach((id, idx) => {
    const s = idToSite.get(id);
    if (s) s.order = idx;
  });
  recomputeOrders();
  saveSites();
}

function onCardDragStart(e) {
  const card = e.currentTarget;
  const id = card.getAttribute("data-id");
  const cat = card.getAttribute("data-category") || "";
  draggingId = id;
  draggingCategory = categoryLabel(cat);
  draggingOriginGrid = card.closest?.(".grid") || null;

  lastDropKey = "";
  setCurrentDropGrid(null);
  placeholderEl = createPlaceholderFromCard(card);
  // 先占位，再把原元素隐藏（setTimeout 让浏览器先启动拖拽）
  if (card.parentElement) card.parentElement.insertBefore(placeholderEl, card.nextElementSibling);

  card.classList.add("is-dragging");
  document.body.classList.add("is-dragging");
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", id || "");
  }

  window.setTimeout(() => {
    // 不用 display:none（部分浏览器会影响拖拽）；用 visibility 隐藏并避免占位影响
    card.style.visibility = "hidden";
  }, 0);
}

function onCardDragEnd(e) {
  const card = e.currentTarget;
  card.classList.remove("is-dragging");
  card.style.visibility = "";
  draggingId = null;
  draggingCategory = null;
  draggingOriginGrid = null;
  lastDropKey = "";
  setCurrentDropGrid(null);
  document.body.classList.remove("is-dragging");
  if (dragOverRaf) cancelAnimationFrame(dragOverRaf);
  dragOverRaf = 0;
  pendingDragOver = null;
  if (placeholderEl && placeholderEl.parentElement) placeholderEl.remove();
  placeholderEl = null;
}

function processGridDragOver(grid, x, y) {
  if (!draggingId || !placeholderEl) return;
  if (query.trim()) return; // 搜索过滤时拖拽排序会导致“只排序部分数据”的歧义，直接禁用

  setCurrentDropGrid(grid);

  const draggingEl =
    document.querySelector(`.card[data-id="${CSS.escape(draggingId)}"]`) ||
    grid.querySelector(`.card[data-id="${CSS.escape(draggingId)}"]`);
  if (!draggingEl) return;

  const ref = getDropReference(grid, x, y);
  const refId = ref?.getAttribute?.("data-id") || (ref ? "node" : "end");
  const key = `${grid.getAttribute("data-category") || ""}::${refId}`;
  if (key === lastDropKey && placeholderEl.parentElement === grid) return;
  lastDropKey = key;

  // 仅在落点变化时才采集 rect + 做 FLIP，显著减少抽搐与计算量
  const beforeRects = new Map();
  const cards = $$(".card", grid).filter(
    (c) => !c.classList.contains("card--placeholder") && !c.classList.contains("is-dragging")
  );
  for (const c of cards) beforeRects.set(c, c.getBoundingClientRect());

  if (ref) grid.insertBefore(placeholderEl, ref);
  else grid.appendChild(placeholderEl);

  flipAnimate(cards, beforeRects);
}

function onGridDragOver(e) {
  e.preventDefault();
  const grid = e.currentTarget;
  if (!draggingId || !placeholderEl) return;
  if (query.trim()) return;

  pendingDragOver = { grid, x: e.clientX, y: e.clientY };
  if (dragOverRaf) return;
  dragOverRaf = requestAnimationFrame(() => {
    dragOverRaf = 0;
    const p = pendingDragOver;
    pendingDragOver = null;
    if (!p) return;
    processGridDragOver(p.grid, p.x, p.y);
  });
}

function onGridDrop(e) {
  e.preventDefault();
  const grid = e.currentTarget;
  if (!draggingId || !placeholderEl) return;
  if (query.trim()) {
    showToast("清空搜索后可拖拽排序");
    return;
  }

  setCurrentDropGrid(null);
  document.body.classList.remove("is-dragging");

  const draggingEl = document.querySelector(`.card[data-id="${CSS.escape(draggingId)}"]`);
  if (!draggingEl) return;

  const origin = draggingOriginGrid;

  // 1) 把真实卡片放到占位符位置
  grid.insertBefore(draggingEl, placeholderEl);
  placeholderEl.remove();
  placeholderEl = null;

  // 2) 更新数据：跨栏则更新分类
  setSiteCategoryByGrid(draggingId, grid);

  // 3) 同步排序：目标栏 + 原栏
  syncOrdersFromGrid(grid);
  if (origin && origin !== grid) syncOrdersFromGrid(origin);

  recomputeOrders();
  saveSites();
  render();
  showToast(origin && origin !== grid ? "已移动到新分类" : "已更新排序");
}

function buildCard(site) {
  const card = document.createElement("div");
  card.className = "card";
  // 搜索过滤时禁用拖拽，避免“只重排可见子集”导致数据顺序混乱
  card.setAttribute("draggable", query.trim() ? "false" : "true");
  card.setAttribute("data-id", site.id);
  card.setAttribute("data-category", categoryLabel(site.category));
  card.setAttribute("role", "button");
  card.setAttribute("tabindex", "0");
  card.setAttribute("aria-label", `打开 ${site.name}`);

  card.addEventListener("click", () => openInNewTab(site.url));
  card.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openInNewTab(site.url);
    }
  });

  card.addEventListener("dragstart", onCardDragStart);
  card.addEventListener("dragend", onCardDragEnd);

  const icon = faviconUrl(site.url);
  const cat = categoryLabel(site.category);

  card.innerHTML = `
    <div class="card__inner">
      <div class="card__top">
        <div class="menu" aria-label="网站操作">
          <button class="iconbtn" type="button" data-action="edit" aria-label="编辑">✎</button>
          <button class="iconbtn iconbtn--danger" type="button" data-action="delete" aria-label="删除">⌫</button>
        </div>
      </div>
      <div class="favicon" aria-hidden="true">
        ${icon ? `<img src="${icon}" alt="" loading="lazy" />` : ""}
      </div>
      <div class="card__name">${escapeHtml(site.name || suggestName(site.url) || site.url)}</div>
    </div>
  `;

  const editBtn = card.querySelector('[data-action="edit"]');
  const delBtn = card.querySelector('[data-action="delete"]');
  if (editBtn) {
    editBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openEditModal(site);
    });
  }
  if (delBtn) {
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteSite(site.id);
    });
  }

  return card;
}

function buildCategoryBlock(title, list) {
  const section = document.createElement("section");
  section.className = "category";
  section.innerHTML = `
    <div class="category__header">
      <div class="category__title">${escapeHtml(title)}</div>
      <div class="category__count">${list.length}</div>
    </div>
    <div class="grid" data-category="${escapeAttr(title)}"></div>
  `;

  const grid = $(".grid", section);
  grid.addEventListener("dragover", onGridDragOver);
  grid.addEventListener("drop", onGridDrop);

  for (const s of list) grid.appendChild(buildCard(s));
  return section;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttr(str) {
  return String(str ?? "").replaceAll('"', "&quot;");
}

function render() {
  const filtered = sites.filter((s) => fuzzyMatch(s, query));
  els.statsText.textContent = formatStats(filtered.length);

  els.clearSearchBtn.style.visibility = query.trim() ? "visible" : "hidden";

  // Empty states
  const noSites = sites.length === 0;
  const noResult = !noSites && query.trim() && filtered.length === 0;
  els.emptyState.hidden = !noSites;
  els.categoryList.innerHTML = "";

  if (noResult) {
    const box = document.createElement("div");
    box.className = "empty";
    box.innerHTML = `
      <div class="empty__card">
        <div class="empty__title">没有匹配的结果</div>
        <div class="empty__desc">换个关键词试试，或清空搜索。</div>
        <button class="btn" type="button" id="noResultClearBtn">清空搜索</button>
      </div>
    `;
    els.categoryList.appendChild(box);
    $("#noResultClearBtn", box).addEventListener("click", () => {
      query = "";
      els.searchInput.value = "";
      render();
      els.searchInput.focus();
    });
    return;
  }

  const map = byCategory(filtered);
  // 分类排序：未分类放最后，其余按中文排序
  const keys = Array.from(map.keys()).sort((a, b) => {
    if (a === "未分类") return 1;
    if (b === "未分类") return -1;
    return a.localeCompare(b, "zh-CN");
  });

  for (const key of keys) {
    const list = map.get(key) || [];
    list.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
    els.categoryList.appendChild(buildCategoryBlock(key, list));
  }
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", async () => {
    try {
      const reg = await navigator.serviceWorker.register("./service-worker.js");
      // 当 SW 更新安装完成时提示用户刷新
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", () => {
          if (nw.state === "installed" && navigator.serviceWorker.controller) {
            showToast("已更新，刷新页面即可生效");
          }
        });
      });
    } catch {
      // 静态打开 file:// 时会失败，这里静默即可
    }
  });
}

function bindEvents() {
  els.addBtn.addEventListener("click", () => openAddModal());
  els.emptyAddBtn.addEventListener("click", () => openAddModal());

  els.themeBtn.addEventListener("click", () => nextThemePref());

  els.searchInput.addEventListener("input", (e) => {
    query = e.target.value ?? "";
    render();
  });
  els.clearSearchBtn.addEventListener("click", () => {
    query = "";
    els.searchInput.value = "";
    render();
    els.searchInput.focus();
  });

  // Modal close handlers
  els.modal.addEventListener("click", (e) => {
    const t = e.target;
    if (t && t.getAttribute && t.getAttribute("data-close-modal")) closeModal();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && els.modal.classList.contains("is-open")) closeModal();
    // Ctrl/Cmd + K：快速聚焦搜索（常见导航应用交互）
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      els.searchInput.focus();
    }
  });

  // Auto detect name/icon when URL changes
  let urlTypingTimer = null;
  els.urlInput.addEventListener("input", () => {
    updatePreviewFromUrl();
    if (urlTypingTimer) window.clearTimeout(urlTypingTimer);
    urlTypingTimer = window.setTimeout(() => ensureAutoName(), 250);
  });
  els.urlInput.addEventListener("blur", () => {
    updatePreviewFromUrl();
    ensureAutoName();
  });

  els.form.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = els.nameInput.value;
    const url = els.urlInput.value;
    const category = els.categoryInput.value;

    if (!isValidUrl(url)) {
      showToast("URL 格式不正确，请检查");
      els.urlInput.focus();
      return;
    }

    upsertSite({ name, url, category });
    closeModal();
    showToast(editingId ? "已保存修改" : "已添加");
  });
}

function init() {
  themePref = loadThemePref();
  applyTheme();
  // 系统主题变化时，如果当前是 system，则自动跟随
  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => {
    if (themePref === "system") applyTheme();
  });

  sites = loadSites();
  seedIfEmpty();
  recomputeOrders();
  render();

  bindEvents();
  registerServiceWorker();
  // 页面加载动画
  requestAnimationFrame(() => document.body.classList.add("is-loaded"));
}

document.addEventListener("DOMContentLoaded", init);

