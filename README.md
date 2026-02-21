# JARTIC 交通規制 GeoJSON 変換 + OSM 表示

このプロジェクトは、次の **2つのアプリ** に分離しています。

1. **変換アプリ**: JARTIC `typeD` ZIP を事前に GeoJSON へ変換
2. **表示アプリ**: 変換済み GeoJSON を OpenStreetMap にオーバーレイ表示

## 事前準備

Windows で npm を使うための準備手順: [`docs/windows-npm-setup.md`](docs/windows-npm-setup.md)

## 構成

- `apps/converter/app.js`
  - JARTIC `opendata.json` を取得
  - `typeD` ZIP をダウンロード
  - CSV(CP932) を GeoJSON へ変換
  - `data/geojson/*.geojson` と `data/geojson/index.json` を出力
- `apps/viewer/server.js`
  - `public/` を配信
  - `data/geojson/` を `/geojson-data` として配信

## セットアップ

```bash
npm install
```

## 1) 事前変換アプリ

### 例: 沖縄のみ変換

```bash
npm run convert -- --pref R47
```

### 例: 複数都道府県

```bash
npm run convert -- --pref R13,R27,R47
```

### 例: 全都道府県

```bash
npm run convert -- --all
```

### 主なオプション

- `--pref R13,R47` : 対象都道府県ID（カンマ区切り）
- `--all` : 全都道府県
- `--max-features 3000` : 1ファイルあたりの出力上限（`0` は上限なし）
- `--out-dir data/geojson` : 出力先ディレクトリ

## 2) 表示アプリ

```bash
npm start
```

起動後、ブラウザで `http://localhost:3000` を開きます。

表示アプリは `data/geojson/index.json` を読み込み、選択した都道府県の `*.geojson` を地図表示します。

表示機能:

- 規制種別ごとの色分け
- 規制種別をカテゴリ別で表示し、ON/OFF（初期状態は全OFF）
- 各カテゴリ見出しに「速度数字/車線矢印はズーム15以上」の注記を表示
- 規制種別パネルを折り畳み/展開
- 規制カテゴリごとに折り畳み/展開
- 規制カテゴリごとに一括ON/OFF
- 速度規制の数値ラベル表示
  - 速度値は線の近くに常時表示
- 車両通行帯の矢印ラベル表示
  - 例: `←↑|↑|→` の車線パターン形式
- 一方通行の許可方向矢印表示（方向列が空の場合は線形方向で補完）
- 線クリックしやすさ向上（近傍線の自動選択）
- 地図の全画面表示切替
- 速度/車線/方向ラベルはズームレベル 15 以上で表示

## 出力ファイル

- `data/geojson/index.json` : 変換済みデータの一覧・メタデータ
- `data/geojson/Rxx.geojson` : 都道府県ごとの GeoJSON

## 注意事項

- 先に `npm run convert` を実行しないと表示アプリは読み込めません。
- 変換アプリを更新した場合は `npm run convert` を再実行してください。
- 上限なし（`--max-features 0`）はファイルサイズが大きくなり、表示負荷が高くなります。
- JARTIC オープンデータの利用規約を確認し、利用条件に従ってください。
- データ出典: `https://www.jartic.or.jp/service/opendata/`
