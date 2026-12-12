import {
  emptyFrame,
  validFrame,
  type Frame,
  type HubState,
} from "../../shared/types.js";
export class TennisHub {
  state: HubState | null = null;
  frame = emptyFrame("LIVE");
  online = false;
  receivedAt = -Infinity;
  onFrame: (f: Frame) => void = () => {};
  onChange: () => void = () => {};
  private ws: WebSocket | null = null;
  private closed = false;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private pending = new Map<
    string,
    {
      resolve: (s: any) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  constructor() {
    this.connect();
  }
  private connect() {
    const ws = new WebSocket(`ws://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.online = true;
      this.onChange();
    };
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(e.data);
        if (m.type === "state") {
          this.state = m.state;
          this.onChange();
        } else if (m.type === "frame" && validFrame(m.frame)) {
          this.frame = m.frame;
          this.receivedAt = performance.now();
          this.onFrame(m.frame);
        } else if (m.type === "result") {
          const p = this.pending.get(m.id);
          if (p) {
            clearTimeout(p.timer);
            this.pending.delete(m.id);
            m.ok ? p.resolve(m.result) : p.reject(new Error(m.error));
          }
        }
      } catch {}
    };
    ws.onclose = () => {
      this.online = false;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error("Hubとの接続が切れました"));
      }
      this.pending.clear();
      this.onChange();
      if (!this.closed) this.retry = setTimeout(() => this.connect(), 1500);
    };
  }
  command(action: string, args: Record<string, unknown> = {}): Promise<any> {
    return new Promise((resolve, reject) => {
      if (this.ws?.readyState !== WebSocket.OPEN) {
        reject(new Error("Hub未接続です"));
        return;
      }
      const id = crypto.randomUUID(),
        timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error("操作がタイムアウトしました"));
        }, 20000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, action, args }));
    });
  }
  close() {
    this.closed = true;
    clearTimeout(this.retry);
    this.ws?.close();
  }
}
