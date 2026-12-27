# REQUIREMENTS.md — Hybrid Local/Cloud AI Avatar Desktop App

> **Antigravity向け運用指示:**
> 本ドキュメントを単一の仕様正本（Source of Truth）として実装を進めること。
> 実装は必ず **Section 9（開発フェーズ）** の順序に従い、1フェーズ完了ごとに動作確認とビルド検証を行ってから次フェーズへ進むこと。
> `[仮決め]` と記載された項目は現時点の確定仕様として実装し、ユーザーから明示的な変更指示があった場合のみ差し替えること。

---

## 1. プロジェクト概要と目的

### 1.1 コンセプト
MacおよびWindowsで動作する、音声・テキスト対話型のデスクトップAIアバターアプリケーション。
ドラマ『VIVANT』の「AIハヤト」のように、画面上に常駐するキャラクターが自然な声と全身の演技モーションで応答する体験を提供する。

### 1.2 コア設計思想
1. **ハイブリッド推論（スペック自動適応）:** ハイスペックPCでは完全ローカル（Ollama + Irodori-TTS/VOICEVOX + Faster-Whisper）、低スペックPCではクラウドAPI（Gemini API / OpenRouter + Gemini TTS）を設定画面からシームレスに切り替えられる。
2. **アニメ調・実写系の両対応:** 状態別ループ動画のデュアルバッファ再生により、アニメ調・実写系どちらのアバターもGPU負荷を極小化して滑らかに動作させる。
3. **ユーザーカスタマイズ性:** キャラクターシート・プロンプト・参照音声・モーション動画を「キャラクターパック」単位で自由に差し替えられる。
4. **ローカルファースト・プライバシー重視:** 会話履歴（SQLite）、暗号化APIキー、キャラクターアセットはすべてユーザーのローカル環境に保存し、選択した推論プロバイダー以外へデータを送信しない。

### 1.3 スコープ外（MVPでは実装しないこと）
* `[仮決め]` キャラクターシート画像から動画モーション（I2V）をアプリ内で自動生成する機能（動画制作は外部ツールで行い、本アプリは登録・再生に専念する）。
* `[仮決め]` MCPクライアントやPC自動操作エージェント機能（将来拡張として、OpenAI互換のカスタムエンドポイント接続余地のみ残す）。
* クラウド同期・ユーザーアカウント認証・課金機能・外部テレメトリ送信。
* 3Dモデル（VRM）およびLive2Dのネイティブ描画（本版は動画ステートマシンに特化する）。

---

## 2. 技術スタックとアーキテクチャ制約

### 2.1 採用技術
| レイヤー | 技術 | 補足・制約 |
|---|---|---|
| デスクトップ基盤 | **Electron（最新LTS）** | Windows 11 (x64) / macOS 14+ (arm64優先) |
| フロントエンド | **Next.js (App Router) + TypeScript** | Strictモード有効 |
| スタイリング / 状態 | **Tailwind CSS + Zustand** | UI状態・対話状態・アバター状態を分離管理 |
| データベース | **SQLite (`better-sqlite3`)** `[仮決め]` | **Mainプロセス専用**。Rendererから直接アクセス禁止 |
| APIキー暗号化 | **Electron `safeStorage`** | OSネイティブ暗号化（Keychain / DPAPI）で `secrets.enc` に保存 |
| アバター再生 | **HTML5 `<video>` デュアルバッファ** | WebM (VP9 Alpha) / MP4 (H.264) 対応、CSSクロスフェード |
| 音声検知（VAD） | **Silero VAD (ONNX / WASM)** | ブラウザ/Renderer側でローカル実行 |
| パッケージング | **electron-builder** | Win: NSIS (`.exe`), Mac: `.dmg` |

### 2.2 セキュリティ・プロセス境界ルール（厳守）
* `BrowserWindow` は `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` を基本とする。
* APIキーの復号、LLM/TTS/STTへの外部HTTP通信、SQLite操作、ローカルファイルI/Oはすべて **Electron Mainプロセス** で実行し、Preloadスクリプト経由の型安全なIPC（`window.desktopAPI`）のみをRendererへ公開する。
* APIキーを `localStorage`, `app-settings.json`, Rendererメモリ上に平文保存してはならない。
* ローカルの動画・画像・音声ファイルは、Electronのカスタムプロトコル（`avatar-asset://`）経由で安全にストリーム配信する（パストラバーサル防止必須）。

---

## 3. 画面一覧とUI/UX要件

### 3.1 画面・モード構成
1. **メイン対話画面（通常ウィンドウモード）**
   * 左／中央：アバター表示エリア（背景表示または単色／透過切替）＋ 字幕オーバーレイ。
   * 右側（折りたたみ可能）：チャット履歴ペイン（テキスト入力欄、送信ボタン、マイク状態インジケータ、割り込み停止ボタン）。
   * 上部ツールバー：キャラクター切替ドロップダウン、セッション切替、常駐モード切替ボタン、設定ボタン。
2. **デスクトップ常駐モード（Pet Mode）**
   * フレームレス・背景透過・最前面固定（Always on Top）。
   * キャラクター描画領域外（透過部分）は背後のウィンドウへクリック透過する。
   * ホバー時のみ、ドラッグ移動ハンドル・マイクボタン・通常モード復帰ボタン・直近1発言の吹き出しを表示。
   * `[仮決め]` グローバルショートカット `Ctrl+Shift+H`（macOSは `Cmd+Shift+H`）で表示／非表示を切り替え可能。
3. **設定画面（モーダルまたは専用ルート `/settings`）**
   * ワンクリックプリセット切替（「完全ローカル」「完全クラウド」「ハイブリッド」）。
   * LLM / TTS / STT 各プロバイダー選択、接続URL・モデル名・パラメータ設定、APIキー入力（マスク表示）、**接続テストボタン**。
   * 音声UX設定（VAD感度、発話終了待機時間、発話中自動ミュート／Barge-in切替）。
   * データ保存先ディレクトリ変更、会話履歴エクスポート／全削除。
4. **キャラクター管理画面（`/characters`）**
   * 登録済みキャラクター一覧表示（サムネイル・スタイル区分：アニメ/実写・適用中バッジ）。
   * 新規作成／編集フォーム（名前、スタイル、`system-prompt.md` 編集、キャラクターシート画像登録、参照音声登録、ステート別動画登録、プロバイダー別音声上書き設定）。
   * キャラクターパックのフォルダ／ZIPインポート・エクスポート。
   * インポート／作成時に「オリジナル素材または許諾済み素材を使用すること」の確認チェックボックスを表示。
5. **会話履歴ドロワー**
   * キャラクター別／全件のセッション一覧、セッション作成・削除・タイトル自動生成。
   * SQLite全文検索による過去発言のキーワード検索。

---

## 4. 機能要件（詳細）

### 4.1 対話ストリーミング＆タグ分離パイプライン
1. ユーザー入力（テキストまたはSTT文字起こし結果）をSQLiteの `messages` テーブルへ保存し、アバターを `thinking` 状態へ遷移させる。
2. 選択中LLMプロバイダーへ「システムプロンプト＋許可タグ規約＋直近Nターンの履歴（＋Phase 4では長期記憶要約）」を送信し、SSEストリーミング受信を開始する。
3. **タグ分離パーサー仕様:**
   * LLMは返答の先頭や感情転換点に `[action:<種別>][emotion:<種別>]` 形式のタグを出力する。
   * パーサーが `[...]` タグを検知した瞬間、`profile.json` の `tagMapping` を参照してアバターのモーション状態を即時切替する。
   * 字幕表示・TTS入力・SQLiteの本文保存にはタグを完全除去したテキストを使用し、抽出されたタグ配列は `messages.metadata_json` に記録する。
4. **句読点ストリーミングTTS:**
   * タグ除去後のストリーム文字列を `[。！？\n]` で文単位に分割し、先頭1文が確定した時点で即座にTTSプロバイダーへ非同期キュー投入する。
   * 音声チャンクは生成順にWeb Audio APIキューでギャップレス再生する。
   * 全文の再生完了後、アバターを `idle` 状態へ戻す。

### 4.2 プロバイダー抽象化仕様
すべてMainプロセス内で共通インターフェースとして実装する。

#### A. LLM (`LLMProvider`)
| ID | 種別 | 接続方式 | 必須設定 |
|---|---|---|---|
| `ollama` | ローカル | OpenAI互換 `/v1/chat/completions` | `baseUrl` (`[http://127.0.0.1:11434/v1](http://127.0.0.1:11434/v1)`), `model` (`qwen4:35b-a3b`), `numCtx` |
| `gemini` | クラウド | Google Gemini API (公式SDKまたはREST) | `GEMINI_API_KEY`, `model` (`gemini-3.8-flash` 等) |
| `openrouter` | クラウド | OpenAI互換 `[https://openrouter.ai/api/v1](https://openrouter.ai/api/v1)` | `OPENROUTER_API_KEY`, `model` |
| `openai_compatible` | カスタム | 任意OpenAI互換URL（将来エージェント連携用） | `baseUrl`, `apiKey` (任意), `model` |

#### B. TTS (`TTSProvider`)
| ID | 種別 | 接続方式 | 必須設定 |
|---|---|---|---|
| `irodori` | ローカル | OpenAI互換 `/v1/audio/speech` (`Irodori-TTS-Server`) | `baseUrl` (`[http://127.0.0.1:8088/v1](http://127.0.0.1:8088/v1)`), 参照音声パス, `steps`, `speed` |
| `voicevox` | ローカル | VOICEVOX ENGINE (`/audio_query` → `/synthesis`) | `baseUrl` (`[http://127.0.0.1:50021](http://127.0.0.1:50021)`), `speakerId`, `speedScale`, `pitchScale` |
| `gemini_tts` | クラウド | Gemini API TTSエンドポイント | `GEMINI_API_KEY`, `model` (`gemini-3.8-flash-tts` 等), `voiceName`, `styleInstruction` |

#### C. STT (`STTProvider`)
| ID | 種別 | 接続方式 | 備考 |
|---|---|---|---|
| `faster_whisper_local` | ローカル | OpenAI互換 `/v1/audio/transcriptions` | ハイスペックPC向け（CPU実行推奨） |
| `gemini_audio` `[仮決め]` | クラウド | 録音チャンク(WAV/WebM)をGemini APIへ送信 | 低スペックPC向け標準STT |
| `web_speech` | ブラウザ | Web Speech API | 補助オプション（OS/Electron環境依存に注意） |

### 4.3 音声対話UXとハウリング（エコー）対策
* 入力モードは **テキスト入力（常時可）**、**プッシュトゥトーク（キー押下中録音）**、**ハンズフリーVAD待機** の3種をサポートする。
* `[仮決め]` **エコー防止デフォルト:** AI発話再生中はマイク入力を自動ミュートし、スピーカー音声の自己拾いによる無限会話を防ぐ。
* 設定で **「割り込み（Barge-in）を有効化（ヘッドホン推奨）」** をONにした場合のみ、AI発話中でもVAD検知または停止ボタンでLLMストリーム・TTSキュー・音声再生を即時キャンセルして `listening` へ戻る。

### 4.4 アバター動画ステートマシン仕様
* 2つの `<video>` 要素（レイヤーA / レイヤーB）を交互にプリロード＆クロスフェード（既定250ms）し、状態切替時の黒フレーム・ちらつきを防止する。
* **標準ステート（7種）:** `idle`, `listening`, `thinking`, `speaking_neutral`, `speaking_serious`, `speaking_smile`, `explaining`
* `[仮決め]` **最小必須動画とフォールバック:** キャラクターパックに最低 **`idle`** と **`speaking_neutral`** の2本があれば動作可能とする。未登録ステートが指定された場合、発話系は `speaking_neutral`、待機・思考系は `idle` へ自動フォールバックする。
* **アニメ調 (`anime`) / 実写系 (`photorealistic`) 対応:**
  * アニメ調：透過WebM (VP9) を推奨（Pet Mode対応）。
  * 実写系：シームレスループMP4/WebMで稼働。Phase 4オプションとして外部リアルタイムリップシンクAPI（MuseTalk等）のフック設定枠を保持する。
* **キャラクターシート管理:** `front_bust`（正面バストアップ・推奨）、`face_3_4`（顔アップ3/4）、`full_front` / `full_side` / `full_back`（全身3方向）をキャラ設定画面で一覧・管理できる。

---

## 5. データ設計（ディレクトリ・SQLite・JSON）

### 5.1 ローカルデータディレクトリ構造
デフォルト保存先：OSユーザーデータ配下（設定画面から `D:\ai-avatar-data` 等へ変更可）。

```text
<DATA_ROOT>/
├── app-settings.json          # アプリ全体設定（APIキーは含まない）
├── secrets.enc                # Electron safeStorage暗号化済みAPIキー辞書
├── history.sqlite             # 会話履歴・記憶管理用SQLite DB
├── logs/                      # アプリケーションログ
├── knowledge/                 # RAG 登録ドキュメント原本コピー（再インデックス用）
└── characters/
    └── <character_id>/
        ├── profile.json       # キャラクター定義・音声上書き・動画マッピング
        ├── system-prompt.md   # 人格・口調・応答ルール
        ├── sheets/            # front_bust.png, face_3_4.png, full_front.png, full_side.png, full_back.png
        ├── voices/            # reference.wav（Irodori-TTS等用）
        └── motions/           # idle.webm, speaking_neutral.webm 等
```

### 5.2 SQLite スキーマ設計 (`history.sqlite`)
`WAL` モード（`PRAGMA journal_mode = WAL;`）および外部キー制約（`PRAGMA foreign_keys = ON;`）を有効にする。

```sql
-- スキーマバージョン管理
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 会話セッション（スレッド）
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                 -- UUID v4
  character_id TEXT NOT NULL,          -- 対象キャラクターID
  title TEXT NOT NULL,                 -- 先頭発話または自動要約タイトル
  created_at INTEGER NOT NULL,         -- Unix epoch (ms)
  updated_at INTEGER NOT NULL          -- Unix epoch (ms)
);

-- 会話メッセージ履歴
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,                 -- UUID v4
  session_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,               -- タグ除去済みの表示・会話本文
  raw_content TEXT,                    -- タグ付きのLLM生出力（デバッグ・再解析用）
  provider TEXT,                       -- 使用LLMプロバイダー (ollama / gemini / openrouter)
  model TEXT,                          -- 使用モデル名
  metadata_json TEXT,                  -- JSON: { "tags": ["action:thinking", "emotion:serious"], "latencyMs": 1420 }
  created_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

-- [仮決め] 長期記憶サマリー用テーブル（Phase 1で作成のみ行い、自動生成ロジックはPhase 4で実装）
CREATE TABLE IF NOT EXISTS memory_summaries (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL,
  session_id TEXT,
  summary_text TEXT NOT NULL,
  importance INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_session_created
  ON messages(session_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_sessions_character_updated
  ON sessions(character_id, updated_at DESC);

-- 過去会話のキーワード検索用 FTS5 仮想テーブル
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  content,
  content='messages',
  content_rowid='rowid',
  tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(rowid, content) VALUES ('delete', old.rowid, old.content);
END;
```

### 5.3 設定JSONスキーマ要点
* **`app-settings.json`:** `schemaVersion`, `activeProfilePreset`, `activeCharacterId`, `dataRootPath`, `window`（モード・最前面・字幕設定）, `llm`（選択プロバイダー・フォールバック設定・各プロバイダーパラメータ）, `tts`（選択プロバイダー・句読点分割正規表現・各プロバイダーパラメータ）, `stt`（選択プロバイダー・VAD・自動ミュート/Barge-in設定）, `avatar`（クロスフェード時間・実写リップシンク設定）を保持する。
* **`profile.json`:** `id`, `name`, `style` (`"anime" | "photorealistic"`), `promptFile`, `sheets`, `voiceOverride` (`irodori` / `voicevox` / `gemini_tts` それぞれのキャラ固有設定), `motions` (`defaultState`, `fallbackSpeakingState`, `states`, `tagMapping`) を保持する。

---

## 6. 異常系・エラーハンドリング要件

1. **ローカルサーバー未起動・接続拒否（`ECONNREFUSED`）**
   * アプリをクラッシュさせず、画面上部トーストに「Ollama（またはTTSサーバー）に接続できません」と具体的なURL付きで通知する。
   * 設定で `fallbackToCloudOnError: true` かつクラウドAPIキー登録済みの場合は、通知のうえ自動的にクラウドプロバイダーへフォールバックして対話を継続する。
2. **タイムアウトと中断**
   * LLM初回トークン待機（既定30秒）・TTS生成待機（既定15秒）を超過した場合、リクエストを `AbortController` で中断し、アバターを `idle` へ戻して再試行ボタンを表示する。
3. **破損・欠損アセット耐性**
   * 動画ファイルが見つからない・デコード失敗した場合は、フォールバック動画 → `front_bust.png` 静止画表示の順に安全降格し、対話機能を止めない。
4. **LLMタグ逸脱耐性**
   * LLMが不正なタグ名や閉じ括弧抜けを出力してもパーサーが無限待機しないよう、タグ最大長（例：64文字）を超えた場合は通常テキストとして処理する。

---

## 7. 非機能要件

* **体感応答レイテンシ:** 発話終了検知（またはテキスト送信）から最初の音声再生開始まで **1.5〜2.5秒以内** を目標とする（ローカル環境・クラウド環境共通）。
* **低スペックPC互換性:** クラウドモード選択時、RAM 8GB・独立GPUなしのWindows/MacノートPCでCPU使用率過多や動画カクつきなく動作すること。
* **日本語文字コード・パス対応:** Windowsのマルチバイト文字を含むユーザーフォルダ配下でもSQLiteおよび動画配信が正常動作すること。

---

## 8. 推奨リポジトリ構成

```text
ai-avatar-studio/
├── REQUIREMENTS.md
├── package.json
├── electron-builder.yml
├── electron/
│   ├── main.ts                # ウィンドウ管理・Pet Mode・ショートカット・プロトコル登録
│   ├── preload.ts             # 型安全IPCブリッジ (window.desktopAPI)
│   ├── db/
│   │   ├── sqlite.ts          # better-sqlite3初期化・マイグレーション
│   │   └── repository.ts      # sessions / messages / search CRUD
│   ├── security/
│   │   └── secrets.ts         # safeStorage 読み書き
│   ├── services/
│   │   ├── settings.ts        # app-settings.json & キャラクターパック管理
│   │   ├── llm/               # interface.ts, ollama.ts, gemini.ts, openrouter.ts
│   │   ├── tts/               # interface.ts, irodori.ts, voicevox.ts, gemini-tts.ts
│   │   └── stt/               # interface.ts, faster-whisper.ts, gemini-audio.ts
│   └── ipc/                   # 機能別IPCハンドラ登録
├── src/                       # Next.js (App Router)
│   ├── app/
│   │   ├── page.tsx           # メイン対話画面（通常 / Pet Mode切替）
│   │   ├── settings/page.tsx  # 設定画面
│   │   └── characters/page.tsx# キャラクター管理画面
│   ├── components/
│   │   ├── AvatarPlayer.tsx   # デュアルバッファ動画ステートマシン
│   │   ├── ChatPane.tsx       # チャット履歴・入力・音声ボタン
│   │   └── SubtitleBar.tsx    # 字幕・吹き出し表示
│   ├── lib/
│   │   ├── streamParser.ts    # [action:][emotion:] タグ分離＆句読点分割
│   │   ├── audioQueue.ts      # Web Audio API ギャップレス再生キュー
│   │   └── vad.ts             # Silero VAD ラッパー
│   └── store/                 # Zustand ストア
└── shared/
    └── types.ts               # Main / Renderer 共通TypeScript型定義
```

---

## 9. 開発フェーズ分割と受け入れ基準（Antigravity進行表）

### Phase 1: 骨格構築・SQLite履歴・テキスト対話＋動画ステートマシン
* **実装範囲:** Electron + Next.js起動、IPC基盤、`safeStorage`、`history.sqlite`（テーブル作成＋CRUD）、`app-settings.json`、サンプルキャラ読込、Ollama / Gemini APIのテキストストリーミング、タグ分離パーサー、`AvatarPlayer`（デュアルバッファ動画切替）。
* **受け入れ基準:**
  * テキスト入力でLLM応答がストリーミング表示され、タグに応じて動画がちらつきなく切り替わる。
  * アプリを再起動してもSQLiteから会話セッションと履歴が復元される。
  * 設定画面でOllamaとGemini APIを切り替えて両方応答する（APIキーは暗号化保存）。

### Phase 2: マルチTTS・句読点ストリーミング・プロバイダー完備
* **実装範囲:** 句読点分割キュー、`audioQueue.ts`、TTSアダプター3種（Irodori-TTS-Server / VOICEVOX / Gemini TTS）、OpenRouterアダプター、設定プリセット一括切替、接続テストボタン、エラー時フォールバック。
* **受け入れ基準:**
  * 設定画面の切替だけで3種のTTSすべてから音声が出力される。
  * LLMの全文生成を待たず、最初の1文が完成した直後に発話と動画切替が開始される。
  * ローカルサーバー停止時にクラッシュせずエラー表示またはクラウドフォールバックが動作する。

### Phase 3: 音声入力（VAD/STT）・Pet Mode・キャラクター管理画面
* **実装範囲:** Silero VAD、プッシュトゥトーク／ハンズフリー切替、発話中自動ミュート＆Barge-in設定、STTアダプター（Faster-Whisper / Gemini Audio / Web Speech）、デスクトップ常駐モード（透過・クリック透過・グローバルショートカット）、キャラクター管理画面（作成・編集・インポート・検索）。
* **受け入れ基準:**
  * マイクで話しかけてハンズフリー対話でき、スピーカー環境でも自己音声を拾ってループしない。
  * `Ctrl+Shift+H` / `Cmd+Shift+H` でPet Modeの表示切替とドラッグ移動ができる。
  * 別キャラクターパック（アニメ調・実写系）をGUIから追加し、プロンプト・声・動画が切り替わる。

### Phase 4: クロスプラットフォーム配布パッケージ＆拡張機能
* **実装範囲:** `electron-builder` によるMac (`.dmg`) / Win (`.exe`) ビルド検証（`better-sqlite3` ネイティブモジュール再ビルド含む）、SQLite長期記憶の自動要約＆プロンプト注入、任意オプションとして外部リアルタイムリップシンクAPI（MuseTalk等）連携。
* **受け入れ基準:**
  * WindowsおよびMac実機でインストーラーから単体起動し、クラウドモードが低スペックPCでも安定動作する。

### Phase 5 (v0.2.0): ハイブリッド RAG（ローカル／クラウド両対応ドキュメント参照）
* **実装範囲:**
  * **対応形式**: PDF（`unpdf` によるページ単位抽出・スキャン PDF 警告）、Markdown（見出し階層パンくず分割）、テキスト（UTF-8 / Shift_JIS 自動判別・行番号分割）。
  * **SQLite スキーマ（Schema v2）**: `rag_documents`、`rag_chunks`（`Float32Array` BLOB ベクトル保存・追加ネイティブ依存なし）、`rag_chunks_fts`（FTS5 `trigram` トークナイザによる日本語部分一致索引）。原本は `<DATA_ROOT>/knowledge/` に保持し、会話履歴全削除（`clearAllHistory`）でも共通／キャラ専用ナレッジを保護。
  * **Embedding プロバイダー抽象化**: `ollama`（完全ローカル `/api/embed`・旧版 `/api/embeddings` フォールバック）、`gemini`（クラウド `:batchEmbedContents`）、`openai_compatible`（`/embeddings`）、`keyword_only`（Embedding 不要モード）。設定プリセットと連動し、任意でローカル失敗時のクラウドフォールバックに対応。
  * **ハイブリッド検索 & 回答制御**: コサイン類似度＋FTS5 `trigram`/日本語短語スコアの RRF 統合、小規模資料（既定 4,000 文字以下）の自動全文参照モード、3 段階スコープ（`global` / `character` / `session`）、社内規則・法令向け「厳格モード」。
  * **出典表示 & TTS 分離**: LLM 出力の `[ref:N]` タグを `StreamTagParser` で TTS 入力・表示本文から自動除去し、`messages.metadata_json.citations` に保存。チャット欄に展開可能な参照元バッジを表示し、Markdown / HTML 履歴エクスポートへも反映。
  * **UI**: ナレッジ資料管理ドロワー（`KnowledgeDrawer.tsx`）、設定画面 RAG パネル（`RagSettingsPanel.tsx`・接続テスト・一括再インデックス）。
* **受け入れ基準:**
  * PDF / `.md` / `.txt` を取り込み、ローカル完結（Ollama / キーワード）とクラウド（Gemini Embedding）の両方で検索・出典付き回答が動作する。
  * `[ref:N]` が音声読み上げへ混入せず、チャット欄で出典抜粋を確認できる。

---

## 10. Antigravity バイブコーディング用ガードレール

1. **フェーズ厳守:** ユーザーから明示的な指示がない限り、次フェーズの機能を先回りして実装しない。
2. **型の一元管理:** IPCペイロード、設定JSON、キャラクタープロファイルの型はすべて `shared/types.ts` に定義し、`any` の使用を避ける。
3. **モックデータ放置の禁止:** サンプルキャラクター1体分のダミー設定・プレースホルダー動画生成スクリプトは用意してよいが、本番ロジックにハードコードされたモック応答を残さない。
4. **ネイティブ依存の注意:** `better-sqlite3` はElectronのNode ABIに合わせて `electron-rebuild`（または `@electron/rebuild`）の設定を `package.json` のスクリプトに必ず組み込むこと。
5. **単体テスト対象:** `streamParser.ts`（タグ分離・句読点分割・壊れたタグ耐性）と `repository.ts`（SQLite CRUD・FTS5検索）は、Phase 1完了時に自動テストが通る状態にすること。