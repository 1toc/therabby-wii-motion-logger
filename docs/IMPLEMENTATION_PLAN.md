# 実装計画
1. Phase 0：既存資産・環境確認、一次資料調査、HIDAPI/native Nodeの選定。
2. Phase 1A：共有フレーム型、HID decoder/device adapter、明示的Simulation、状態・stale処理、localhost WebSocket。
3. Phase 1B：日本語計測画面、3D、2グラフ、再利用IRコンポーネント、ボタンと品質表示。
4. Phase 1C：静止校正、相対姿勢、Hub側CSV/JSON、CSV再生、静止/回旋/IRテスト、自動検証。
5. Phase 1D：サンプル・起動スクリプト、講演用スクリーンショット、操作・実機試験手順、実装状況報告。

画面：docs/design/dashboard-concept.png。背景#0b1422、面#111e2e、罫線#26364a、主色#42dbbc。日本語system font、数値monospace。薄い区切りによる計器パネル、モード常時表示、上段36:64、下段IR/ボタン。1280×720で主要操作、狭い幅は縦配置。追加状態は同じ色・余白・ボタンで実装。画像生成はデザイン資料のみ、計測画面はすべてコードで構成する。
