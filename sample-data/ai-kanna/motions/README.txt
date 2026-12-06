# モーション動画フォルダ (motions/)

キャラクターの状態別ループ動画（透過 WebM / MP4）をここに配置し、キャラ管理画面 (`/characters`) から割り当てます。

## 最小必須（2本で動作可能）
- `idle.webm`（待機）
- `speaking_neutral.webm`（発話・通常）

## 任意ステート（追加すると演技が豊かになります）
- `listening.webm`（聞き取り）
- `thinking.webm`（思考中）
- `speaking_serious.webm`（発話・真剣）
- `speaking_smile.webm`（発話・笑顔）
- `explaining.webm`（解説）

※ 動画が未登録の場合でも、`sheets/front_bust.png`（AIカンナの正面バストアップ）へ自動フォールバックして対話できます。
