# AI Avatar Studio

ローカル実行とクラウド API を自由に切り替えられる、動画アバター＋音声対話対応のデスクトップ AI アプリケーション（Electron + Next.js + SQLite）です。

## ダウンロード

最新のインストーラーは **[GitHub Releases](https://github.com/appdevelopmentworks/ai-avatar-studio/releases/latest)** からダウンロードできます。

- **Windows (x64)**: `AI-Avatar-Studio-Setup-*-x64.exe`
- **macOS (Apple Silicon)**: `AI-Avatar-Studio-*-arm64.dmg`
- **macOS (Intel)**: `AI-Avatar-Studio-*-x64.dmg`

> [!NOTE]
> 未署名ビルドのため、初回起動時に OS の警告が表示される場合があります。
> - **Windows**: SmartScreen の画面で「詳細情報」→「実行」をクリック
> - **macOS**: アプリを右クリック→「開く」で起動（または「システム設定」→「プライバシーとセキュリティ」で許可）

## 主な機能

- **ハイブリッド LLM**: Ollama（ローカル） / Gemini API（Google 検索グラウンディング対応） / OpenRouter / OpenAI 互換 API
- **マルチ TTS（句読点ストリーミング再生）**: Irodori-TTS-Server / VOICEVOX ENGINE / Gemini TTS
- **音声入力（PTT・ハンズフリー Silero VAD）**: Faster-Whisper（ローカル） / Gemini Audio / Web Speech API、発話中自動ミュート & Barge-in
- **アバター動画ステートマシン & Pet Mode**: デュアルバッファ切替、透過・クリック透過・最前面常駐（`Ctrl+Shift+H` / `Cmd+Shift+H`）、外部リアルタイムリップシンク API 連携（任意）
- **キャラクター管理**: GUI からの作成・編集・シート画像/モーション/参照音声（`.wav`/`.m4a`等）割当・フォルダ/ZIP インポート＆エクスポート（サンプルキャラ `AIカンナ` / `AIヤマト` 同梱）
- **SQLite 履歴 & 長期記憶**: 全文検索（FTS5）、自動要約＆プロンプト注入、履歴 JSON/Markdown/HTML エクスポート・クリア
- **ハイブリッド RAG（ドキュメント参照）**: PDF / Markdown (`.md`) / テキスト (`.txt`) をローカル SQLite へ索引化。Ollama（完全ローカル）/ Gemini Embedding（クラウド）/ OpenAI互換 / キーワード検索のみ（FTS5 `trigram`）の切替、スコープ管理（共通・キャラ専用・会話限定）、厳格モード、チャット出典リファレンス表示に対応

## 開発者向けクイックスタート

```bash
npm install
npm run dev
```

### テスト・ビルド

```bash
npm run typecheck
npm test
npm run dist:win   # Windows NSIS インストーラー生成
npm run dist:mac   # macOS DMG 生成（macOS 環境）
```

### GitHub Releases へのリリース手順

バージョンタグ（`v*`）をプッシュすると、GitHub Actions（[release.yml](.github/workflows/release.yml)）が Windows `.exe` と macOS `.dmg` を自動ビルドして GitHub Releases に公開します。

```bash
git tag v0.1.0
git push origin v0.1.0
```
