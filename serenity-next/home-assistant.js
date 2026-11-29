import { readJson } from './data.js';

const sessionKey = 'serenity-next-ha-login';
const authKey = boatId => `serenity-next-ha-${boatId}`;
const existingAuth = 'mijnserenity-ha-oauth-v733';
const present = state => state && !['unavailable', 'unknown'].includes(state);
const active = state => !['off', 'standby'].includes(state);
const pause = delay => new Promise(resolve => setTimeout(resolve, delay));
const climateModes = ['heat', 'off'];
const mediaPower = 128 | 256;

function originAddress(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Gebruik een beveiligd Home Assistant-adres.');
  return url.origin;
}

export function isHaConfigured(boatId) {
  return Boolean((readJson(localStorage, authKey(boatId)) || readJson(localStorage, existingAuth))?.refreshToken);
}

export function connectHa(boatId, address) {
  const baseUrl = originAddress(address);
  const clientId = location.origin;
  const nonce = crypto.randomUUID();
  sessionStorage.setItem(sessionKey, JSON.stringify({ boatId, baseUrl, nonce, clientId }));
  const redirect = new URL(location.pathname, location.origin);
  redirect.searchParams.set('ha_callback', '1');
  const url = new URL('/auth/authorize', baseUrl);
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirect.href, state: nonce });
  location.assign(url);
}

async function requestToken(baseUrl, fields) {
  const response = await fetch(new URL('/auth/token', baseUrl), {
    method: 'POST', body: new URLSearchParams(fields), cache: 'no-store',
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error('Home Assistant kon de aanmelding niet vernieuwen.');
  const data = await response.json();
  if (!data.access_token) throw new Error('Home Assistant gaf geen toegang.');
  return data;
}

function saveAuth(boatId, auth, tokens) {
  const next = {
    ...auth, accessToken: tokens.access_token, refreshToken: tokens.refresh_token || auth.refreshToken,
    expiresAt: Date.now() + (Number(tokens.expires_in) || 1800) * 1000
  };
  localStorage.setItem(authKey(boatId), JSON.stringify(next));
  return next;
}

export async function completeHaLogin(boatId) {
  const url = new URL(location.href);
  if (!url.searchParams.has('ha_callback')) return;
  const code = url.searchParams.get('code');
  const nonce = url.searchParams.get('state');
  const pending = readJson(sessionStorage, sessionKey);
  sessionStorage.removeItem(sessionKey);
  for (const key of ['ha_callback', 'code', 'state']) url.searchParams.delete(key);
  history.replaceState(null, '', url);
  if (!code || !pending || pending.boatId !== boatId || pending.nonce !== nonce) {
    throw new Error('De Home Assistant-aanmelding kon niet worden gecontroleerd.');
  }
  const tokens = await requestToken(pending.baseUrl, { grant_type: 'authorization_code', code, client_id: pending.clientId });
  saveAuth(boatId, { baseUrl: pending.baseUrl, clientId: pending.clientId }, tokens);
}

async function connection(boatId) {
  const auth = readJson(localStorage, authKey(boatId)) || readJson(localStorage, existingAuth);
  if (!auth?.refreshToken) return null;
  const baseUrl = originAddress(auth.baseUrl);
  if (auth.accessToken && Date.now() + 60000 < auth.expiresAt) return { baseUrl, token: auth.accessToken };
  const tokens = await requestToken(baseUrl, {
    grant_type: 'refresh_token', refresh_token: auth.refreshToken, client_id: auth.clientId || location.origin
  });
  // Keep a reused legacy login in its existing record so both versions see refreshed credentials.
  if (readJson(localStorage, authKey(boatId))) saveAuth(boatId, auth, tokens);
  else localStorage.setItem(existingAuth, JSON.stringify({
    ...auth, accessToken: tokens.access_token, refreshToken: tokens.refresh_token || auth.refreshToken,
    expiresAt: Date.now() + (Number(tokens.expires_in) || 1800) * 1000
  }));
  return { baseUrl, token: tokens.access_token };
}

async function withSocket(boatId, run) {
  const auth = await connection(boatId);
  if (!auth) return null;
  const url = new URL('/api/websocket', auth.baseUrl);
  url.protocol = 'wss:';
  const socket = new WebSocket(url);
  const queue = new Map();
  let seq = 0;
  function disconnect() {
    for (const item of queue.values()) item.reject(new Error('Home Assistant-verbinding verbroken.'));
    queue.clear();
  }
  socket.addEventListener('close', disconnect);
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Home Assistant reageert niet.')), 10000);
    const stop = () => { clearTimeout(timer); reject(new Error('Home Assistant is niet bereikbaar.')); };
    socket.addEventListener('error', stop, { once: true });
    socket.addEventListener('close', stop, { once: true });
    socket.addEventListener('message', event => {
      let response;
      try { response = JSON.parse(event.data); } catch { return; }
      if (response.type === 'auth_required') socket.send(JSON.stringify({ type: 'auth', access_token: auth.token }));
      if (response.type === 'auth_ok') { clearTimeout(timer); resolve(); }
      if (response.type === 'auth_invalid') stop();
      if (response.type === 'result') {
        const item = queue.get(response.id);
        if (!item) return;
        queue.delete(response.id);
        if (response.success) item.resolve(response.result);
        else item.reject(new Error('Home Assistant heeft de opdracht geweigerd.'));
      }
    });
  });
  try {
    await ready;
    return await run(message => new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        queue.delete(id);
        reject(new Error('Home Assistant reageert niet.'));
      }, 10000);
      queue.set(id, {
        resolve: result => { clearTimeout(timer); resolve(result); },
        reject: error => { clearTimeout(timer); reject(error); }
      });
      try { socket.send(JSON.stringify({ ...message, id })); }
      catch { queue.get(id)?.reject(new Error('Home Assistant-verbinding verbroken.')); queue.delete(id); }
    }));
  } finally { socket.close(); }
}

export function readHa(boatId) {
  return withSocket(boatId, command => command({ type: 'get_states' }));
}

function supportsPower(item) {
  const domain = item.entity_id.split('.')[0];
  if (domain === 'climate') return climateModes.every(mode => item.attributes?.hvac_modes?.includes(mode));
  if (domain === 'media_player') return (Number(item.attributes?.supported_features) & mediaPower) === mediaPower;
  return ['light', 'switch', 'remote'].includes(domain);
}

export function deviceStatus(item) {
  if (!present(item?.state)) return { label: 'Offline', on: false, canUse: false };
  const on = active(item.state);
  return { label: on ? 'Aan' : 'Uit', on, canUse: supportsPower(item) };
}

export async function changePower(boatId, id, originalState) {
  const items = await withSocket(boatId, async command => {
    const states = await command({ type: 'get_states' });
    const item = states.find(device => device.entity_id === id);
    if (!item || item.state !== originalState || !deviceStatus(item).canUse) {
      throw new Error('De apparaatstand is gewijzigd of Home Assistant is offline.');
    }
    const domain = id.split('.')[0];
    const turnOn = !active(originalState);
    const climate = domain === 'climate';
    await command({
      type: 'call_service', domain, service: climate ? 'set_hvac_mode' : turnOn ? 'turn_on' : 'turn_off',
      service_data: climate ? { hvac_mode: turnOn ? 'heat' : 'off' } : {},
      target: { entity_id: id }
    });
    for (const delay of [0, 1000, 2300, 3500]) {
      if (delay) await pause(delay);
      const latest = await command({ type: 'get_states' });
      const next = latest.find(device => device.entity_id === id);
      if (present(next?.state) && active(next.state) === turnOn) return latest;
    }
    throw new Error('De opdracht is verzonden. De nieuwe stand is nog niet bevestigd.');
  });
  if (!items) throw new Error('Home Assistant is offline.');
  return items;
}
