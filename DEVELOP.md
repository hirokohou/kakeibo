# 開発メモ

このリポジトリの main は、そのまま GitHub Pages で公開されます。

## ファイル

| ファイル | なに？ |
|---|---|
| `src/app.js` | アプリの元のソース。**直すときはここを直す** |
| `app.js` | `src/app.js` からビルドしたもの（公開されるのはこちら） |
| `index.html` | 画面とスタイル |
| `sw.js` | オフライン用。公開するたびに `VERSION` を上げると、スマホが新しい版に切り替わる |
| `firebase-config.js` | Firebase の接続設定（このリポジトリの本番用。書き換えない） |
| `push-config.js` | 通知サーバーの URL と公開鍵 |
| `worker/worker.js` | 通知サーバー（Cloudflare Workers）。秘密鍵は Cloudflare 側にだけあり、ここには入れない |
| `firestore.rules` | Firestore のルール。Firebase コンソールに貼るもの（このファイルを置いても自動では反映されない） |

## ビルド

```bash
npm ci
npm run build
```

`src/app.js` を直したら、ビルドした `app.js` も一緒にコミットします。
`app.js` だけを直すと、次に `src/app.js` からビルドしたときにその修正が消えるので、`app.js` を直接直さないでください。
