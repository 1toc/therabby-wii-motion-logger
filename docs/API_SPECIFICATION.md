# Local Data API v0.1

デフォルト `127.0.0.1:8765` のみlisten。通常起動で使用中なら8766〜8785の空きポートへ自動変更し、実際のURLを表示する。`THERABBY_PORT`を指定した場合は固定。APIクライアントは表示されたポートを使う。HTTP HostとWebSocket Originを同一localhostに制限。ブラウザ以外のローカルクライアントはOriginなしを許容する。外部へのデータ送信処理はない。ローカルユーザー間の権限分離・認証は実装していない。

## WebSocket `/ws`
接続時にstateと最新frame、その後受信単位にframe、250ms毎にstate。

```json
{"type":"frame","frame":{"schemaVersion":"0.1","dataSource":"LIVE"}}
```

上記は包絡のみの説明。完全な型は `shared/types.ts`、構造の要約は `shared/schemas/frame.schema.json`。frameの最上位timestampはepoch ms、sequenceはHub内で増加。各sensorのvalid=false時に値を使用しない。quality.staleまたはconnection.connected=falseでも入力を停止する。

```javascript
const socket = new WebSocket('ws://127.0.0.1:8765/ws');
socket.onmessage = event => {
  const message = JSON.parse(event.data);
  if (message.type !== 'frame') return;
  const f = message.frame;
  if (!f.connection.connected || f.quality.stale || !f.gyroscope.valid) return;
  console.log(f.deviceId, f.timestamp, f.gyroscope);
};
```

## 操作

```json
{"id":"request-1","action":"mode","args":{"mode":"SIMULATION"}}
```

応答：`{type:"result", id, ok:true, result:...}` または `ok:false,error`。不正形式は拒否。16KiB超・20操作/秒超は接続制限。HID操作を含め全クライアントの操作は直列化する。

|action|args|意味|
|---|---|---|
|discover|なし|ペアリング済みNintendo HID列挙|
|mode|mode:LIVE/SIMULATION/REPLAY|切断して変更。記録中は拒否|
|connect|path:検索結果のpath（省略時先頭）|LIVE機器または明示的Simulationに接続|
|disconnect|なし|切断し無効フレームを保存・配信|
|scenario|scenario:still/tilt/rotation/acceleration/infrared/buttons/disconnect/invalid|Simulationのみ|
|calibrate / zero|なし|静止バイアス校正 / 姿勢基準設定|
|record.start|note,conditions|CSV/JSON保存開始|
|record.pause / record.resume / record.stop|なし|一時停止・再開・終了|
|marker|text|記録行とJSONイベントへマーカー追加|

stateはモード、接続、機器、エラー、記録状態、校正進捗を含む。LIVE失敗はSIMULATIONへの切替を伴わない。REPLAY処理はUI内で実行し、Hubへ疑似センサーとして戻さない。

LIVEのHIDエラーまたは4秒以上の無受信では、既に選択済みの機器ID・vendorId・productIdが一致するHIDへ最大4回再接続する。試行前の待機は500/1500/3000/5000ms。HIDを開いた後、2秒以内に新しい有効な加速度が戻った場合だけ復旧イベントを出す。手動のconnect/disconnect/mode、Hub終了は自動処理を取り消し、旧セッションの遅延した応答を破棄する。再接続で記録IDやソースを変更せず、校正はリセットする。`state.error` に進捗・失敗を示し、元の記録へ `live_hid_error:<reason>`、`live_reconnect_attempt:<n>`、`live_reconnected`、`live_reconnect_failed:<reason>` のマーカーを残す。クライアントは無効／staleデータで操作を進めず、有効データの復帰後もゲームの再開操作を待つ。

正面合わせ画面は既存のzeroとmarkerを順に使う。記録中のmarker.textはfront_alignment_manual_wii_aまたはfront_alignment_manual_screen_button。zeroの姿勢基準変更後、markerは直近フレームを注記行として複製するため、センサーの連番を検査する際はその行を別に扱う。Aボタンの確定判定は設定画面の表示中だけ行い、通常のA入力ではzeroを送らない。

## ミニゲームの記録拡張

`scenario`は`lateral_tilt`（ゲーム用の加速度X/Zの左右傾斜）も受け付ける。既存の`tilt`は従来の加速度Y/Zシナリオを維持する。

`marker`と`record.stop`には任意の`sessionId`を指定できる。現在の記録IDと一致しない場合は拒否する。`record.stop`は任意の`gameResult`を受け付け、`tilt-target` v1の集計形式と元ソース・セッションIDを検証し、条件JSONへ保存する。詳細は`shared/tilt-game.ts`の`gameSummary`と[ゲームの記録仕様](TILT_GAME.md)を参照。ゲーム結果はクライアント側の判定で、元センサー値は変更しない。

難易度は`gameResult.settings`に含め、`record.start.conditions`にJSONで保存した開始時設定との一致を検査する。感度は10/15/20、幅はwide/standard/narrow、目標回数は5/10。固定パラメーターや目標配列の改変、途中の設定変更、目標回数と整合しない完了結果は拒否する。新しいキーのない旧v1設定は20°・標準幅・5回として扱う。

## ボール迷路の追加操作

`simulation.tilt`は`{x:number,y:number}`を受け付け、各軸-20〜20度の模擬傾斜を`maze_control`シナリオで生成する。SIMULATION接続中だけ利用でき、LIVE/REPLAYでは拒否する。X正は右縁下げ、Y正は先端下げ。ゲーム画面Y軸は反転して表示する。

`record.stop.gameResult.game`は`ball-maze`も受け付ける。開始条件JSONと設定・中立値を照合し、時間・接触回数・終了位置・完了理由を保存する。ゲーム軌跡はWebSocketの16KiB制限を超えないよう送らず、画面側で別CSV/JSONとして書き出す。[迷路の記録仕様](MAZE_GAME.md)を参照。

## 水平キープの記録

`record.stop.gameResult.game`は`balance-holes`も受け付ける。難易度はeasy/normal/hard。`activeMs`、`keptMs`、`bestMs`、`falls`を保存し、開始・終了設定と中立値の一致、10秒未満や穴の中での完了結果を検証する。旧迷路の記録はそのまま維持する。[記録仕様](BALANCE_GAME.md)を参照。

## テニスの追加操作

`simulation.swing` は引数なし。SIMULATION接続中だけ利用でき、450ms未満の連打を拒否する。`tennis_swing` シナリオで約160msの加速度パルスを生成し、元CSVへ記録する。LIVE/REPLAYでは使用できない。

`record.stop.gameResult.game` は `swing-tennis` v1 を受け付ける。開始時条件と難易度・固定値を照合し、ソース、セッションID、時間、得点、スイング数、打ち返し数、最長ラリー、終了理由を検証して保存する。個別スイング配列は送らず、画面側から結果CSVに書き出す。クライアント集計として `clientReported: true` を残す。[詳細](TENNIS.md)。

## HTTP

- `GET /tennis/report/`：配球記録の図入りシート。`?session=<UUID>`で指定。
- `GET /api/tennis/sessions`：保存済み配球記録の一覧（新しい順、最大200件）。
- `GET /recordings/<UUID>-tennis.json`：配球と回答・画面位置の保存データ。

`tennis.trial`は`{sessionId,observation}`を受け付ける。空間課題を有効にした記録の所有ID・データソース・配球シード・固定条件・球番号・センサー連番を検査し、1球ずつ保存する。同じ球の再送は同一内容だけ許可する。最大500球、1球40画面サンプル。`record.stop.gameResult.observationTrialCount`と保存件数の一致を確認する。定義は`shared/tennis-spatial.ts`、運用は[配球記録仕様](TENNIS_ASSESSMENT.md)。
- `GET /tennis/`（`/tennis`も可）：専用テニス画面。同じHubのWebSocketを利用。
- `GET /api/state`：状態JSON。
- `GET /recordings/<UUID>.csv` / `.json`：記録ファイルの保存。記録完了後の取得を推奨。
- `GET /`：ビルド済みMotion Logger。外部CDN不要。

## CSV / メタデータ
必須列に加えてbuttons_valid、各sensor timestamp、Quaternion、stale、sample_rate_hzを保存する。無効値は空欄。IRは検出スロットの番号で格納する。elapsed_msは記録開始からの実時間で、一時停止期間も経過に含む。保存時のUTC時刻と再生時刻は改変しない。REPLAY画面は元のdata_sourceをrecordedSourceに保持する。

メモ・計測条件はJSONへ保存する。ソフトウェア/スキーマ版、データソース、機器、校正、停止/再開/切断イベントを含む。CSVの危険な文字列先頭はスプレッドシート式として実行されないよう引用符を付加する。CSVとJSONはセットで保管する。

## 姿勢の座標と3D表示

Frame/CSVの加速度・角速度・姿勢Quaternionはセンサーの右手座標を使う。Aボタン面を上にしてIR先端を前へ向けると、+Xは左、+Yはストラップ側、+Zはボタン面の外向き。PitchはX、RollはY、YawはZまわり。Quaternionはセンサー本体から基準世界への回転で、姿勢リセット後は設定した参照姿勢からの相対回転になる。

3Dモデルは+Xが右、+YがIR先端、+Zがボタン面なので、そのままセンサーQuaternionを適用しない。表示だけ基底をZ軸180°で変換し、`(w,x,y,z)`を`(w,-x,-y,z)`に写す。これにより基準姿勢とYawを保ったまま、ひねり・上げ下げが物理モデルと一致する。角度の数値欄はセンサー座標のまま。既存CSVやAPIの値を反転・書換えしない。

重力方向との対応を自動試験し、Edgeで模擬姿勢の表示を確認した。実機ジャイロの符号・バイアス・精度の検証はそれらとは区別する。
