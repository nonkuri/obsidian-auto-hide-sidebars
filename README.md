# Auto Hide Sidebars

Auto Hide Sidebars は、ウィンドウ端にマウスを近づけたときに Obsidian 標準のサイドバーを本文の上に表示するデスクトップ用プラグインです。左右を個別に設定でき、ノート領域の寸法を保ったまま表示の切り替えや幅の変更ができます。

Auto Hide Sidebars reveals Obsidian’s native sidebars when the pointer approaches a window edge. Each side opens over the note area and can be pinned or resized independently.

## インストール / Installation

[最新版をダウンロード / Download the latest release](https://github.com/nonkuri/obsidian-auto-hide-sidebars/releases/latest)

Obsidian Desktop 1.15.1 以降を対象とします。リリースの `main.js`、`manifest.json`、`styles.css` を保管庫の `.obsidian/plugins/auto-hide-sidebars/` に置き、Obsidian のコミュニティプラグイン設定で有効にします。

Requires Obsidian Desktop 1.15.1 or later. Copy `main.js`, `manifest.json`, and `styles.css` from the release to `.obsidian/plugins/auto-hide-sidebars/` in the vault, then enable the plugin in Community plugins.

## 使い方 / Usage

左右端の検知領域にカーソルを置くと対応するサイドバーが開き、離れると閉じます。サイドバー上部のピンボタンで表示固定を切り替えられます。標準の開閉ボタンやコマンドも使えます。設定から検知幅、待機時間、表示固定を左右個別に調整できます。本文の横にサイドバー分の幅を確保したい側は、自動開閉をオフにして標準ボタンで開いてください。

Use the pin button at the top of an open sidebar to toggle pinning for that side. Use the command palette to pause or resume automatic control, toggle auto-hide or pinning on either side, pin or unpin both sides, and collapse unpinned sidebars. To keep a sidebar beside the note area, switch off auto-hide for that side and open it with the native toggle. The plugin uses the Obsidian display language for Japanese and English.

## 開発 / Development

Node.js 24 と npm を使用します。

```sh
npm ci
npm run check
```

`npm run check` は静的検査、単体テスト、本番ビルドを実行します。`npm run dev` はソースを監視して `main.js` を再ビルドします。プラグイン本体の実行時依存は Obsidian Plugin API のみです。

[仕様書](docs/specification.md) · [実機テスト手順](docs/verification.md)
