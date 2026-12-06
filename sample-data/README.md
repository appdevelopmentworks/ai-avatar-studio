# sample-data — サンプルキャラクターパック配置フォルダ

このフォルダには、AI Avatar Studio ですぐに使えるサンプルキャラクターパック（女性 **AIカンナ** ／ 男性 **AIヤマト**）を格納しています。

## 構成 (`sample-data/ai-kanna/`・`sample-data/ai-yamato/`)
- `profile.json`: キャラクター定義・シート画像・モーション動画マッピング
- `system-prompt.md`: 人格・口調・応答ルール
- `sheets/`: キャラクターシート画像5種（I2V動画制作の基準画像・静止画フォールバック用）
  - `front_bust.png`（正面バストアップ・推奨）
  - `face_3_4.png`（顔アップ 3/4）
  - `full_front.png`（全身・正面）
  - `full_side.png`（全身・側面）
  - `full_back.png`（全身・背面）
- `voices/`: 参照音声（`.wav` / `.m4a` 等）の配置場所
- `motions/`: ステート別ループ動画（`.webm` / `.mp4`）の配置場所

## 使い方
1. アプリ上部の **「キャラ管理」**（`/characters`）を開きます。
2. 左下の権利確認チェックを入れ、**「フォルダ読込」** から `sample-data/ai-kanna` を選択するとそのままインポートできます。
3. お手元の参照音声や生成したモーション動画を各スロットへ追加してカスタマイズしてください。
