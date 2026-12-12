# プロジェクト概要

Therabby Wii Rehabilitation ProjectのPhase 1。家庭用ゲーム機を再現せず、Wii機器のセンサー技術を継続的なアプリ開発の基盤にする。

今回の成果物はWii HubとMotion Loggerのみ。Motion/Balance/ADLの全17アプリは実装しない。Motion TargetはMotion Logger内の最小プレビューであり本格ゲームではない。

2026-12-16 JOSCR定例会「Wiiは、まだリハビリに使えるのか？」向けに、明示的SIMULATIONによるオフラインデモ・記録・再生・説明画面を用意する。実機での発表には事前の互換性・精度・10分以上の取得試験が必要。

機器を扱うadapter、配信するFrame、表示コンポーネントを分離した。Balanceの既存コードは確認できていないため、互換性を推測していない。後続統合時は元コードの型・単位・タイムスタンプを照合する。
