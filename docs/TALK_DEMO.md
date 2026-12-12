# 講演向けの説明素材

## 既存技術を現代の開発へつなぐ
Wii Remoteはボタンだけでなく加速度、IRカメラ、拡張ジャイロを持つ。ゲーム専用入力を、型付きの有効性・時刻付きデータへ変換し、共通Hubから複数アプリへ渡すことが今回の中心。

WindowsのネイティブHID通信がセンサー取得を担当。ブラウザーは直接機器へ接続せず、localhostのWebSocketからデータを受ける。Hubに校正・姿勢推定・記録を集約し、描画/課題作成と分離した。今後はMotion Paint、Target、道具操作、Balance等へ別の画面を作って拡張できる。

**測定された加速度・公称換算の角速度・推定姿勢は異なるもの。推定姿勢は関節角度ではない。** 模擬デモはUIと基盤の検証でありハードウェア連携・臨床有効性の証明ではない。

## 掲載用素材
- `screenshots/dashboard-simulation.png`：3D姿勢、加速度/角速度、IR、入力と品質。
- `screenshots/calibration-simulation.png`：校正の結果。
- `screenshots/tests-simulation.png`：回旋/IR課題と条件付きTarget試作。
- `screenshots/replay-simulation.png`：CSV再生とメタデータ。
- `ARCHITECTURE.md`：Hubのシステム構成図。
- `../sample-data/simulation-demo.csv` + `.json`：架空の出力例。

いずれもSIMULATION。スクリーンショットの元データ表示を維持して掲載する。
