import { project } from './project.js';

const tokenKeys = ['ms7148_vrm_token', 'ms7148VrmToken', 'mijnserenity_vrm_token', 'vrm_api_token'];
const scopedToken = boatId => 'serenity-next-vrm-' + boatId;

export function readJson(storage, key) {
  try { return JSON.parse(storage.getItem(key) || 'null'); } catch { return null; }
}

export function getVrmToken(boatId) {
  const keys = [scopedToken(boatId), ...tokenKeys];
  for (const key of keys) {
    const value = localStorage.getItem(key)?.trim().replace(/^Token\s+/i, '');
    if (value) return value;
  }
  return readJson(localStorage, 'mijnserenity-ruuvi-climate-v7102')?.vrmToken || '';
}

export function saveVrmToken(boatId, value) {
  const token = value.trim().replace(/^Token\s+/i, '');
  if (token) localStorage.setItem(scopedToken(boatId), token);
  else localStorage.removeItem(scopedToken(boatId));
}

export function createCloud() {
  return globalThis.supabase?.createClient(project.url, project.key);
}

export async function getBoat(client, user) {
  const approval = await client.from('account_access').select('status').eq('user_id', user.id).maybeSingle();
  if (approval.error) throw approval.error;
  if (approval.data?.status !== 'approved') throw new Error('Dit account heeft nog geen toegang tot MijnSerenity.');
  const membership = await client.from('boat_members').select('boats(id,name)').eq('user_id', user.id).limit(1);
  if (membership.error) throw membership.error;
  const boat = membership.data?.[0]?.boats;
  if (!boat?.id) throw new Error('Er is geen boot gekoppeld aan dit account.');
  return boat;
}

export async function readTechnical(client, boatId) {
  const { data, error } = await client.from('technical_state').select('data').eq('boat_id', boatId).maybeSingle();
  if (error) throw error;
  return data?.data || {};
}

export async function readVictron(client, boatId) {
  const token = getVrmToken(boatId);
  if (!token) return null;
  const { data, error } = await client.functions.invoke('victron-energy-live', {
    body: { boatId }, headers: { 'x-vrm-token': token }
  });
  if (error || !data?.success) throw new Error('Victron VRM is niet bereikbaar.');
  return data;
}
