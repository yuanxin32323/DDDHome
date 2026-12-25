import WebSocket, { WebSocketServer } from 'ws';

const endpoint = 'ws://supervisor/core/websocket';
const maxQueue = 32 * 1024 * 1024;
const services = {
  light: { turn_on: ['brightness', 'color_temp', 'color_temp_kelvin', 'white', 'effect',
    'hs_color', 'xy_color', 'rgb_color', 'rgbw_color', 'rgbww_color'], turn_off: [] },
  switch: { turn_on: [], turn_off: [] },
  input_boolean: { turn_on: [], turn_off: [] },
  scene: { turn_on: [] },
  script: { turn_on: [] },
  cover: {
    open_cover: ['speed'], close_cover: ['speed'], stop_cover: [], set_cover_position: ['position', 'speed'],
    open_cover_tilt: [], close_cover_tilt: [], stop_cover_tilt: [], set_cover_tilt_position: ['tilt_position'],
  },
  fan: {
    turn_on: ['percentage'], turn_off: [], set_percentage: ['percentage'], oscillate: ['oscillating'],
    set_direction: ['direction'], set_preset_mode: ['preset_mode'],
  },
  climate: {
    turn_on: [], turn_off: [], set_hvac_mode: ['hvac_mode'], set_temperature: ['temperature', 'target_temp_low', 'target_temp_high'],
    set_humidity: ['humidity'], set_fan_mode: ['fan_mode'], set_preset_mode: ['preset_mode'],
    set_swing_mode: ['swing_mode'], set_swing_horizontal_mode: ['swing_horizontal_mode'],
  },
};

const validValue = v => Number.isFinite(v) || typeof v === 'boolean' ||
  (typeof v === 'string' && v.length <= 256) || (Array.isArray(v) && v.length <= 5 && v.every(Number.isFinite));

// Construct a fresh message instead of passing arbitrary requests, targets or
// service_data to Core using the add-on's privileges.
function command(msg) {
  const { id, type, domain, service, service_data: data, target } = msg;
  if (type === 'get_states') return { id, type };
  if (type === 'subscribe_events' && msg.event_type === 'state_changed') return { id, type, event_type: 'state_changed' };
  if (type === 'history/history_during_period') {
    const { entity_ids, start_time, end_time } = msg;
    if (typeof start_time !== 'string' || typeof end_time !== 'string') return null;
    const span = Date.parse(end_time) - Date.parse(start_time);
    if (!Array.isArray(entity_ids) || entity_ids.length !== 1 || typeof entity_ids[0] !== 'string' ||
        !/^sensor\.[a-z0-9_]+$/.test(entity_ids[0]) || !(span > 0 && span <= 26 * 3600000)) return null;
    return { id, type, entity_ids, start_time, end_time, significant_changes_only: false, minimal_response: false, no_attributes: false };
  }
  if (type !== 'call_service' || typeof domain !== 'string' || !Object.hasOwn(services, domain) ||
      typeof service !== 'string' || !Object.hasOwn(services[domain], service)) return null;
  const entity = target?.entity_id;
  if (typeof entity !== 'string' || !entity.startsWith(domain + '.') || !/^[a-z_]+\.[a-z0-9_]+$/.test(entity) ||
      Object.keys(target).length !== 1 || !data || typeof data !== 'object' || Array.isArray(data)) return null;
  const allowed = services[domain][service];
  if (!Object.entries(data).every(([key, value]) => allowed.includes(key) && validValue(value))) return null;
  return { id, type, domain, service, service_data: data, target: { entity_id: entity } };
}

function bridge(client, token, connect) {
  let core, phase = 'challenge', subscribed = false, lastId = 0;
  const timeout = setTimeout(stop, 15000);
  function stop() {
    clearTimeout(timeout);
    if (phase === 'closed') return;
    phase = 'closed';
    core?.terminate();
    if (client.readyState === WebSocket.OPEN) client.close();
  }
  function send(socket, message) {
    if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > maxQueue) return stop();
    socket.send(JSON.stringify(message));
  }
  function denied() {
    send(client, { type: 'auth_invalid' });
    stop();
  }
  client.on('close', stop).on('error', stop);
  if (!token) return denied();
  try { core = connect(endpoint); } catch { return stop(); }
  core.on('close', stop).on('error', stop);
  core.on('message', (data, binary) => {
    if (binary) return stop();
    let msg;
    try { msg = JSON.parse(data); } catch { return stop(); }
    if (phase === 'challenge' && msg?.type === 'auth_required') {
      phase = 'authenticating';
      return send(core, { type: 'auth', access_token: token });
    }
    if (phase === 'authenticating' && msg?.type === 'auth_ok') {
      // Check the Core identity without exposing its profile to the browser.
      // Reserve id 1 for this request; application ids start at 2.
      phase = 'identity';
      return send(core, { id: 1, type: 'auth/current_user' });
    }
    if (phase === 'identity' && msg?.type === 'result' && msg.id === 1 && msg.success && msg.result?.id) {
      clearTimeout(timeout);
      phase = 'ready';
      return send(client, { type: 'auth_ok' });
    }
    if (phase !== 'ready') return denied();
    if (msg?.type !== 'result' && !(msg?.type === 'event' && msg.event?.event_type === 'state_changed')) return stop();
    if (Number.isSafeInteger(msg.id) && msg.id > 1) send(client, { ...msg, id: msg.id - 1 });
  });
  client.on('message', (data, binary) => {
    if (phase !== 'ready' || binary) return stop();
    let msg;
    try { msg = JSON.parse(data); } catch { return stop(); }
    if (!Number.isSafeInteger(msg?.id) || msg.id <= lastId || !Number.isSafeInteger(msg.id + 1)) return stop();
    lastId = msg.id;
    const request = command(msg);
    if (!request || (subscribed && request.type === 'subscribe_events')) {
      return send(client, { type: 'result', id: msg.id, success: false,
        error: { code: 'unauthorized', message: '插件不支持此操作' } });
    }
    if (request.type === 'subscribe_events') subscribed = true;
    send(core, { ...request, id: msg.id + 1 });
  });
}

export function attachHaBridge(server, { authorize, token, connect = url =>
  new WebSocket(url, { handshakeTimeout: 10000, maxPayload: maxQueue, perMessageDeflate: false }) }) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16384, perMessageDeflate: false });
  const upgrade = (req, socket, head) => {
    function reject(code) {
      socket.end('HTTP/1.1 ' + code + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    }
    try { authorize(req); } catch { return reject('403 Forbidden'); }
    if (req.url !== '/api/ha/websocket') return reject('404 Not Found');
    if (sockets.clients.size >= 32) return reject('503 Service Unavailable');
    sockets.handleUpgrade(req, socket, head, client => bridge(client, token, connect));
  };
  server.on('upgrade', upgrade);
  return () => {
    server.off('upgrade', upgrade);
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
  };
}
