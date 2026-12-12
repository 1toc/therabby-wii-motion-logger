# H04準備中の再接続調査

電池の抜き差し後にリモコンを検出できないとの報告。利用者は赤SYNC後に約20秒LEDが点滅することを確認した。

## 観測
- Nintendo HID列挙は0件、Hubは未接続。
- WindowsのBluetooth APIで無線アダプター情報の取得に成功。これだけで無線送受信の正常性を保証しない。
- cached device情報に、過去H01–H03と同じRVL-CNT-01がconnected=false、remembered=true、authenticated=falseで残っていた。
- 別のRVL-WBC-01はBalance Boardの名前。H01–H03の対象アドレスとは異なる。WindowsのWBC表示だけでH01–H03がBoardのデータだったとは判断しない。

## 実施した復旧処理
BluetoothGetDeviceInfoで、名前がNintendo RVL-CNT-01、過去の試験と同じアドレス、未接続、未認証、記憶済みであることを再確認してから、BluetoothRemoveDeviceを対象1台に限定して実行した。戻り値0（成功）、再照会でremembered=falseを確認。

これは対象機器の古い認証・サービスキャッシュを解除する操作。古い登録が検索を妨げていた可能性を切り分けるためであり、それが原因だったことや再ペアリング成功はまだ確認していない。次は追加画面を開き直し、利用者の物理ボタン操作で検索・登録を試す。

参照：[BluetoothRemoveDevice](https://learn.microsoft.com/en-us/windows/win32/api/bluetoothapis/nf-bluetoothapis-bluetoothremovedevice)、[BLUETOOTH_DEVICE_INFO](https://learn.microsoft.com/en-us/windows/win32/api/bluetoothapis/ns-bluetoothapis-bluetooth_device_info_struct)。

## 古い登録解除後の利用者確認
追加画面を開き直してもRVL-CNT-01は表示されなかった。登録解除だけでは解消していない。

Windows追加画面とは独立したread-only診断 `scripts/bluetooth-diagnostic.py` を追加。cached device列挙と新規Classic inquiryを区別し、機器ごとのlastSeen更新も記録する。過去のキャッシュが列挙されただけで「現在検出できた」とは扱わない。認証、サービス有効化、登録削除、無線on/off、HIDへの書込は行わない。

- `python scripts/bluetooth-diagnostic.py`：キャッシュと無線アダプター状態のみ。API取得成功、connectable=true、キャッシュには別アドレスのRVL-WBC-01のみを確認。
- `python scripts/bluetooth-diagnostic.py --inquiry`：約10秒の直接検索。
- `scripts/bluetooth-diagnostic.cmd`：利用者がSYNCを押してEnterを押すタイミングで直接検索する。結果は`bluetooth-inquiry-latest.json`。

再登録の問題と、H01–H03で確認した加速度の異常は、別々の問題として扱う。再接続しても自動的に測定妥当性を合格にしない。

## 直接検索と再接続の結果
利用者が赤SYNCを押したタイミングで直接inquiryを実行し、H01–H03と同じアドレスの機器を新規検出。初回は名前が空欄で、その後のキャッシュ照会ではNintendo RVL-CNT-01となった。証跡：`bluetooth-inquiry-20261205-detected.json`。

同一機器・通常Remoteの名前を確認するガード付き補助スクリプト`pair-known-wiimote.py`を作成。標準Win32 APIとWiiBrewの公開プロトコルから実装し、第三者実装コードはコピーしていない。赤SYNC方式の認証要求はWin32 258（timeout）で失敗し、認証成功とは扱わない（`bluetooth-pair-sync-timeout.json`）。

続いて利用者が1＋2を押し、通常RVL-CNT-01に限定した非認証HID接続を試行。BluetoothEnumerateInstalledServicesは「既に有効なサービス」の列挙で、空リストはHID非対応を意味しない。最初の補助スクリプトのチェックをこの仕様に合わせて修正し、標準HIDサービスのみを有効化。BluetoothSetServiceStateは0（成功）、connected=true / remembered=true / authenticated=falseを確認。恒久ペアリングではない。

Node HID列挙でも同じserialのRVL-CNT-01が出現。記録停止・LIVEを確認してHubへ接続し、2秒間に191フレーム、約96.6Hz、stale=false、LIVE受信を確認。ジャイロ無効はMotionPlusを外した状態と整合。加速度は依然としてX≈1.97g、Z≈−5.16gで、測定妥当性の問題は未解決。`reconnection-live-check.json`参照。計測セッションの記録開始は行っていない。

## 今後の同じ機器の一時再接続
`scripts/reconnect-known-wiimote.cmd`を実行すると、対象確認後、1＋2を押してEnterを押すタイミングで同じ接続処理を実行する。Pythonが必要。対象はH01–H03と同じ1台に限定し、Boardや別アドレスは変更しない。その後、Motion Loggerで機器検索→接続。

この補助処理はHubの機器検索UIにはまだ統合していない。電源断後の自動再接続と恒久認証は未解決。再接続の都度、実際のLIVE受信を確認する。
