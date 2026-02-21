const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const { once } = require("events");
const { Readable } = require("stream");
const unzipper = require("unzipper");
const iconv = require("iconv-lite");
const { parse } = require("csv-parse");

const JARTIC_BASE = "https://www.jartic.or.jp/d/opendata";
const MANIFEST_URL = `${JARTIC_BASE}/opendata.json`;
const DEFAULT_MAX_FEATURES = 3000;
const HARD_MAX_FEATURES = 1000000;

const PREFECTURE_BY_ID = {
  R01: "北海道",
  R02: "青森県",
  R03: "岩手県",
  R04: "宮城県",
  R05: "秋田県",
  R06: "山形県",
  R07: "福島県",
  R08: "茨城県",
  R09: "栃木県",
  R10: "群馬県",
  R11: "埼玉県",
  R12: "千葉県",
  R13: "東京都",
  R14: "神奈川県",
  R15: "新潟県",
  R16: "富山県",
  R17: "石川県",
  R18: "福井県",
  R19: "山梨県",
  R20: "長野県",
  R21: "岐阜県",
  R22: "静岡県",
  R23: "愛知県",
  R24: "三重県",
  R25: "滋賀県",
  R26: "京都府",
  R27: "大阪府",
  R28: "兵庫県",
  R29: "奈良県",
  R30: "和歌山県",
  R31: "鳥取県",
  R32: "島根県",
  R33: "岡山県",
  R34: "広島県",
  R35: "山口県",
  R36: "徳島県",
  R37: "香川県",
  R38: "愛媛県",
  R39: "高知県",
  R40: "福岡県",
  R41: "佐賀県",
  R42: "長崎県",
  R43: "熊本県",
  R44: "大分県",
  R45: "宮崎県",
  R46: "鹿児島県",
  R47: "沖縄県",
};

function parseArgs(argv) {
  const options = {
    all: false,
    prefIds: [],
    maxFeatures: DEFAULT_MAX_FEATURES,
    outDir: path.resolve(process.cwd(), "data", "geojson"),
  };
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--all") {
      options.all = true;
      continue;
    }

    if (arg === "--pref" || arg === "-p") {
      const value = argv[i + 1] || "";
      i += 1;
      value
        .split(",")
        .map((v) => v.trim().toUpperCase())
        .filter(Boolean)
        .forEach((v) => options.prefIds.push(v));
      continue;
    }

    if (arg === "--max-features") {
      const raw = Number(argv[i + 1]);
      i += 1;
      if (Number.isFinite(raw) && raw >= 0) {
        options.maxFeatures = raw === 0 ? 0 : Math.min(Math.floor(raw), HARD_MAX_FEATURES);
      }
      continue;
    }

    if (arg === "--out-dir") {
      const value = argv[i + 1] || "";
      i += 1;
      if (value) {
        options.outDir = path.resolve(process.cwd(), value);
      }
      continue;
    }

    positional.push(arg);
  }

  // npm run on Windows can strip unknown --flags; support positional fallback.
  for (const arg of positional) {
    const trimmed = String(arg || "").trim();
    if (!trimmed) {
      continue;
    }

    if (/^[Rr]\d{2}(,[Rr]\d{2})*$/.test(trimmed)) {
      trimmed
        .split(",")
        .map((v) => v.trim().toUpperCase())
        .forEach((v) => options.prefIds.push(v));
      continue;
    }

    if (/^\d+$/.test(trimmed)) {
      const raw = Number(trimmed);
      options.maxFeatures = raw === 0 ? 0 : Math.min(Math.floor(raw), HARD_MAX_FEATURES);
      continue;
    }

    if (trimmed.includes("/") || trimmed.includes("\\")) {
      options.outDir = path.resolve(process.cwd(), trimmed);
    }
  }

  options.prefIds = [...new Set(options.prefIds)];
  return options;
}

function buildZipUrl(link) {
  if (typeof link !== "string" || !link.startsWith("/") || link.includes("..") || !link.endsWith(".zip")) {
    throw new Error("不正なZIPリンクです。");
  }
  return `${JARTIC_BASE}${link}`;
}

function compactProperties(properties) {
  return Object.fromEntries(
    Object.entries(properties)
      .map(([key, value]) => [key, typeof value === "string" ? value.trim() : value])
      .filter(([, value]) => value !== "" && value !== undefined && value !== null),
  );
}

function parseCoordinatePairs(rawValue) {
  if (typeof rawValue !== "string" || rawValue.trim() === "") {
    return [];
  }

  return rawValue
    .split(";")
    .map((token) => token.trim())
    .filter(Boolean)
    .map((token) => {
      const parts = token.split(/\s+/).filter(Boolean);
      if (parts.length < 2) {
        return null;
      }

      const lon = Number(parts[0]);
      const lat = Number(parts[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
        return null;
      }

      if (lon < 120 || lon > 155 || lat < 20 || lat > 50) {
        return null;
      }

      return [lon, lat];
    })
    .filter(Boolean);
}

function closeRingIfNeeded(coordinates) {
  if (coordinates.length < 3) {
    return null;
  }

  const first = coordinates[0];
  const last = coordinates[coordinates.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) {
    return coordinates;
  }
  return [...coordinates, first];
}

function resolveGeometry(pointLineAreaCode, coordinates) {
  if (coordinates.length === 0) {
    return null;
  }

  if (pointLineAreaCode === "1") {
    return {
      type: "Point",
      coordinates: coordinates[0],
    };
  }

  if (pointLineAreaCode === "3") {
    const ring = closeRingIfNeeded(coordinates);
    if (!ring) {
      return null;
    }
    return {
      type: "Polygon",
      coordinates: [ring],
    };
  }

  if (coordinates.length === 1) {
    return {
      type: "Point",
      coordinates: coordinates[0],
    };
  }

  return {
    type: "LineString",
    coordinates,
  };
}

function toFeature(row) {
  const coordinates = parseCoordinatePairs(row["規制場所の経度緯度"]);
  const geometry = resolveGeometry(String(row["点・線・面コード"] || "").trim(), coordinates);
  if (!geometry) {
    return null;
  }

  const scheduleProperties = {};
  for (let i = 1; i <= 5; i += 1) {
    scheduleProperties[`targetPeriodStart${i}`] = row[`対象期間${i}_開始`];
    scheduleProperties[`targetPeriodEnd${i}`] = row[`対象期間${i}_終了`];
    scheduleProperties[`regulationTimeStart${i}`] = row[`規制時間${i}_開始`];
    scheduleProperties[`regulationTimeEnd${i}`] = row[`規制時間${i}_終了`];
    scheduleProperties[`weekdayCode${i}`] = row[`規制曜日コード${i}`];

    scheduleProperties[`exclusionPeriodStart${i}`] = row[`除外期間${i}_開始`];
    scheduleProperties[`exclusionPeriodEnd${i}`] = row[`除外期間${i}_終了`];
    scheduleProperties[`exclusionTimeStart${i}`] = row[`除外時間${i}_開始`];
    scheduleProperties[`exclusionTimeEnd${i}`] = row[`除外時間${i}_終了`];
    scheduleProperties[`exclusionWeekdayCode${i}`] = row[`除外曜日コード${i}`];
  }

  const properties = compactProperties({
    prefectureCode: row["都道府県コード"],
    policeCode: row["警察署コード"],
    regulationTypeCode: row["共通規制種別コード"],
    regulationTypeName: row["県別規制種別名称"],
    regulationContent: row["規制内容"],
    regulationCondition: row["規制条件"],
    roadName: row["路線名(代表)"],
    approachDirection: row["進入方向(文字)"],
    prohibitedDirection: row["禁止する方向(文字)"],
    specifiedDirection: row["指定する方向(文字)"],
    speed: row["速度"],
    laneCount: row["車両通行帯数"],
    laneDesignation: row["通行帯の指定"],
    laneDirection: row["通行帯内容"],
    trafficMethod: row["通行方法"],
    decisionDate: row["意思決定日(新規)"],
    decisionRevisionDate: row["意思決定改正日"],
    decisionAbolishDate: row["意思決定廃止日"],
    updateDate: row["データ更新日"],
    regulationReason: row["規制理由"],
    remarks: row["備考"],
    uniqueKey: row["ユニークキー"],
    ...scheduleProperties,
  });

  return {
    type: "Feature",
    geometry,
    properties,
  };
}

function isPrematureCloseError(error) {
  return Boolean(
    error &&
      (error.code === "ERR_STREAM_PREMATURE_CLOSE" ||
        error.code === "ABORT_ERR" ||
        /premature close/i.test(String(error.message || ""))),
  );
}

async function fetchManifest() {
  const response = await fetch(MANIFEST_URL, {
    headers: {
      "User-Agent": "jartic-geojson-converter/0.1",
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(`manifest 取得失敗: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  if (!Array.isArray(data)) {
    throw new Error("manifest の形式が不正です。");
  }

  const typeD = data.find((item) => item && item.type === "typeD");
  if (!typeD || !Array.isArray(typeD.targetList)) {
    throw new Error("typeD エントリが manifest にありません。");
  }

  return typeD;
}

function selectTargets(typeD, options) {
  if (options.all || options.prefIds.length === 0) {
    return typeD.targetList;
  }

  const idSet = new Set(options.prefIds);
  const selected = typeD.targetList.filter((item) => idSet.has(String(item.id || "").toUpperCase()));

  if (selected.length === 0) {
    throw new Error("指定された --pref が最新typeD一覧に存在しません。");
  }

  return selected;
}

function writeAsync(stream, chunk) {
  return new Promise((resolve, reject) => {
    stream.write(chunk, (error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

async function convertCsvEntryToGeoJsonFile(entry, outputPath, maxFeatures, staticMetadata) {
  const tmpPath = `${outputPath}.tmp`;
  const writer = fs.createWriteStream(tmpPath, { encoding: "utf8" });
  const csvParser = parse({
    bom: true,
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    relax_quotes: true,
    trim: true,
  });

  const decoded = entry.pipe(iconv.decodeStream("cp932"));
  const records = decoded.pipe(csvParser);

  let rowsProcessed = 0;
  let rowsWithGeometry = 0;
  let droppedNoGeometry = 0;
  let featureCount = 0;
  let truncated = false;
  let firstFeature = true;

  await writeAsync(writer, '{"type":"FeatureCollection","features":[\n');

  try {
    for await (const row of records) {
      rowsProcessed += 1;
      const feature = toFeature(row);
      if (!feature) {
        droppedNoGeometry += 1;
        continue;
      }

      rowsWithGeometry += 1;

      if (maxFeatures > 0 && featureCount >= maxFeatures) {
        truncated = true;
        entry.destroy();
        break;
      }

      const featureJson = JSON.stringify(feature);
      if (!firstFeature) {
        await writeAsync(writer, ',\n');
      }
      await writeAsync(writer, featureJson);
      firstFeature = false;
      featureCount += 1;
    }
  } catch (error) {
    if (!(truncated && isPrematureCloseError(error))) {
      writer.destroy(error);
      throw error;
    }
  }

  const metadata = {
    ...staticMetadata,
    csvPath: entry.path,
    rowsProcessed,
    rowsWithGeometry,
    droppedNoGeometry,
    featureCount,
    maxFeatures,
    truncated,
    generatedAt: new Date().toISOString(),
  };

  await writeAsync(writer, `\n],"metadata":${JSON.stringify(metadata)}}\n`);
  writer.end();
  await once(writer, "finish");

  await fsp.rename(tmpPath, outputPath);

  return metadata;
}

async function convertTarget(target, typeD, options) {
  const zipUrl = buildZipUrl(target.link);
  const outputFileName = `${target.id}.geojson`;
  const outputPath = path.join(options.outDir, outputFileName);

  console.log(`[convert] ${target.id} ${PREFECTURE_BY_ID[target.id] || ""} 開始`);

  const response = await fetch(zipUrl, {
    headers: {
      "User-Agent": "jartic-geojson-converter/0.1",
      Accept: "application/zip,application/octet-stream",
    },
  });

  if (!response.ok || !response.body) {
    throw new Error(`ZIP 取得失敗: ${response.status} ${response.statusText}`);
  }

  const zipStream = Readable.fromWeb(response.body);
  const entries = zipStream.pipe(unzipper.Parse({ forceStream: true }));

  for await (const entry of entries) {
    if (entry.type === "File" && entry.path.toLowerCase().endsWith(".csv")) {
      const metadata = await convertCsvEntryToGeoJsonFile(entry, outputPath, options.maxFeatures, {
        id: target.id,
        prefecture: PREFECTURE_BY_ID[target.id] || target.id,
        link: target.link,
        zipUrl,
        targetMonth: typeD.targetMonth,
        releaseDay: typeD.releaseDay,
      });

      console.log(
        `[convert] ${target.id} 完了 features=${metadata.featureCount} rows=${metadata.rowsProcessed} truncated=${metadata.truncated}`,
      );

      return {
        id: target.id,
        prefecture: PREFECTURE_BY_ID[target.id] || target.id,
        link: target.link,
        file: outputFileName,
        metadata,
      };
    }

    entry.autodrain();
  }

  throw new Error(`ZIP 内に CSV が見つかりません: ${target.id}`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  await fsp.mkdir(options.outDir, { recursive: true });

  const typeD = await fetchManifest();
  const targets = selectTargets(typeD, options);

  const results = [];
  for (const target of targets) {
    const converted = await convertTarget(target, typeD, options);
    results.push(converted);
  }

  const indexPayload = {
    source: MANIFEST_URL,
    type: typeD.type,
    title: typeD.title,
    targetMonth: typeD.targetMonth,
    releaseDay: typeD.releaseDay,
    generatedAt: new Date().toISOString(),
    maxFeatures: options.maxFeatures,
    count: results.length,
    items: results,
  };

  await fsp.writeFile(path.join(options.outDir, "index.json"), `${JSON.stringify(indexPayload, null, 2)}\n`, "utf8");
  console.log(`[convert] index.json 出力完了 count=${results.length} outDir=${options.outDir}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
