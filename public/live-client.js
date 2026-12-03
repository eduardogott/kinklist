// Browser side of a live session: one WebSocket to /api/live/connect that
// reconnects on its own until the session ends. See src/live.js for the
// messages.

// Close codes from src/live.js after which reconnecting makes no sense.
const FINAL_CLOSE = new Set([4000, 4001, 4004, 4009]);
const RETRY_DELAYS = [1000, 2000, 5000, 10000];
const PING_EVERY = 25_000;
const PROGRESS_DELAY = 400;

export class LiveClient {
  // handlers: { state(msg), results(msg), error(code), ended(), status("connecting" | "open" | "retrying" | "closed") }
  constructor(code, token, handlers) {
    this.code = code;
    this.token = token;
    this.handlers = handlers;
    this.ws = null;
    this.attempt = 0;
    this.stopped = false;
    this.lastProgress = null;
    this.progressTimer = null;
    this.pingTimer = null;
    this.retryTimer = null;
    this.onVisible = () => {
      if (document.visibilityState === "visible" && !this.ws && !this.stopped) this.open();
    };
    document.addEventListener("visibilitychange", this.onVisible);
    this.open();
  }

  get connected() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  open() {
    clearTimeout(this.retryTimer);
    if (this.stopped) return;
    this.handlers.status(this.attempt === 0 ? "connecting" : "retrying");
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const params = new URLSearchParams({ code: this.code, token: this.token });
    const ws = new WebSocket(`${scheme}://${location.host}/api/live/connect?${params}`);
    this.ws = ws;

    ws.addEventListener("open", () => {
      this.attempt = 0;
      this.handlers.status("open");
      if (this.lastProgress) this.send({ type: "progress", ...this.lastProgress });
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.connected && ws.send("ping"), PING_EVERY);
    });

    ws.addEventListener("message", (event) => {
      if (event.data === "pong") return;
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.type === "state") this.handlers.state(msg);
      else if (msg.type === "results") this.handlers.results(msg);
      else if (msg.type === "error") this.handlers.error(msg.error);
      else if (msg.type === "ended") this.handlers.ended();
    });

    ws.addEventListener("close", (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      clearInterval(this.pingTimer);
      if (this.stopped) return;
      if (FINAL_CLOSE.has(event.code)) {
        this.stop();
        this.handlers.status("closed");
        return;
      }
      this.handlers.status("retrying");
      // Hidden tabs reconnect when they become visible again.
      if (document.visibilityState === "hidden") return;
      const delay = RETRY_DELAYS[Math.min(this.attempt++, RETRY_DELAYS.length - 1)];
      this.retryTimer = setTimeout(() => this.open(), delay);
    });
  }

  // Returns false if the message couldn't be sent right now.
  send(message) {
    if (!this.connected) return false;
    this.ws.send(JSON.stringify(message));
    return true;
  }

  // Debounced: only the latest numbers are sent, and again after a reconnect.
  progress(answered, total) {
    this.lastProgress = { answered, total };
    clearTimeout(this.progressTimer);
    this.progressTimer = setTimeout(() => this.send({ type: "progress", answered, total }), PROGRESS_DELAY);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.progressTimer);
    clearInterval(this.pingTimer);
    document.removeEventListener("visibilitychange", this.onVisible);
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000, "bye");
  }
}
