// These are the complete examples shown to the candidate, not hidden answers.
// Bind to the reviewed input so a later catalogue edit cannot inherit an unrelated example.
export const repairExamples: Readonly<Record<string,{previous:string; contract:string; code:string}>> = {
  'PR-ELITE-004': {
    previous:'c27f40fbb6f3dec7',
    contract:'按每次 emit 开始时的监听器快照同步通知。允许前面的监听器再次 emit 同一事件，每次 once 注册的回调最多执行一次。',
    code:`class EventEmitter {
  constructor() {
    this.listeners = new Map();
  }

  on(event, fn) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(fn);
    return this;
  }

  once(event, fn) {
    let fired = false;
    const wrapper = (...args) => {
      if (fired) return;
      fired = true;
      this.off(event, wrapper);
      fn(...args);
    };
    return this.on(event, wrapper);
  }

  off(event, fn) {
    const set = this.listeners.get(event);
    if (set) {
      set.delete(fn);
      if (set.size === 0) this.listeners.delete(event);
    }
    return this;
  }

  emit(event, ...args) {
    const set = this.listeners.get(event);
    if (set) {
      for (const fn of [...set]) {
        fn(...args);
      }
    }
    return this;
  }

  listenerCount(event) {
    return this.listeners.get(event)?.size ?? 0;
  }
}`,
  },
  'PR-ELITE-005': {
    previous:'b126a0b333ba8fc1',
    contract:'同一主题按发布顺序同步广播。处理期间可再次发布，当前消息通知完所有订阅者后再处理下一条。每条消息向各订阅者各投递一次。没有订阅者时丢弃，不要求持久化。',
    code:`class MessageQueue {
  constructor() {
    this.delivering = new Set();
    this.queues = new Map(); // topic -> message[]
    this.consumers = new Map(); // topic -> consumer[]
  }

  publish(topic, message) {
    if (!this.queues.has(topic)) this.queues.set(topic, []);
    this.queues.get(topic).push({ id: Date.now() + Math.random(), payload: message, timestamp: Date.now() });
    this._deliver(topic);
  }

  subscribe(topic, handler) {
    if (!this.consumers.has(topic)) this.consumers.set(topic, []);
    this.consumers.get(topic).push(handler);
  }

  _deliver(topic) {
    if (this.delivering.has(topic)) return;
    this.delivering.add(topic);
    const messages = this.queues.get(topic);
    try {
      for (const msg of messages) {
        const handlers = [...(this.consumers.get(topic) ?? [])];
        for (const handler of handlers) {
          try {
            handler(msg.payload);
          } catch (err) {
            console.error("Consumer error:", err);
          }
        }
      }
    } finally {
      this.queues.set(topic, []);
      this.delivering.delete(topic);
    }
  }

  getQueueLength(topic) {
    return this.queues.get(topic)?.length ?? 0;
  }
}`,
  },
  'PR-ELITE-010': {
    previous:'134e367c6fecf6d2',
    contract:'使用单线程同步连接池，size 为非负整数，限制空闲连接数。允许嵌套借用。借用方可在作用域内关闭连接，归还时不得缓存已关闭的连接。离开作用域后不再使用该连接。',
    code:`from contextlib import contextmanager

class Connection:
    def __init__(self, uri):
        self.uri = uri
        self._connected = False

    def connect(self):
        self._connected = True

    def close(self):
        self._connected = False

    def execute(self, query):
        if not self._connected:
            raise RuntimeError("Not connected")
        return f"Result of: {query}"

class ConnectionPool:
    def __init__(self, uri, size=5):
        self.uri = uri
        self.size = size
        self._pool = []

    @contextmanager
    def get_connection(self):
        if self._pool:
            conn = self._pool.pop()
        else:
            conn = Connection(self.uri)
            conn.connect()
        try:
            yield conn
        finally:
            if conn._connected and len(self._pool) < self.size:
                self._pool.append(conn)
            else:
                conn.close()

# Usage
pool = ConnectionPool("postgresql://localhost/db")
with pool.get_connection() as conn:
    result = conn.execute("SELECT 1")
    print(result)`,
  },
};
