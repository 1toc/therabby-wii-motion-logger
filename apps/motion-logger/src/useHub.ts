import { useCallback, useEffect, useRef, useState } from "react";
import {
  emptyFrame,
  invalidateFrame,
  validFrame,
  type Frame,
  type HubState,
} from "../../../shared/types.js";
export function useHub() {
  const [state, setState] = useState<HubState | null>(null),
    [frame, setFrame] = useState(emptyFrame("LIVE")),
    [online, setOnline] = useState(false),
    [error, setError] = useState("");
  const socket = useRef<WebSocket | null>(null),
    latest = useRef(frame),
    history = useRef<Frame[]>([]),
    pending = useRef(
      new Map<
        string,
        {
          resolve: (v: any) => void;
          reject: (e: Error) => void;
          timer: ReturnType<typeof setTimeout>;
        }
      >(),
    );
  const external = useRef(false),
    lastReceived = useRef(0);
  const frameListeners = useRef(new Set<(frame: Frame) => void>());
  const subscribeFrames = useCallback((listener: (frame: Frame) => void) => {
    frameListeners.current.add(listener);
    return () => { frameListeners.current.delete(listener); };
  }, []);
  const push = useCallback((f: Frame) => {
    latest.current = f;
    for (const listener of frameListeners.current) listener(f);
    history.current.push(f);
    if (history.current.length > 3000)
      history.current.splice(0, history.current.length - 3000);
  }, []);
  useEffect(() => {
    let closed = false,
      retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      const ws = new WebSocket(`ws://${location.host}/ws`);
      socket.current = ws;
      ws.onopen = () => {
        setOnline(true);
        setError("");
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === "frame") {
            if (!validFrame(msg.frame)) {
              setError("不正なセンサーデータを拒否しました");
              return;
            }
            lastReceived.current = performance.now();
            if (!external.current) push(msg.frame);
          } else if (msg.type === "state") setState(msg.state);
          else if (msg.type === "result") {
            const p = pending.current.get(msg.id);
            if (p) {
              clearTimeout(p.timer);
              pending.current.delete(msg.id);
              if (msg.ok) p.resolve(msg.result);
              else p.reject(new Error(msg.error));
            }
          }
        } catch {
          setError("不正なメッセージを拒否しました");
        }
      };
      ws.onclose = () => {
        setOnline(false);
        if (!external.current)
          push(invalidateFrame(latest.current, "Hubとの通信切断"));
        for (const p of pending.current.values()) {
          clearTimeout(p.timer);
          p.reject(new Error("Hubとの通信切断"));
        }
        pending.current.clear();
        if (!closed) retry = setTimeout(connect, 1500);
      };
      ws.onerror = () => setError("Hubに接続できません");
    };
    connect();
    const ticker = setInterval(() => {
      if (
        !external.current &&
        latest.current.connection.connected &&
        !latest.current.quality.stale &&
        performance.now() - lastReceived.current > 600
      )
        push(invalidateFrame(latest.current, "データ受信が停止しました"));
      setFrame(latest.current);
    }, 50);
    return () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(ticker);
      socket.current?.close();
    };
  }, [push]);
  const command = useCallback(
    (action: string, args: Record<string, unknown> = {}) =>
      new Promise<any>((resolve, reject) => {
        if (socket.current?.readyState !== WebSocket.OPEN) {
          reject(new Error("Hub未接続"));
          return;
        }
        const id = crypto.randomUUID(),
          timer = setTimeout(() => {
            pending.current.delete(id);
            reject(new Error("操作がタイムアウトしました"));
          }, 20000);
        pending.current.set(id, { resolve, reject, timer });
        socket.current.send(JSON.stringify({ id, action, args }));
      }),
    [],
  );
  return {
    state,
    frame,
    online,
    error,
    setError,
    command,
    history,
    push,
    external,
    latest,
    subscribeFrames,
  };
}
