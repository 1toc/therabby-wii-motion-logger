# H08 高速動作後のYawずれ：実機未合格

利用者は速く動かした後、実物を画面正面へ戻してもモデルがずれると申告。画面ではPitch約1.8°、Roll約−1.3°、Yaw約73.8°だった。対象は00191d5a71a5と同じ外付けMotionPlus。センサーバー・別のMotionPlusは手元にないと確認した。

実装上の改善として、MotionPlusの工場校正32バイトを接続・再初期化時に読み、CRC32を検証して各軸のfast/slowゼロ点・符号付きスケールを使うようにした。未取得・破損時は警告を出して従来の公称換算へ戻る。使用方法と工場データはCSVと同名のJSONにsensorDecoding/finalSensorDecodingとして残す。変換方法や工場ブロックが変わると既存の静止バイアスを破棄して再校正する。

姿勢の積分は、角速度一定区間のQuaternion指数写像へ変更。従来の一次Euler積分にある、高角速度・長い受信間隔での回転不足を避ける。800ms静止判定で姿勢積分を保留する機能は維持するが、静止を検出しただけでYawを0へ戻す処理は行わない。

全38件の自動試験が成功。CRCの破損拒否、各軸で異なるfast/slowの切り替え、900deg/s・100ms間隔の積分、異なる受信間隔での高速往復を含む。これらは計算・形式の検証であり、実機の角度精度を保証しない。

利用者が画面正面へ向けて机上静止と申告した後、修正版へ再接続し静止校正・姿勢基準を設定。F5更新後に先端を左右へ素早く動かし、同じ正面へ戻す手順で記録した。原本はrecordings/c1500530-e169-46cc-afb0-090d22030444.csvと同名JSON。生の0x37パケットはh08-native-data.json、戻した後の5秒はh08-return-to-front.json。

結果：戻した後のYaw平均は約142.47°、Pitch約−4.17°、Roll約−1.18°。今回のYaw精度試験は不合格。工場校正と指数写像の反映だけでは解消していない。基準方向は利用者の申告で、外部治具による測角ではないが、この大きなずれを計測合格とはしない。

記録10,745件で加速度・ジャイロ・姿勢は全件有効、非stale・LIVE・connectedを維持。最大ホスト受信間隔80ms。ネイティブの7,739パケットでYaw軸263件が高速モード、Yawの高速/低速切り替え70回。今回の残留誤差を欠測だけでは説明できない。使用した工場ブロックはh06-motionplus-factory.jsonと一致しCRCも有効。高速側のモード間オフセットや多軸の対応などが追加調査候補で、原因は断定しない。重力微分と軸の符号の探索的照合（h08-axis-consistency.json）は動的な並進加速度にも影響されるため、その順位だけで符号反転は採用しない。

センサーバー等の外部方向基準がない6軸推定では、静止重力から画面正面の絶対Yawを判断できない。運用上、既知の正面へ向けて「姿勢リセット」で相対基準を設定できるが、それは誤差の原因修正や精度検証の代わりではない。欠測・高速モード・センサー固有の残留誤差で失った方位を、静止したという理由だけで正しい向きに戻してはならない。

再集計はnpx tsx scripts/analyze-h08.ts。元の記録・静止校正・姿勢基準は解析時に書き換えない。

仕様の確認先：

- [WiiBrew MotionPlusの工場校正とデータ形式](https://www.wiibrew.org/wiki/Wii_MotionPlus)
- [Dolphinの工場ブロックからの角速度換算](https://github.com/dolphin-emu/dolphin/blob/master/Source/Core/Core/HW/WiimoteEmu/MotionPlus.cpp)
- [Dolphinの加速度・ジャイロ・IRによる姿勢補正](https://github.com/dolphin-emu/dolphin/blob/master/Source/Core/InputCommon/ControllerInterface/Wiimote/WiimoteController.cpp)

公開実装は方式の確認に参照し、実装コードは取り込んでいない。
