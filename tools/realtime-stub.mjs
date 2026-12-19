/* realtime-js 空桩：本站只用到 Auth / Postgrest / Storage，没有订阅频道。
   用桩替换 @supabase/realtime-js（连带 phoenix WebSocket 客户端），
   把 vendor 包体积压下来；桩方法全部 no-op，保证 createClient 不报错。 */

function channelStub() {
  const ch = {
    subscribe: function () { return ch; },
    on: function () { return ch; },
    off: function () { return ch; },
    join: function () { return ch; },
    unsubscribe: function () { return ch; }
  };
  return ch;
}

export class RealtimeClient {
  constructor() {}
  channel() { return channelStub(); }
  setAuth() { return this; }
  connect() { return this; }
  disconnect() { return this; }
  removeChannel() { return this; }
  getChannels() { return []; }
}

export default { RealtimeClient };
