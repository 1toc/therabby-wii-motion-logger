# 検証証跡

- `H08_ANALYSIS.md` / `h08-analysis.json`：高速/低速の工場校正・指数写像積分を実装したが、実機の高速往復後にYaw約142°が残った。高速時の角度精度は未合格。生パケットと使用校正値を保存。
- `H07_ANALYSIS.md` / `h07-motion-check.json`：MotionPlusがFFデータを返し姿勢が消える問題を調査。自動再初期化・短い欠測のモデル保持を追加。差し直し・LOCK固定後、利用者が軽いひねりでモデル消失なしと確認。記録には姿勢の無効1件をそのまま残す。
- `H01_ANALYSIS.md` / `h01-analysis.json`：実機の静止・A/B入力。通信・ボタンは確認、加速度に異常。
- `H02_ANALYSIS.md` / `h02-analysis.json`：6面の向き確認と取得モード比較。加速度がほぼ固定。
- `H03_ANALYSIS.md` / `h03-analysis.json`：MotionPlusを外した単体取得でも加速度異常が継続。
- `H04_ANALYSIS.md` / `h04-analysis.json`：電池再投入・再接続後も元リモコンの加速度がほぼ固定。
- `H05_ANALYSIS.md` / `h05-analysis.json`：別リモコンで加速度3姿勢を確認。約1gの重力成分が姿勢に応じて変化。CSV/JSONと同時取得の照合結果、終了境界1件の差を記録。記録中はMotionPlus未認識。「単体」という推定は利用者の装着済み申告により撤回。精度検証は未完了。
- `h05-motionplus-reconnect.json`：同じ別リモコンへ再接続するとMotionPlusを認識し、2秒間198件のジャイロを受信。校正・精度は未検証。

- `realtime-soak.json`：600秒のSIMULATION実時間連続記録、メモリ観測、保存結果。ハードウェア検証ではない。
- `release-smoke.json`：配布物をOS一時フォルダーへコピーし、開発用node_modulesから分離して起動・模擬記録した結果。
- 単体・統合テスト：`npm test`（19件、ポート競合時の起動試験を含む）。ブラウザー試験：`npm run test:ui`（1操作シナリオ）。再実行で最新の状態を確認できる。
- `../screenshots`：Playwright/Edgeで保存した画面。すべて模擬データまたはその再生。

テスト用CSVは一時フォルダーへ保存して終了時に清掃する。講演用CSVはsample-dataに別途保持する。元のCSV行を残して再検証したい場合は、実際のアプリから記録しCSV/JSONをセットで保管する。
