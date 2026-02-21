# Windows で npm を使うための事前準備

このプロジェクトを実行する前に、以下を一度だけ実施してください。

## 1. Node.js (LTS) をインストール

どちらか一方でインストールします。

### 公式インストーラー

1. https://nodejs.org/ja から LTS 版をダウンロード
2. インストーラーを実行
3. `Add to PATH` を有効にしたまま完了

### winget

```powershell
winget install OpenJS.NodeJS.LTS
```

## 2. インストール確認

PowerShell を開き直して、以下を実行します。

```powershell
node -v
npm -v
```

どちらもバージョン番号が表示されれば OK です。

## 3. 実行ポリシーでスクリプト実行が止まる場合

`npm` 実行時に `running scripts is disabled` のようなエラーが出る場合は、現在ユーザーだけ許可します。

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

その後、PowerShell を再起動して再実行してください。

## 4. プロジェクト初期化
このプロジェクトを GitHub のダウンロード機能でダウンロードした場合は、 ZIP ファイルを展開します。展開したフォルダーにて PowerShell を開き、下記のコマンドを実行します。
※ Windows 11 の場合は、フォルダー内の何もない場所を右クリックし、[ターミナルで開く] を選択すると開けます。

```powershell
npm install
```

## 5. 利用開始
その後は [`README.md`](../README.md) の手順をご参照ください。