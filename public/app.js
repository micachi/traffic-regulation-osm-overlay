const DEFAULT_CENTER = [36.2, 138.2];
const DEFAULT_ZOOM = 5;
const MIN_OVERLAY_LABEL_ZOOM = 15;
const MAX_LABEL_COUNT = 5000;
const CLICK_TOLERANCE_PX = 22;

const TYPE_COLOR_PALETTE = [
  "#0081a7",
  "#2a9d8f",
  "#f4a261",
  "#577590",
  "#bc6c25",
  "#4d908e",
  "#6a994e",
  "#3d5a80",
  "#9d4edd",
  "#ef476f",
];

const CATEGORY_ORDER = [
  "速度規制",
  "方向・一方通行",
  "通行帯・車線",
  "通行規制",
  "駐停車規制",
  "歩行者・自転車",
  "信号・横断設備",
  "その他",
];

const CATEGORY_COLOR = {
  "速度規制": "#f97316",
  "方向・一方通行": "#0ea5e9",
  "通行帯・車線": "#0f766e",
  "通行規制": "#334155",
  "駐停車規制": "#92400e",
  "歩行者・自転車": "#16a34a",
  "信号・横断設備": "#64748b",
  "その他": "#6b7280",
};

const CATEGORY_NOTE_TEXT = "注: 速度数字/車線矢印はズーム15以上で表示";

const CATEGORY_TYPE_PRIORITY = {
  "方向・一方通行": [
    /一方通行/u,
    /指定方向外進行禁止/u,
    /進行方向別通行区分/u,
    /進行方向/u,
    /右折/u,
    /左折/u,
    /転回/u,
  ],
  "通行帯・車線": [/車両通行帯/u, /バス.*通行帯/u, /進路変更/u, /路側帯/u],
  "速度規制": [/最高速度/u],
};

const prefectureSelect = document.getElementById("prefecture-select");
const maxFeaturesInput = document.getElementById("max-features");
const reloadManifestButton = document.getElementById("reload-manifest");
const loadOverlayButton = document.getElementById("load-overlay");
const mapFullscreenToggleButton = document.getElementById("map-fullscreen-toggle");
const statusElement = document.getElementById("status");
const typeFiltersElement = document.getElementById("type-filters");
const typesAllOnButton = document.getElementById("types-all-on");
const typesAllOffButton = document.getElementById("types-all-off");
const typePanelElement = document.querySelector(".type-panel");
const typePanelToggleButton = document.getElementById("type-panel-toggle");

const metaTitle = document.getElementById("meta-title");
const metaRelease = document.getElementById("meta-release");
const metaTargetMonth = document.getElementById("meta-target-month");
const metaCount = document.getElementById("meta-count");
const mapElement = document.getElementById("map");

const canvasRenderer = L.canvas({
  padding: 0.5,
  tolerance: 10,
});

const map = L.map("map", {
  zoomControl: true,
  preferCanvas: true,
  renderer: canvasRenderer,
}).setView(DEFAULT_CENTER, DEFAULT_ZOOM);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
}).addTo(map);

let currentLayer = null;
const annotationLayer = L.layerGroup().addTo(map);

let convertedIndex = null;
let currentGeoJson = null;
let currentItem = null;
let currentVisibleCount = 0;
let lastFeatureClickAt = 0;

const itemById = new Map();
const typeState = new Map();
const collapsedCategories = new Set();
let isTypePanelCollapsed = false;

function setStatus(message, tone = "info") {
  statusElement.className = `status ${tone}`;
  statusElement.textContent = message;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeDigits(value) {
  return String(value || "").replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 65248));
}

function extractInteger(value) {
  const normalized = normalizeDigits(value);
  const match = normalized.match(/\d+/);
  if (!match) {
    return null;
  }
  return Number(match[0]);
}

function formatTimeToken(value) {
  const raw = normalizeDigits(value).trim();
  if (!raw) {
    return "";
  }
  if (raw.includes(":")) {
    return raw;
  }

  const digits = raw.replace(/\D/g, "");
  if (!digits) {
    return raw;
  }

  const padded = digits.padStart(4, "0");
  return `${padded.slice(0, 2)}:${padded.slice(2, 4)}`;
}

function buildScheduleLines(properties, isExclusion = false) {
  const lines = [];

  for (let i = 1; i <= 5; i += 1) {
    const periodStart = isExclusion ? properties[`exclusionPeriodStart${i}`] || "" : properties[`targetPeriodStart${i}`] || "";
    const periodEnd = isExclusion ? properties[`exclusionPeriodEnd${i}`] || "" : properties[`targetPeriodEnd${i}`] || "";
    const timeStart = formatTimeToken(
      isExclusion ? properties[`exclusionTimeStart${i}`] || "" : properties[`regulationTimeStart${i}`] || "",
    );
    const timeEnd = formatTimeToken(
      isExclusion ? properties[`exclusionTimeEnd${i}`] || "" : properties[`regulationTimeEnd${i}`] || "",
    );
    const weekday = isExclusion ? properties[`exclusionWeekdayCode${i}`] || "" : properties[`weekdayCode${i}`] || "";

    const parts = [];
    if (periodStart || periodEnd) {
      parts.push(`期間 ${periodStart || "?"}〜${periodEnd || "?"}`);
    }
    if (timeStart || timeEnd) {
      parts.push(`時間 ${timeStart || "?"}〜${timeEnd || "?"}`);
    }
    if (weekday) {
      parts.push(`曜日コード ${weekday}`);
    }

    if (parts.length > 0) {
      lines.push(`#${i} ${parts.join(" / ")}`);
    }
  }

  return lines;
}

function extractBaseTypeName(feature) {
  const p = feature?.properties || {};
  return p.regulationTypeName || p.regulationTypeCode || "不明";
}

function extractSpeedValue(feature) {
  const p = feature?.properties || {};
  const speed = extractInteger(p.speed);
  if (speed && speed > 0) {
    return speed;
  }

  const fallback = extractInteger(`${p.regulationTypeName || ""} ${p.regulationContent || ""} ${p.regulationCondition || ""}`);
  if (fallback && fallback > 0) {
    return fallback;
  }

  return null;
}

function buildTypeKey(baseType, speedValue) {
  if (String(baseType).includes("最高速度")) {
    if (speedValue) {
      return `最高速度 ${speedValue}km/h`;
    }
    return "最高速度 (値不明)";
  }
  return baseType;
}

function categorizeType(baseType) {
  const label = String(baseType || "");

  if (label.includes("最高速度") || label.includes("速度")) {
    return "速度規制";
  }
  if (
    label.includes("一方通行") ||
    label.includes("指定方向") ||
    label.includes("進行方向") ||
    label.includes("右左折") ||
    label.includes("右折") ||
    label.includes("左折")
  ) {
    return "方向・一方通行";
  }
  if (label.includes("車両通行帯") || label.includes("路側帯") || label.includes("バス") || label.includes("進路変更")) {
    return "通行帯・車線";
  }
  if (label.includes("駐車") || label.includes("停車") || label.includes("一時停止")) {
    return "駐停車規制";
  }
  if (
    label.includes("歩行者") ||
    label.includes("自転車") ||
    label.includes("軽車両") ||
    label.includes("横断歩道") ||
    label.includes("横断帯")
  ) {
    return "歩行者・自転車";
  }
  if (label.includes("信号") || label.includes("押しボタン") || label.includes("灯火")) {
    return "信号・横断設備";
  }
  if (label.includes("通行") || label.includes("追越") || label.includes("転回") || label.includes("中央線")) {
    return "通行規制";
  }
  return "その他";
}

function speedColor(speedValue) {
  if (!speedValue) {
    return "#f97316";
  }
  if (speedValue <= 30) {
    return "#fb923c";
  }
  if (speedValue <= 40) {
    return "#f97316";
  }
  if (speedValue <= 50) {
    return "#ea580c";
  }
  if (speedValue <= 60) {
    return "#dc2626";
  }
  return "#b91c1c";
}

function pickColor(entry, index) {
  if (entry.category === "速度規制") {
    return speedColor(entry.speedValue);
  }

  if (entry.baseType.includes("通行止")) {
    return "#d64545";
  }
  if (entry.baseType.includes("一方通行")) {
    return "#1f7a8c";
  }

  const base = CATEGORY_COLOR[entry.category] || TYPE_COLOR_PALETTE[index % TYPE_COLOR_PALETTE.length];
  if (base) {
    return base;
  }

  return TYPE_COLOR_PALETTE[index % TYPE_COLOR_PALETTE.length];
}

function ensureDerived(feature) {
  if (feature._ui) {
    return feature._ui;
  }

  const baseType = extractBaseTypeName(feature);
  const speedValue = extractSpeedValue(feature);
  const key = buildTypeKey(baseType, speedValue);
  const category = categorizeType(baseType);

  feature._ui = {
    baseType,
    speedValue,
    key,
    category,
  };

  return feature._ui;
}

function categoryIndex(category) {
  const idx = CATEGORY_ORDER.indexOf(category);
  return idx >= 0 ? idx : CATEGORY_ORDER.length;
}

function typePriorityInCategory(entry) {
  const rules = CATEGORY_TYPE_PRIORITY[entry.category] || [];
  for (let i = 0; i < rules.length; i += 1) {
    if (rules[i].test(entry.displayName)) {
      return i;
    }
  }
  return rules.length + 100;
}

function compareEntryWithinCategory(a, b) {
  const pa = typePriorityInCategory(a);
  const pb = typePriorityInCategory(b);
  if (pa !== pb) {
    return pa - pb;
  }

  if (a.category === "速度規制") {
    const sa = Number.isFinite(a.speedValue) ? a.speedValue : 9999;
    const sb = Number.isFinite(b.speedValue) ? b.speedValue : 9999;
    if (sa !== sb) {
      return sa - sb;
    }
  }

  if (b.count !== a.count) {
    return b.count - a.count;
  }

  return String(a.displayName).localeCompare(String(b.displayName), "ja");
}

function resetTypeState(features) {
  const counts = new Map();
  for (const feature of features) {
    const ui = ensureDerived(feature);
    if (!counts.has(ui.key)) {
      counts.set(ui.key, {
        key: ui.key,
        displayName: ui.key,
        baseType: ui.baseType,
        speedValue: ui.speedValue,
        category: ui.category,
        count: 0,
      });
    }
    counts.get(ui.key).count += 1;
  }

  const entries = [...counts.values()].sort((a, b) => {
    const c = categoryIndex(a.category) - categoryIndex(b.category);
    if (c !== 0) {
      return c;
    }
    return compareEntryWithinCategory(a, b);
  });

  typeState.clear();
  entries.forEach((entry, index) => {
    typeState.set(entry.key, {
      ...entry,
      color: pickColor(entry, index),
      visible: false,
    });
  });
}

function renderTypeFilters() {
  typeFiltersElement.innerHTML = "";

  const grouped = new Map();
  for (const state of typeState.values()) {
    if (!grouped.has(state.category)) {
      grouped.set(state.category, []);
    }
    grouped.get(state.category).push(state);
  }

  for (const category of CATEGORY_ORDER) {
    const list = grouped.get(category);
    if (!list || list.length === 0) {
      continue;
    }

    const group = document.createElement("section");
    const collapsed = collapsedCategories.has(category);
    group.className = collapsed ? "type-group collapsed" : "type-group";

    const head = document.createElement("div");
    head.className = "type-group-head";

    const title = document.createElement("h4");
    title.className = "type-group-title";
    title.textContent = `${category} (${list.length})`;

    const note = document.createElement("p");
    note.className = "type-group-note";
    note.textContent = CATEGORY_NOTE_TEXT;

    const titleBlock = document.createElement("div");
    titleBlock.className = "type-group-title-block";
    titleBlock.append(title, note);

    const actions = document.createElement("div");
    actions.className = "type-group-actions";

    const toggleButton = document.createElement("button");
    toggleButton.type = "button";
    toggleButton.textContent = collapsed ? "展開" : "折り畳み";
    toggleButton.addEventListener("click", () => {
      if (collapsedCategories.has(category)) {
        collapsedCategories.delete(category);
      } else {
        collapsedCategories.add(category);
      }
      renderTypeFilters();
    });

    const onButton = document.createElement("button");
    onButton.type = "button";
    onButton.textContent = "カテゴリON";
    onButton.addEventListener("click", () => {
      setCategoryVisibility(category, true);
    });

    const offButton = document.createElement("button");
    offButton.type = "button";
    offButton.textContent = "カテゴリOFF";
    offButton.addEventListener("click", () => {
      setCategoryVisibility(category, false);
    });

    actions.append(toggleButton, onButton, offButton);
    head.append(titleBlock, actions);

    const body = document.createElement("div");
    body.className = "type-group-body";

    const bodyGrid = document.createElement("div");
    bodyGrid.className = "type-filters";

    for (const state of list) {
      const label = document.createElement("label");
      label.className = "type-filter-item";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = state.visible;
      checkbox.dataset.typeKey = state.key;
      checkbox.addEventListener("change", () => {
        const entry = typeState.get(state.key);
        if (!entry) {
          return;
        }
        entry.visible = checkbox.checked;
        applyCurrentView({ fitBounds: false });
      });

      const swatch = document.createElement("span");
      swatch.className = "type-swatch";
      swatch.style.backgroundColor = state.color;

      const text = document.createElement("span");
      text.textContent = `${state.displayName} (${state.count.toLocaleString()})`;

      label.append(checkbox, swatch, text);
      bodyGrid.append(label);
    }

    body.append(bodyGrid);
    group.append(head, body);
    typeFiltersElement.append(group);
  }
}

function isTypeVisible(feature) {
  const ui = ensureDerived(feature);
  const state = typeState.get(ui.key);
  return state ? state.visible : true;
}

function colorByFeature(feature) {
  const ui = ensureDerived(feature);
  const state = typeState.get(ui.key);
  return state ? state.color : "#0f9d9d";
}

function styleByFeature(feature) {
  const ui = ensureDerived(feature);
  const color = colorByFeature(feature);

  return {
    color,
    weight: ui.category === "速度規制" ? 5.5 : 5,
    opacity: 0.82,
    lineCap: "round",
    lineJoin: "round",
    dashArray: ui.baseType.includes("一方通行") ? "8 6" : undefined,
  };
}

function pointToLayer(feature, latlng) {
  return L.circleMarker(latlng, {
    radius: 5,
    color: colorByFeature(feature),
    weight: 1,
    fillOpacity: 0.82,
  });
}

function renderPopup(feature) {
  const p = feature.properties || {};
  const ui = ensureDerived(feature);
  const scheduleLines = buildScheduleLines(p, false);
  const exclusionLines = buildScheduleLines(p, true);

  const rows = [
    ["分類", ui.category],
    ["規制種別", p.regulationTypeName],
    ["規制内容", p.regulationContent],
    ["路線", p.roadName],
    ["速度", p.speed || (ui.speedValue ? `${ui.speedValue}` : "")],
    ["車両通行帯数", p.laneCount],
    ["通行帯内容", p.laneDirection || p.laneDesignation],
    ["指定方向", p.specifiedDirection],
    ["禁止方向", p.prohibitedDirection],
    ["規制条件", p.regulationCondition],
    ["規制理由", p.regulationReason],
    ["備考", p.remarks],
    ["適用スケジュール", scheduleLines.join(" ; ")],
    ["除外スケジュール", exclusionLines.join(" ; ")],
    ["更新日", p.updateDate],
    ["決定日", p.decisionDate],
    ["改正日", p.decisionRevisionDate],
    ["廃止日", p.decisionAbolishDate],
    ["ユニークキー", p.uniqueKey],
  ]
    .filter(([, value]) => value)
    .map(([label, value]) => `<p class="popup-row"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`)
    .join("");

  return `<h3 class="popup-title">交通規制情報</h3>${rows || '<p class="popup-row">詳細なし</p>'}`;
}

function onEachFeature(feature, layer) {
  layer.bindPopup(renderPopup(feature));
  layer.on("click", () => {
    lastFeatureClickAt = Date.now();
  });
}

function getLabelLatLng(layer, geometryType) {
  if (geometryType === "Point") {
    return layer.getLatLng ? layer.getLatLng() : null;
  }

  if (geometryType === "LineString") {
    if (layer.getCenter) {
      return layer.getCenter();
    }
    if (layer.getBounds) {
      return layer.getBounds().getCenter();
    }
    return null;
  }

  if (layer.getBounds) {
    return layer.getBounds().getCenter();
  }

  return null;
}

function directionArrowsFromText(rawText) {
  const text = String(rawText || "");
  if (!text) {
    return "";
  }

  const found = [];
  const push = (arrow) => {
    if (arrow && !found.includes(arrow)) {
      found.push(arrow);
    }
  };

  if (text.includes("左折") || text.includes("左")) push("←");
  if (text.includes("直進") || text.includes("直行") || text.includes("北")) push("↑");
  if (text.includes("右折") || text.includes("右") || text.includes("東")) push("→");
  if (text.includes("南")) push("↓");
  if (text.includes("転回") || text.includes("Uターン") || text.includes("Ｕターン")) push("↺");
  if (text.includes("北東")) push("↗");
  if (text.includes("北西")) push("↖");
  if (text.includes("南東")) push("↘");
  if (text.includes("南西")) push("↙");

  return found.join("");
}

function repeatToken(token, count) {
  return Array.from({ length: count }, () => token);
}

function buildLanePattern(arrows, laneCount) {
  const normalizedCount = Number.isFinite(laneCount) && laneCount > 0 ? Math.floor(laneCount) : 0;
  const arrowList = [...String(arrows || "").replace(/\|/g, "").split("")].filter(Boolean);
  const uniqueArrows = [...new Set(arrowList)];

  if (normalizedCount <= 1) {
    return uniqueArrows.join("") || "↑";
  }

  if (uniqueArrows.length === 0) {
    if (normalizedCount === 2) {
      return "↑|→";
    }
    if (normalizedCount >= 3) {
      const lanes = repeatToken("↑", normalizedCount);
      lanes[0] = "←↑";
      lanes[normalizedCount - 1] = "→";
      return lanes.join("|");
    }
    return "↑";
  }

  if (uniqueArrows.length === 1) {
    return repeatToken(uniqueArrows[0], normalizedCount).join("|");
  }

  const hasLeft = uniqueArrows.includes("←");
  const hasUp = uniqueArrows.includes("↑");
  const hasRight = uniqueArrows.includes("→");

  if (hasLeft || hasRight) {
    const lanes = repeatToken(hasUp ? "↑" : "↑", normalizedCount);
    if (hasLeft) {
      lanes[0] = hasUp ? "←↑" : "←";
    }
    if (hasRight) {
      lanes[normalizedCount - 1] = "→";
    }
    return lanes.join("|");
  }

  const lanes = repeatToken(uniqueArrows[0], normalizedCount);
  if (uniqueArrows.length > 1) {
    lanes[normalizedCount - 1] = uniqueArrows[1];
  }
  return lanes.join("|");
}

function directionArrowFromGeometry(feature) {
  const g = feature?.geometry;
  if (!g || g.type !== "LineString" || !Array.isArray(g.coordinates) || g.coordinates.length < 2) {
    return "";
  }

  const first = g.coordinates[0];
  const last = g.coordinates[g.coordinates.length - 1];
  const dx = Number(last[0]) - Number(first[0]);
  const dy = Number(last[1]) - Number(first[1]);

  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (Math.abs(dx) < 1e-10 && Math.abs(dy) < 1e-10)) {
    return "";
  }

  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (deg > -22.5 && deg <= 22.5) return "→";
  if (deg > 22.5 && deg <= 67.5) return "↗";
  if (deg > 67.5 && deg <= 112.5) return "↑";
  if (deg > 112.5 && deg <= 157.5) return "↖";
  if (deg > 157.5 || deg <= -157.5) return "←";
  if (deg > -157.5 && deg <= -112.5) return "↙";
  if (deg > -112.5 && deg <= -67.5) return "↓";
  return "↘";
}

function reverseArrowText(text) {
  const map = {
    "←": "→",
    "→": "←",
    "↑": "↓",
    "↓": "↑",
    "↖": "↘",
    "↘": "↖",
    "↗": "↙",
    "↙": "↗",
  };
  return [...String(text || "")]
    .map((ch) => map[ch] || ch)
    .join("");
}

function speedLabelText(feature) {
  const ui = ensureDerived(feature);
  if (ui.category !== "速度規制") {
    return "";
  }

  if (!ui.speedValue || ui.speedValue <= 0) {
    return "";
  }

  return String(ui.speedValue);
}

function laneArrowText(feature) {
  const ui = ensureDerived(feature);
  if (ui.category !== "通行帯・車線") {
    return "";
  }

  const p = feature.properties || {};
  const inferredArrows =
    directionArrowsFromText(p.laneDirection) ||
    directionArrowsFromText(p.trafficMethod) ||
    directionArrowsFromText(p.specifiedDirection);

  const laneCount = extractInteger(p.laneCount);
  if (laneCount && laneCount > 1) {
    return buildLanePattern(inferredArrows, laneCount);
  }

  if (laneCount === 1 && inferredArrows) {
    return inferredArrows;
  }

  return inferredArrows || (laneCount && laneCount > 0 ? "↑" : "");
}

function oneWayArrowText(feature) {
  const ui = ensureDerived(feature);
  if (ui.category !== "方向・一方通行" || !ui.baseType.includes("一方通行")) {
    return "";
  }

  const p = feature.properties || {};
  const byText =
    directionArrowsFromText(p.specifiedDirection) ||
    directionArrowsFromText(p.approachDirection);
  if (byText) {
    return byText;
  }

  // typeD の一方通行は線形が「進入禁止方向」向きのことがあるため反転して表示する。
  return reverseArrowText(directionArrowFromGeometry(feature));
}

function renderAnnotations() {
  annotationLayer.clearLayers();

  if (!currentLayer) {
    return;
  }
  const showOverlayLabels = map.getZoom() >= MIN_OVERLAY_LABEL_ZOOM;

  let added = 0;
  currentLayer.eachLayer((layer) => {
    if (added >= MAX_LABEL_COUNT) {
      return;
    }

    const feature = layer.feature;
    if (!feature) {
      return;
    }

    const speedText = showOverlayLabels ? speedLabelText(feature) : "";
    const laneText = showOverlayLabels ? laneArrowText(feature) : "";
    const oneWayText = showOverlayLabels ? oneWayArrowText(feature) : "";

    if (!speedText && !laneText && !oneWayText) {
      return;
    }

    const latlng = getLabelLatLng(layer, feature.geometry?.type);
    if (!latlng) {
      return;
    }

    const chunks = [];
    if (speedText) {
      chunks.push(`<span class="speed-tag">${escapeHtml(speedText)}</span>`);
    }
    if (laneText) {
      chunks.push(`<span class="lane-tag">${escapeHtml(laneText)}</span>`);
    }
    if (oneWayText) {
      chunks.push(`<span class="oneway-tag">${escapeHtml(oneWayText)}</span>`);
    }

    const marker = L.marker(latlng, {
      interactive: false,
      zIndexOffset: 1000,
      icon: L.divIcon({
        className: "feature-label",
        html: chunks.join(" "),
      }),
    });

    annotationLayer.addLayer(marker);
    added += 1;
  });
}

function renderResultMeta(geoJson, item) {
  const metadata = geoJson?.metadata || {};
  const suffix = metadata.truncated ? " (上限到達)" : "";
  const visible = currentVisibleCount.toLocaleString();
  const total = (metadata.featureCount ?? geoJson.features.length).toLocaleString();

  metaCount.textContent = `${item.prefecture} 表示: ${visible} / ${total}${suffix}`;
}

function applyCurrentView({ fitBounds = false } = {}) {
  if (!currentGeoJson) {
    return;
  }

  if (currentLayer) {
    currentLayer.remove();
  }
  annotationLayer.clearLayers();

  currentLayer = L.geoJSON(currentGeoJson, {
    filter: (feature) => isTypeVisible(feature),
    style: styleByFeature,
    pointToLayer,
    onEachFeature,
  }).addTo(map);

  currentVisibleCount = currentLayer.getLayers().length;
  if (currentItem) {
    renderResultMeta(currentGeoJson, currentItem);
  }

  if (fitBounds && currentLayer.getLayers().length > 0) {
    const bounds = currentLayer.getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds.pad(0.08));
    }
  }

  renderAnnotations();
}

function populatePrefectureOptions(items) {
  const selected = prefectureSelect.value;

  itemById.clear();
  prefectureSelect.innerHTML = "";

  for (const item of items) {
    itemById.set(item.id, item);

    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = `${item.prefecture} (${item.id})`;
    prefectureSelect.append(option);
  }

  if (selected && itemById.has(selected)) {
    prefectureSelect.value = selected;
    return;
  }

  const preferred = itemById.has("R47") ? "R47" : items[0] ? items[0].id : "";
  if (preferred) {
    prefectureSelect.value = preferred;
  }
}

function renderIndexMeta(indexData) {
  metaTitle.textContent = `データ: ${indexData.title || "-"}`;
  metaRelease.textContent = `公開日: ${indexData.releaseDay || "-"}`;
  metaTargetMonth.textContent = `対象月: ${indexData.targetMonth || "-"}`;
  metaCount.textContent = `変換済みファイル数: ${indexData.count ?? indexData.items?.length ?? 0}`;

  if (Number.isFinite(indexData.maxFeatures) && indexData.maxFeatures >= 0) {
    maxFeaturesInput.value = String(indexData.maxFeatures);
  }
}

async function fetchConvertedIndex(refresh = false) {
  const query = refresh ? `?t=${Date.now()}` : "";
  const response = await fetch(`/geojson-data/index.json${query}`);
  if (!response.ok) {
    throw new Error("変換済みindex.jsonが見つかりません。先に `npm run convert` を実行してください。");
  }
  return response.json();
}

async function loadConvertedIndex(refresh = false, autoOverlay = false) {
  setStatus("変換済みGeoJSON一覧を読み込んでいます...", "info");

  const indexData = await fetchConvertedIndex(refresh);
  convertedIndex = indexData;
  populatePrefectureOptions(indexData.items || []);
  renderIndexMeta(indexData);

  if (autoOverlay && (indexData.items || []).length > 0) {
    await loadOverlay();
    return;
  }

  setStatus(`一覧読込完了: ${indexData.generatedAt || "生成日時不明"}`, "ok");
}

async function loadOverlay() {
  if (!convertedIndex) {
    setStatus("先に変換済み一覧を読み込んでください。", "error");
    return;
  }

  const selectedId = prefectureSelect.value;
  const item = itemById.get(selectedId);
  if (!item) {
    setStatus("都道府県データを選択してください。", "error");
    return;
  }

  setStatus(`${item.prefecture} のGeoJSONを表示しています...`, "info");

  const response = await fetch(`/geojson-data/${encodeURIComponent(item.file)}`);
  if (!response.ok) {
    throw new Error(`GeoJSON 読み込み失敗 (${response.status})`);
  }

  const geoJson = await response.json();
  currentGeoJson = geoJson;
  currentItem = item;

  resetTypeState(geoJson.features || []);
  renderTypeFilters();
  applyCurrentView({ fitBounds: true });

  const typeCount = typeState.size.toLocaleString();
  setStatus(`表示完了: ${item.prefecture}（規制種別 ${typeCount}）`, "ok");
}

function setAllTypeVisibility(visible) {
  for (const state of typeState.values()) {
    state.visible = visible;
  }
  renderTypeFilters();
  applyCurrentView({ fitBounds: false });
}

function setCategoryVisibility(category, visible) {
  for (const state of typeState.values()) {
    if (state.category === category) {
      state.visible = visible;
    }
  }
  renderTypeFilters();
  applyCurrentView({ fitBounds: false });
}

function setTypePanelCollapsed(collapsed) {
  isTypePanelCollapsed = Boolean(collapsed);
  typePanelElement.classList.toggle("collapsed", isTypePanelCollapsed);
  typePanelToggleButton.textContent = isTypePanelCollapsed ? "展開" : "折り畳み";
}

function updateFullscreenButtonState() {
  const isFullscreen = document.fullscreenElement === mapElement;
  mapFullscreenToggleButton.textContent = isFullscreen ? "全画面解除" : "地図を全画面";
}

async function toggleMapFullscreen() {
  if (document.fullscreenElement === mapElement) {
    await document.exitFullscreen();
    return;
  }

  await mapElement.requestFullscreen();
}

function toPointListFromLatLngs(latlngs) {
  const points = [];
  function walk(item) {
    if (!item) {
      return;
    }

    if (Array.isArray(item)) {
      item.forEach(walk);
      return;
    }

    if (typeof item.lat === "number" && typeof item.lng === "number") {
      points.push(map.latLngToContainerPoint(item));
    }
  }
  walk(latlngs);
  return points;
}

function distancePointToSegment(p, a, b) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  if (vx === 0 && vy === 0) {
    return p.distanceTo(a);
  }

  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy)));
  const proj = L.point(a.x + t * vx, a.y + t * vy);
  return p.distanceTo(proj);
}

function distanceToLayerInPixels(clickLatLng, layer) {
  const feature = layer.feature;
  if (!feature || !feature.geometry) {
    return Number.POSITIVE_INFINITY;
  }

  const clickPoint = map.latLngToContainerPoint(clickLatLng);
  const gType = feature.geometry.type;

  if (gType === "Point") {
    if (!layer.getLatLng) {
      return Number.POSITIVE_INFINITY;
    }
    return clickPoint.distanceTo(map.latLngToContainerPoint(layer.getLatLng()));
  }

  if (gType === "LineString" || gType === "Polygon") {
    const points = toPointListFromLatLngs(layer.getLatLngs ? layer.getLatLngs() : []);
    if (points.length < 2) {
      return Number.POSITIVE_INFINITY;
    }

    let min = Number.POSITIVE_INFINITY;
    for (let i = 1; i < points.length; i += 1) {
      const d = distancePointToSegment(clickPoint, points[i - 1], points[i]);
      if (d < min) {
        min = d;
      }
    }
    return min;
  }

  if (layer.getBounds) {
    return clickPoint.distanceTo(map.latLngToContainerPoint(layer.getBounds().getCenter()));
  }

  return Number.POSITIVE_INFINITY;
}

function tryOpenNearestFeature(latlng) {
  if (!currentLayer) {
    return;
  }

  let bestLayer = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  currentLayer.eachLayer((layer) => {
    const d = distanceToLayerInPixels(latlng, layer);
    if (d < bestDistance) {
      bestDistance = d;
      bestLayer = layer;
    }
  });

  if (bestLayer && bestDistance <= CLICK_TOLERANCE_PX) {
    bestLayer.openPopup(latlng);
  }
}

async function withUiLock(task) {
  reloadManifestButton.disabled = true;
  loadOverlayButton.disabled = true;

  try {
    await task();
  } catch (error) {
    console.error(error);
    setStatus(error.message || "不明なエラーが発生しました。", "error");
  } finally {
    reloadManifestButton.disabled = false;
    loadOverlayButton.disabled = false;
  }
}

reloadManifestButton.addEventListener("click", () => {
  withUiLock(() => loadConvertedIndex(true, true));
});

loadOverlayButton.addEventListener("click", () => {
  withUiLock(loadOverlay);
});

mapFullscreenToggleButton.addEventListener("click", async () => {
  try {
    await toggleMapFullscreen();
  } catch (error) {
    console.error(error);
    setStatus("全画面表示に切り替えできませんでした。", "error");
  }
});

typePanelToggleButton.addEventListener("click", () => {
  setTypePanelCollapsed(!isTypePanelCollapsed);
});

typesAllOnButton.addEventListener("click", () => {
  setAllTypeVisibility(true);
});

typesAllOffButton.addEventListener("click", () => {
  setAllTypeVisibility(false);
});

map.on("zoomend", () => {
  renderAnnotations();
});

map.on("click", (event) => {
  if (Date.now() - lastFeatureClickAt < 180) {
    return;
  }
  tryOpenNearestFeature(event.latlng);
});

document.addEventListener("fullscreenchange", () => {
  updateFullscreenButtonState();
  setTimeout(() => map.invalidateSize(), 40);
});

setTypePanelCollapsed(false);
updateFullscreenButtonState();
withUiLock(() => loadConvertedIndex(false, true));
