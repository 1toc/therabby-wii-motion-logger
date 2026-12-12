# アーキテクチャ

```mermaid
flowchart LR
  W[Wii Remote + MotionPlus] -->|Bluetooth Classic / Windows HID| H[Native node-hid adapter]
  S[明示的 SIMULATION] --> M[Hub / Sensor Manager]
  H --> M
  M --> C[静止校正 / Quaternion推定]
  C --> R[Hub側 CSV + JSON]
  C --> A[localhost WebSocket API]
  A --> U[Motion Logger / React]
  A -.将来.-> F[Motion / Balance / ADL apps]
  P[記録CSV] -->|ローカル読込| U
```

センサー受信時にフレームを検証し、補正・推定・CSV保存・配信を行う。描画は20 Hz、3D描画は最大約30 Hz。記録は描画頻度と独立して全受信サンプルを保存する。低速なWebSocket消費者は1 MiB送信待ちで切断し、Hub記録へ伝播させない。ディスク待ちが8 MiBを超えたら記録をエラー停止し、黙って破棄しない。

Hubの受信周波数窓は約1秒、UI履歴は3000フレーム、IR軌跡は各40点、課題統計はWelford法で定数メモリ。再生は最大200,000行/40 MBに制限。通常運転で全サンプルをメモリに蓄積しない。

API操作は直列化。HIDのメモリ取引はACK/アドレス照合と1.5秒タイムアウト付き。IR初期化失敗時も有効な加速度/ジャイロは継続する。MotionPlus再装着時は切断・再接続を行う。

ファイル：`hub/devices` native通信、`sensors` decoder、`calibration` バイアス、`orientation` 推定、`recording` CSV、`simulation` 模擬、`api` HTTP/WS。`shared/types.ts` が拡張契約。

将来のBoardはDeviceAdapterとdeviceType=balance_board、extension.balanceを具体化する。v0.1は1機器の選択接続。複数機器管理と時刻同期は未実装。フレームにdeviceIdとsequenceを持たせるが、これだけで機器間同期は成立しない。
