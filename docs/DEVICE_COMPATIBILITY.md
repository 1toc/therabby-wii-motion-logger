# 機器互換性

初期実装時は対象HIDが0件で実機未検証だった。続く利用者のH01/H02試験ではNintendo RVL-CNT-01（VID057e/PID0306）へのLIVE接続・連続受信・A/B入力を確認。ただし加速度は6面試験でも異常値のまま応答せず、機種全体を対応検証済みとは扱わない。試験結果は`docs/validation/H01_ANALYSIS.md`と`H02_ANALYSIS.md`。工場校正・軸の物理的妥当性・姿勢精度は未検証/問題調査中。

|機器|実装経路|状況|
|---|---|---|
|通常Wii Remote + 外付けMotionPlus|VID057e/PID0306、A6初期化、0x37|IMPLEMENTED_UNVERIFIED（最優先試験）|
|通常Wii Remote単体|HID、工場加速度校正、IR、ボタン。ジャイロはnull|IMPLEMENTED_UNVERIFIED|
|Wii Remote Plus / -TR|PID0330候補を列挙、共通初期化を試行|IMPLEMENTED_UNVERIFIED。出力方式差により失敗し得る|
|非純正品|対象VID/PIDとして見えるものに限定|未検証、互換性保証なし|
|ヌンチャク|Frame拡張用フィールドのみ|NOT_IMPLEMENTED（センサー取得・校正・パススルー）|
|Balance Board|adapter/typeの拡張点のみ|NOT_IMPLEMENTED。既存Balanceコード未提供|
|複数機器同時利用|deviceIdを含む契約のみ|NOT_IMPLEMENTED（v0.1は1台選択）|

Windowsのペアリング、Bluetoothドライバー、アダプター、型番、ファームウェア、OSビルドを試験記録に残す。DolphinBarおよびBluetooth passthroughは専用対応していない。

H03追記：同じRVL-CNT-01をMotionPlusなしで再接続した記録でも、加速度は向きに反応せず約5.48gの異常が継続。ジャイロの無効化・空欄保存は操作と整合。リモコン単体の加速度も計測用として検証合格にはしていない。`docs/validation/H03_ANALYSIS.md`参照。

H05追記：別のRVL-CNT-01（識別子00191d5a71a5）では、A面上・A面下・IR先端上の各6秒で加速度の重力方向が変化し、合成平均1.006/1.039/1.053gを確認した。この個体・3姿勢の加速度受信に限る動作確認ができた。記録中のMotionPlus未認識から「単体」と推定した以前の記述は、利用者の装着済み申告により撤回。同じ機器へ再接続するとMotionPlusを認識し、ジャイロ198件/2秒の受信を確認した。横方向の姿勢、精密校正、IR光源、ジャイロ・推定姿勢の精度検証は含まないため、表の機種全体の状態は据え置く。元個体の異常と区別し、詳細は`docs/validation/H05_ANALYSIS.md`と`h05-motionplus-reconnect.json`を参照。
