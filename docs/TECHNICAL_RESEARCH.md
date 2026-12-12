# 技術調査・選定（2026-12-05）

## 環境と方針
E:\codex\Wii は空。既存Balanceコード、AGENTS.md、.NET SDKなし。Node 24.21.0、Python 3.15.2あり。
**採用：Node.js / TypeScript + node-hid（native HIDAPI）、ws、React、Vite、Three.js。** 当初Pythonも検討したが、現環境でのネイティブ配布と型共有を優先しTypeScriptへ統一。ブラウザはローカルHubに接続し、WebHID/WebBluetoothを前提にしない。初回依存導入・ビルド後はネット不要。専用GPU不要、3Dは簡易形状のみ。

## 接続と通信
- Wii RemoteはBluetooth Classic HID。WindowsにHIDとして認識されたNintendo VID 057e / PID 0306,0330を列挙・選択してopenする。OSのペアリングは利用者が実施する。Hubの「機器検索」はペアリング済みHID検出であり未ペアリングBluetooth inquiryではない。PIN回避を全機種で保証できず、Windows 11対応は実機検証待ち。
- ボタン・加速度・Basic IR 10 bytes・拡張6 bytesの併用は入力レポート0x37。IRの座標範囲はX 0–1023、Y 0–767、最大4点。IR有効かつ0点は正常な未検出であり受信失敗と区別する。
- 外付けMotionPlusはA600FA識別、A600F0=55初期化、A600FE=04で有効化しA400FA識別を再確認。拡張接続変更後にレポートモードを再設定する。ACKとメモリ応答をタイムアウト付きで待機する。
- MotionPlusの14bit値とslowフラグを復号。v0.1のdeg/sは約13.768 counts/(deg/s)、fast倍率2000/440という公称近似。工場ジャイロ校正ブロック/温度補正は未適用。静止バイアスを別途補正するが絶対精度の保証にはならない。
- 通常Remote+外付けを優先。Remote Plusは内蔵拡張と-TRの出力方式の差があり、HID書き込みが失敗した場合はエラーを示す。DolphinのBluetooth passthroughとは異なる方式で互換性は引き継がない。
- ヌンチャクは6byteのスティック・加速度・active-low C/Z。MotionPlusの05パススルーではデータが交互になりbit配置も変わる。v0.1は04モードのみ。型の拡張点を用意し実機処理は延期。
- Boardは4荷重値と機器固有の0/17/34kg校正が必要。別adapterとして追加する。既存Balanceコードは未提供なので互換性を推測していない。
- サンプリング周波数は保証せず受信時刻で実測。ホスト受信時刻であってセンサー内部時計ではない。IR・拡張の併用、無線帯域、接続品質を実機で評価する必要あり。

## 候補評価・ライセンス
|候補|確認内容と判断|
|---|---|
|node-hid|3系にasync API、Windows対応。manifestはMIT OR X11、同梱LICENSE-bsd.txtはBSD形式（原文保持）。採用。HIDAPI内包、Bluetoothペアリング機能は持たない。|
|HIDAPI|Windows hid.dllバックエンド、USB/Bluetooth HID。BSD/GPLv3/originalから選択可能。配布には同梱ライセンス保存。|
|WiimoteLib|公開repoはMIT、README v1.7、4 commits表示。古い.NET系。現行Win11/MotionPlusの保守を保証できず不採用。旧配布物とライセンスを混同しない。|
|WiiYourself!|公式最終更新2010-03-31、1.15。MotionPlus/Board対応を掲示。BSD-ishと表現されるため採用時は配布License原文の精査が必要。今回は非同梱。|
|Dolphin|現在公開されているWindows接続ソースを技術参考にする。GPL系プロジェクトの実装コードはコピーせず、ライブラリとして組み込まない。|
|ws / React / Three.js / Vite / TypeScript|MIT。ローカル配信、表示、ビルド用。確定版と依存ライセンスはpackage-lock.jsonとTHIRD_PARTY_NOTICES.md。|

## 一次資料
実装に必要なレポート仕様はコミュニティの実機解析資料（Nintendo公式仕様ではない）。参照できなかった本文については検索取得の該当節で照合。機種別検証を代替しない。
- [WiiBrew Wiimote](https://wiibrew.org/wiki/Wiimote)：HID、0x37、加速度校正、IR初期化
- [WiiBrew MotionPlus](https://wiibrew.org/wiki/Wii_MotionPlus)：初期化、14bit、slow/fast、パススルー
- [WiiBrew Nunchuck](https://wiibrew.org/wiki/Wiimote/Extension_Controllers/Nunchuck)
- [node-hid公式](https://github.com/node-hid/node-hid)：devicesAsync / HIDAsync.open / write / data
- [HIDAPI公式](https://github.com/libusb/hidapi)
- [WiimoteLib公式](https://github.com/BrianPeek/WiimoteLib)
- [WiiYourself!公式](https://wiiyourself.gl.tter.org/)
- [Dolphin接続ガイド](https://dolphin-emu.org/docs/guides/configuring-controllers/)
- [Dolphin Windows接続実装](https://github.com/dolphin-emu/dolphin/blob/master/Source/Core/Core/HW/WiimoteReal/IOWin.cpp)

## 障壁と検証境界
Windows標準HIDでペアリング済みデバイスを利用する経路を実装する。未ペアリング機器の自動探索・PIN生成・サービス有効化は未実装。実機の有無は確認できていない。接続・単位・軸方向・連続取得は一律IMPLEMENTED_UNVERIFIEDとして試験手順を提供する。実機失敗からSIMULATIONへの自動切替は禁止。

### 実機試験後の補足
H01以降で通常RemoteのLIVE受信を確認したが、加速度の妥当性には問題が残る。電源断後の再接続対策として、Hubとは別のWindows Python補助スクリプトによるClassic inquiryと既知1台のHIDサービス有効化を追加。非認証の一時HID接続で復旧を確認し、赤SYNC方式の恒久認証はタイムアウトして未解決。詳細は`docs/validation/RECONNECTION_DIAGNOSTIC.md`。上記「未実装」は初期Hubの機能範囲を述べており、補助処理を検証済みの汎用Bluetooth接続機能とは扱わない。

