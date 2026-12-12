import { useCallback, useEffect, useRef, useState } from 'react';
import type { Frame } from '../../../shared/types.js';

type Props = {
  frame: Frame;
  online: boolean;
  subscribeFrames: (listener: (frame: Frame) => void) => () => void;
  command: (action: string, args?: Record<string, unknown>) => Promise<unknown>;
  onCancel: () => void;
  onComplete: () => void;
};

export function FrontAlignment(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const callbacks = useRef(props); callbacks.current = props;
  const target = useRef({ deviceId: props.frame.deviceId, source: props.frame.dataSource });
  const sample = useRef({ frame: props.frame, received: -Infinity });
  const inFlight = useRef(false), released = useRef(false), readyRef = useRef(false);
  const [ready, setReady] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState('');
  const updateReady = useCallback((value: boolean) => {
    if (readyRef.current !== value) { readyRef.current = value; setReady(value); }
  }, []);
  const eligible = useCallback((f: Frame) => callbacks.current.online &&
    f.deviceId === target.current.deviceId && f.dataSource === target.current.source &&
    f.dataSource !== 'REPLAY' && f.connection.connected && !f.quality.stale &&
    (f.dataSource !== 'LIVE' || f.quality.calibrationStatus === 'success') &&
    f.orientation.valid && !!f.orientation.quaternion, []);
  const confirm = useCallback(async (trigger: 'wii_a' | 'screen_button') => {
    if (inFlight.current) return;
    if (!eligible(sample.current.frame) || performance.now() - sample.current.received > 500) {
      updateReady(false); setError(sample.current.frame.dataSource === 'LIVE' && sample.current.frame.quality.calibrationStatus !== 'success'
        ? '先に机上で静止校正を完了してください。' : '有効な姿勢データの受信を待ってください。'); return;
    }
    inFlight.current = true; setPending(true); setError('');
    try {
      await callbacks.current.command('zero');
      await callbacks.current.command('marker', { text: `front_alignment_manual_${trigger}` });
      callbacks.current.onComplete();
    } catch (e) {
      setError(String(e)); inFlight.current = false; released.current = false; setPending(false);
    }
  }, [eligible, updateReady]);
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  useEffect(() => {
    // Listen to receive-rate frames so even a short A press between UI renders
    // is observed. Require an A release after opening or after a data gap.
    const unsubscribe = props.subscribeFrames(f => {
      sample.current = { frame: f, received: performance.now() };
      const good = eligible(f); updateReady(good);
      if (!good || !f.buttons.valid) { released.current = false; return; }
      if (!f.buttons.values.A) released.current = true;
      else if (released.current && f.dataSource === 'LIVE') {
        released.current = false; void confirm('wii_a');
      }
    });
    const timer = setInterval(() => {
      if (!eligible(sample.current.frame) || performance.now() - sample.current.received > 500) {
        released.current = false; updateReady(false);
      }
    }, 100);
    return () => { unsubscribe(); clearInterval(timer); };
  }, [props.subscribeFrames, eligible, updateReady, confirm]);
  return (
    <dialog ref={dialog} className="front-alignment-dialog" aria-labelledby="front-alignment-title"
      onCancel={event => { event.preventDefault(); if (!inFlight.current) callbacks.current.onCancel(); }}>
      <button className="front-alignment-close" disabled={pending} onClick={() => props.onCancel()}>キャンセル</button>
      <header className="front-alignment-heading">
        <span className="label">手動で基準を設定</span>
        <h2 id="front-alignment-title">正面を合わせる</h2>
        <p>リモコンの先端を、中央の目印に向けてください。</p>
      </header>
      <div className="front-alignment-target" role="img" aria-label="正面の目印">
        <span className="front-alignment-dot" />
      </div>
      <div className="front-alignment-controls">
        <p>{target.current.source === 'LIVE' ? '向けたら、WiiリモコンのAボタンを押してください。' : '向きを決めたら、下のボタンを押してください。'}</p>
        <p className="muted">画面のボタンでも確定できます。</p>
        <button className="primary front-alignment-confirm" disabled={!ready || !props.online || pending}
          onClick={() => void confirm('screen_button')}>{pending ? '設定しています…' : 'ここを正面に設定'}</button>
        <p className={error ? 'error-text' : 'front-alignment-status'} role="status">
          {error || (pending ? 'リモコンの向きを保ってください。' : ready ? '姿勢データを受信中' :
            props.frame.dataSource === 'LIVE' && props.frame.quality.calibrationStatus !== 'success'
              ? '校正が必要です。閉じてから「◎ 校正」を行ってください。' : '姿勢データの受信を待っています…')}
        </p>
      </div>
      <p className="front-alignment-note">現在の姿勢を0°の基準にします。自動追跡ではないため、ずれたら合わせ直してください。</p>
    </dialog>
  );
}
