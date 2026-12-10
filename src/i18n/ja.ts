import type { Messages } from "./en";

export const ja: Messages = {
  animation: "アニメーション",
  shadow: "サイドバーの影",
  sidebar: { left: "左サイドバー", right: "右サイドバー" },
  toggle: {
    left: { open: "左サイドバーを展開", close: "左サイドバーを折りたたむ" },
    right: { open: "右サイドバーを展開", close: "右サイドバーを折りたたむ" },
  },
  pinButton: { left: "左サイドバーの表示固定", right: "右サイドバーの表示固定" },
  enabled: "自動開閉",
  pinned: "表示固定",
  numeric: {
    triggerWidth: "展開検知領域（px）",
    showDelay: "展開遅延（ms）",
    hideDelay: "折りたたみ遅延（ms）",
    leaveMargin: "折りたたみ判定余裕幅（px）",
    animationDuration: "アニメーション時間（ms）",
  },
  advanced: "高度な設定",
  debug: "デバッグログ",
  reset: "初期設定に戻す",
  resetQuestion: "プラグインの設定を初期値に戻しますか？ 左右のピン留めと保存した希望幅も初期化します。",
  cancel: "キャンセル",
  paused: "サイドバーの自動開閉を一時停止しました",
  resumed: "サイドバーの自動開閉を再開しました",
  saveFailed: "Auto Hide Sidebars の設定を保存できませんでした。",
  issue: {
    structure: "標準のサイドバー構造を確認できないため、自動開閉を停止しています。",
    geometry: "現在のレイアウトにサイドバーを重ねられないため、自動開閉を停止しています。",
  },
  commands: {
    pause: "サイドバーの自動開閉を一時停止または再開",
    autoHide: { left: "左サイドバーの自動開閉を切り替え", right: "右サイドバーの自動開閉を切り替え" },
    pin: { left: "左サイドバーの表示固定を切り替え", right: "右サイドバーの表示固定を切り替え" },
    pinBoth: "左右のサイドバーを表示固定",
    unpinBoth: "左右のサイドバーの表示固定を解除",
    collapse: "固定されていないサイドバーを折りたたむ",
  },
};
