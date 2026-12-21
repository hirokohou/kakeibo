// 通知用サーバー（Cloudflare Worker）の設定。空のあいだは通知の機能は表示されません。
// vapid は公開鍵（秘密ではありません）。
window.PUSH_CONFIG = {
  url: "https://kakeibo-push.kakeibo-hirokohou.workers.dev",
  vapid: "BLVOrJ1ECrlIsUJfFuQAFictbinEcjXAtdzz4Ev8pdVNtGsYF-YxmTh7JmotdoMsv3zvGjA2ggczpgRgWNS394U"
};
