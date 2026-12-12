# Therabby Wii Hub & Motion Logger v0.1 — 実装報告

作成日：2026-12-05 / 対象講演：2026-12-16 JOSCR定例会

**実装・模擬検証済みのプロトタイプです。実機検証待ち。VERIFIED_HARDWAREは0件です。**

## 1. 開発概要
空のE:\codex\Wiiから新規構築。Wii周辺機器のセンサーを共通Hubで取得・補正・推定・記録・配信し、最初の利用アプリMotion Loggerで表示する。全17アプリやWiiゲーム機の再現は対象外。

## 2–3. 技術スタックと選定理由
Node.js 24 / TypeScript、native node-hid/HIDAPI、ws、React 19、Vite 7、Three.js。現在のPCに.NET SDKはなく、Node環境が利用可能だった。ネイティブHIDとローカルUIを別レイヤーに分けつつ、型を共有し、配布を単純にするため採用。WebHID/WebBluetoothや外部サービスは使わない。依存導入後はオフライン動作。

詳細：[技術調査](docs/TECHNICAL_RESEARCH.md)、[実装計画](docs/IMPLEMENTATION_PLAN.md)、[設計](docs/ARCHITECTURE.md)。

## 4–7. 機能と実装状況
各区分は根拠のある範囲のみを示す。ネイティブ処理の合成レポート試験は実機検証ではない。

|機能|区分|検証・制限|
|---|---|---|
|Hub起動 / localhost HTTP・WebSocket|VERIFIED_SIMULATION|実プロセス、WS client、Origin拒否、画面間通信|
|機器検索|PARTIAL|ペアリング済みHID列挙のみ。実行結果0件。未ペアリングBluetooth inquiryは未実装|
|実機open / disconnect / reconnect|IMPLEMENTED_UNVERIFIED|native node-hid経路を実装。合成transportで初期化順を検証。実機なし|
|MotionPlus検出・初期化|IMPLEMENTED_UNVERIFIED|A6→A4識別、ACK/タイムアウト。実機照合が必要|
|加速度・角速度・IR・ボタンdecoder|VERIFIED_SIMULATION|合成0x37データでパースと単位・欠損を確認。実機精度を証明しない|
|実機からの同時連続取得|IMPLEMENTED_UNVERIFIED|0x37設定実装。実測Hz・機種差は未確認|
|欠損・切断・stale|VERIFIED_SIMULATION|値をnull/無効へ。UI約600ms/Hub LIVE500ms。自動模擬切替なし|
|静止校正 / 進捗・失敗判定|VERIFIED_SIMULATION|3秒、動き・ばらつき・無効受信の拒否。機器別履歴保存|
|Quaternion / 相対姿勢 / 現在を0°|VERIFIED_SIMULATION|積分、重力補正、正規化、90°回転、無効・長間隔を試験|
|日本語ダッシュボード / 3D / 2グラフ|VERIFIED_SIMULATION|Edge 1280×720で主要パネル、グラフ停止/再開|
|IRTracker / 軌跡 / ボタン|VERIFIED_SIMULATION|再利用コンポーネント。点スロット≠物品ID|
|Hub側CSV / メタデータJSON|VERIFIED_SIMULATION|開始・停止・pause/resume・欠損行・ファイル保存・保存失敗状態|
|Replay / シーク / 速度 / 元source表示|VERIFIED_SIMULATION|模擬CSV読込と画面再現。不正CSVを拒否|
|静止・回旋・IR動作テスト|VERIFIED_SIMULATION|画面受信頻度の統計。身体機能評価ではない|
|Motion Target Preview|PARTIAL|校正済みIR/gyroの継続有効性とカメラ領域・推定角度を使う条件付き試作。実機の安定取得は未検証|
|10分実時間の模擬連続記録|VERIFIED_SIMULATION|600.003秒、56,589行、保存エラーなし。ハードウェア試験ではない|
|実機10分連続取得 / 精度検証|NOT_IMPLEMENTED|手順書のみ。実施していない|
|ヌンチャク実取得 / Board / 複数機器同期|NOT_IMPLEMENTED|型/adapter拡張点のみ。既存Balanceコード未提供|
|自動Bluetoothペアリング / -TR専用出力経路|NOT_IMPLEMENTED|Windows標準HIDで公開される機器が前提|
|工場ジャイロ校正 / 温度補正 / IR姿勢補正 / 6DoF|NOT_IMPLEMENTED|公称角速度換算、静止バイアス、重力補正のみ|
|Windows x64配布フォルダー|PARTIAL|ビルド済み画面・Hub・native依存を同梱。Node.js 24 x64は別途必要|

実機で確認した機能：**なし**。Windows HID列挙で対象機器は検出されなかった。ユーザーの機器型番やドライバーを推測していない。

## 8. ライブラリとライセンス
確定バージョンはpackage-lock.json、[第三者通知](THIRD_PARTY_NOTICES.md)、licenses/参照。本体MIT。React/Three/ws等はMIT。node-hidはmanifest表示と同梱BSD形式ライセンスを区別し、原文を保持。HIDAPIはBSD形式の選択肢を保持。Dolphin等の実装コードの転載なし。Node実行環境は配布に含めない。

## 9. 自動テスト
- `npm run build`：TypeScript検査・本番ビルド成功。
- `npm test`：19件成功、失敗0。センサーパース、スキーマ、軸/単位、Quaternion、校正、欠損、CSV、保存失敗、合成HID初期化、WS通信、モード、記録、切断/再接続、不正入力、Origin、統計、起動ポート競合時の自動再試行とリソース解放を検証。
- `npm run test:ui`：Edge上の操作試験1件成功。初回注意、明示的Simulation、校正、記録pause/resume、ダウンロード、テスト課題、無効化/切断/復帰、再生/シーク/速度、1280×720と390×844。関連するpage/console errorなし。外部HTTP要求なし。
- 加速60,000フレーム：全60,000行保存、履歴窓上限確認。10分相当のサンプル量であり実時間10分試験ではない。起動処理修正後の通常テスト実行でヒープ増分最大約51MiB（GCのタイミングで変動）。
- 実時間10分試験は専用スクリプト `npm run test:soak`。生の結果は `docs/validation/realtime-soak.json` に保存する。最初の試行はUIテストの出力清掃と保存先が衝突してメタデータ保存で失敗。保存先を分離し、保存失敗を状態エラーにする処理を追加して再検証した。
- 分離後の実時間試験は成功：600.003秒 / 56,589行 / 約94.31Hz。10秒ごとの観測でheap約8.78–24.89MiB、RSS約68.81–102.58MiB。GCによる変動を含み、あらゆる環境・長時間でのメモリ上限を保証する結果ではない。
- npm依存監査：既知の脆弱性0件（実施時点）。
- 配布フォルダーをOS一時フォルダーへコピーし、開発用node_modulesから分離した状態で起動・HIDライブラリ読込・WS通信・模擬CSV/JSON保存を確認した。結果はdocs/validation/release-smoke.json。Node.js 24 x64は別途必要。

Browser pluginがこのセッションにないため、スキルの規定に沿ってPlaywrightとインストール済みEdgeを使用。実機試験は未実施。

## 10–12. 技術的問題・測定精度・臨床注意
1. 実機が未確認。通常Remote+外付けMotionPlusを最優先で[実機手順](docs/HARDWARE_TEST_GUIDE.md)に従って試す。
2. Win11ペアリング/PIN、Bluetooth環境、-TR・非純正機種によるHID出力差を保証できない。
3. ジャイロは公称係数・初期中心値の近似。fast/slow、工場値、温度、軸の符号は照合が必要。
4. 姿勢は推定でYawドリフトあり。関節角度、実空間3D位置、移動距離、直接の身体機能評価値ではない。
5. 本番JSは約730kB（gzip約203kB）。初回読込時の負荷がある。専用GPUは不要だが最低環境の実機性能測定は未実施。
6. APIはloopbackのみで外部Originを拒否。OS内の他プロセスへの認証分離はない。ファイル保管とバックアップは利用者が管理する。
7. 異常終了/電源断に対するCSV/JSONの原子的整合性は未保証。

初回画面とREADMEに研究・技術検証用途を表示。安全性・再現性・妥当性の検証なしに臨床効果を主張しない。ストラップ、落下・衝突防止、疲労/体調悪化時の中止、患者情報を使わない運用を説明している。[安全と限界](docs/SAFETY_AND_LIMITATIONS.md)。

## 13–14. 起動・実機接続
現在のワークスペース：`scripts/start.cmd`または`npm start`。既定http://127.0.0.1:8765、使用中なら8766〜8785の空きポートへ自動変更してURLを表示する。

配布：releases/のフォルダーを展開し、Node.js24 x64があるPCでSTART.cmd。npm installは不要。

実機：Windowsでペアリング→LIVE→機器検索→対象選択→接続。各センサーを個別に確認→静止校正→基準姿勢設定→記録。詳細は[操作ガイド](docs/USER_GUIDE.md)と実機試験表。

## 15. スクリーンショット
すべて**SIMULATION（模擬データ）**またはそのREPLAY。実機データの証跡ではない。

![ダッシュボード / SIMULATION](docs/screenshots/dashboard-simulation.png)
![校正 / SIMULATION](docs/screenshots/calibration-simulation.png)
![動作確認課題 / SIMULATION](docs/screenshots/tests-simulation.png)
![記録再生 / 元SIMULATION](docs/screenshots/replay-simulation.png)

デザイン生成資料：docs/design/dashboard-concept.png。内蔵Image Genを使用し、プロンプト要点はダークネイビー・シアン/ティール・日本語・16:9・計器パネル・常時SIMULATION表示。実際の画面はHTML/CSS/Canvas/Threeで実装。

## 16. Phase 2推奨
1. H01–H18の機種別実機検証、治具による符号・スケール・誤差・再現性・遅延試験。
2. MotionPlus工場校正/温度/fast-slow、-TR出力方式、ホットプラグ再初期化を実機証跡に基づき改善。
3. 既存Balanceコードの提供後、荷重校正・CoP定義・時刻を照合して別adapterで統合。
4. 複数機器管理とタイムスタンプ同期、記録の耐障害性、設定プロファイル、ランタイム込み配布を検討。
5. 実測の安定取得を確認してからMotion Target/Tool/ADLへ展開し、臨床評価は独立した安全・妥当性検証として進める。
