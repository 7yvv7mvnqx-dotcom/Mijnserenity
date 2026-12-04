import { createCloud, getBoat, readTechnical, readVictron, getVrmToken, saveVrmToken, readJson } from './data.js';
import { changePower, completeHaLogin, connectHa, deviceStatus, isHaConfigured, readHa } from './home-assistant.js';
import { ageLabel, batteries, controls, example, old, quantity, tanks, victronReadings } from './measurements.js?v=victron-2';
import { createVictronView } from './victron-live.js?v=victron-2';

const $ = id => document.getElementById(id);
const client = createCloud();
const victronView = createVictronView(() => void refresh());
let boat = null;
let demo = false;
let refreshing = false;
let activeCommand = '';
let settingsMessage = '';
let refreshIssues = [];
let lastRefresh = 0;
let victronState = 'idle';
let data = emptyData();

function emptyData() {
  return { technical: {}, victron: null, entities: new Map(), heater: 'climate.nordkapp_heater' };
}

function notice(message = '') {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}

function showBoard(visible) {
  $('menu-button').hidden = !visible;
  $('access').hidden = visible;
  $('connections-button').hidden = demo;
  $('legacy-pages').hidden = demo;
  $('sign-out').textContent = demo ? 'Demo afsluiten' : 'Uitloggen';
  render();
}

function openVictron() {
  return !$('access').hidden ? false : location.hash === '#victron';
}

function renderVictron() {
  const readings = victronReadings(data);
  victronView.update(readings.groups, { demo, refreshing, offline: victronState === 'offline' });
  const state = demo ? 'Voorbeeldgegevens'
    : refreshing ? 'Victron-gegevens ophalen…'
    : victronState === 'offline' ? 'Victron offline'
    : victronState === 'missing' ? 'Nog geen VRM-token op dit toestel'
    : victronState === 'online' ? 'Victron VRM' : '';
  const shore = readings.shore;
  const connection = shore && (demo || (victronState === 'online' && !old(shore.reading)))
    ? 'Walstroom ' + (shore.connected ? 'aangesloten' : 'losgekoppeld')
    : 'Walstroomstatus onbekend';
  $('victron-status').textContent = [state, connection].filter(Boolean).join(' · ');
  $('victron-links').hidden = demo;
  $('victron-refresh').disabled = refreshing;
}

function renderReadings(container, rows) {
  const nodes = rows.map(row => {
    const element = $('reading').content.firstElementChild.cloneNode(true);
    element.classList.toggle('featured', Boolean(row.featured));
    element.querySelector('h3').textContent = row.name;
    element.querySelector('strong').textContent = quantity(row.reading.value, row.digits, row.unit);
    const progress = element.querySelector('progress');
    if (row.bar && row.reading.value != null) {
      progress.hidden = false;
      progress.value = row.reading.value;
      progress.setAttribute('aria-label', row.name);
    }
    const detail = element.querySelector('.detail');
    detail.textContent = [row.detail, ageLabel(row.reading)].filter(Boolean).join(' · ');
    detail.dataset.old = String(old(row.reading));
    return element;
  });
  container.replaceChildren(...nodes);
}

function renderDevices() {
  const container = $('devices');
  const previous = new Map([...container.children].map(button => [button.dataset.id, button]));
  const connected = demo || Date.now() - lastRefresh < 120000;
  let index = 0;
  for (const [id, name] of controls(data)) {
    const item = connected ? data.entities.get(id) : null;
    const status = deviceStatus(item);
    const button = previous.get(id) || $('device').content.firstElementChild.cloneNode(true);
    button.dataset.id = id;
    button.dataset.on = String(status.on);
    button.children[0].textContent = name;
    button.children[1].textContent = activeCommand === id ? 'Even wachten…' : status.label;
    button.setAttribute('aria-disabled', String(!status.canUse || Boolean(activeCommand) || refreshing));
    button.setAttribute('aria-label', name + ', ' + status.label + (status.canUse ? (status.on ? ', uitzetten' : ', aanzetten') : ''));
    if (container.children[index] !== button) container.insertBefore(button, container.children[index] || null);
    index++;
    previous.delete(id);
  }
  previous.forEach(button => button.remove());
}

function render() {
  const unlocked = $('access').hidden;
  const victronOpen = openVictron();
  $('dashboard').hidden = !unlocked || victronOpen;
  $('victron').hidden = !victronOpen;
  if (!unlocked) return;
  if (victronOpen) {
    renderVictron();
    return;
  }
  renderReadings($('batteries'), batteries(data));
  renderReadings($('tanks'), tanks(data));
  renderDevices();
  $('refresh').disabled = refreshing;
  $('dashboard-status').textContent = demo ? 'Voorbeeldgegevens'
    : refreshing ? 'Gegevens ophalen…' : boat?.name || 'MijnSerenity';
}

async function refresh() {
  if (refreshing || activeCommand) return;
  if (demo) {
    const current = data.entities;
    data = example();
    data.entities = current;
    render();
    return;
  }
  const selectedBoat = boat;
  if (!selectedBoat) return;
  refreshing = true;
  render();
  try {
    const [technical, victron, ha] = await Promise.allSettled([
      readTechnical(client, selectedBoat.id), readVictron(client, selectedBoat.id), readHa(selectedBoat.id)
    ]);
    if (boat !== selectedBoat || demo) return;
    if (technical.status === 'fulfilled') data.technical = technical.value;
    if (victron.status === 'fulfilled') {
      data.victron = victron.value;
      victronState = victron.value ? 'online' : 'missing';
    } else {
      victronState = 'offline';
    }
    data.entities = new Map((ha.status === 'fulfilled' ? ha.value || [] : []).map(item => [item.entity_id, item]));
    lastRefresh = Date.now();
    refreshIssues = [
      technical.status === 'rejected' && 'Gedeelde bootgegevens zijn tijdelijk onbereikbaar.',
      victron.status === 'rejected' && 'Victron is onbereikbaar.',
      ha.status === 'rejected' && 'Home Assistant is offline.'
    ].filter(Boolean);
    notice(refreshIssues.join(' '));
  } finally {
    refreshing = false;
    render();
  }
}

async function openAccount(session) {
  if (!session) return;
  const selectedBoat = await getBoat(client, session.user);
  if (demo) return;
  boat = selectedBoat;
  demo = false;
  data = emptyData();
  victronState = 'idle';
  victronView.reset();
  const saved = readJson(localStorage, 'mijnserenity-ha-v1-' + boat.id);
  if (saved?.mappings?.heater) data.heater = saved.mappings.heater;
  try { await completeHaLogin(boat.id); }
  catch (error) { settingsMessage = error.message; }
  showBoard(true);
  await refresh();
  if (settingsMessage) {
    updateSettings();
    $('connections').showModal();
  }
}

function updateSettings() {
  const victron = getVrmToken(boat.id) ? 'Victron-token opgeslagen op dit toestel.' : 'Geen Victron-token op dit toestel.';
  const ha = isHaConfigured(boat.id) ? 'Home Assistant is gekoppeld.' : 'Home Assistant is nog niet gekoppeld.';
  $('connection-status').textContent = [settingsMessage, victron, ha].filter(Boolean).join(' ');
}

$('demo-button').addEventListener('click', () => {
  demo = true;
  boat = null;
  data = example();
  victronView.reset();
  notice();
  showBoard(true);
  render();
});

$('sign-in').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = new FormData(form);
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    if (!client) throw new Error('De verbinding met MijnSerenity kon niet worden geladen.');
    const { data: auth, error } = await client.auth.signInWithPassword({
      email: values.get('email').trim(), password: values.get('password')
    });
    form.elements.password.value = '';
    if (error) throw new Error('Inloggen is mislukt. Controleer je e-mailadres en wachtwoord.');
    await openAccount(auth.session);
  } catch (error) { notice(error.message || 'Inloggen is mislukt.'); }
  finally { button.disabled = false; }
});

$('menu-button').onclick = () => $('menu').showModal();
$('sign-out').onclick = async () => {
  if (!demo && client) {
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error) { $('menu').close(); notice('Uitloggen is mislukt.'); return; }
  }
  $('menu').close();
  boat = null;
  demo = false;
  data = emptyData();
  lastRefresh = 0;
  victronState = 'idle';
  victronView.reset();
  showBoard(false);
  notice();
};
$('refresh').onclick = refresh;
$('victron-refresh').onclick = refresh;
window.addEventListener('hashchange', () => {
  $('menu').close();
  victronView.close();
  render();
  if (openVictron()) $('victron-title').focus();
});
$('menu').addEventListener('click', event => {
  if (event.target.closest('a[href^="#"]')) $('menu').close();
});

function openConnections() {
  if (!boat || demo) return;
  settingsMessage = '';
  updateSettings();
  $('connections').showModal();
}
$('connections-button').onclick = openConnections;
$('victron-settings').onclick = openConnections;

$('vrm-settings').addEventListener('submit', async event => {
  event.preventDefault();
  const input = event.currentTarget.elements.token;
  if (!input.value.trim()) return;
  saveVrmToken(boat.id, input.value);
  input.value = '';
  await refresh();
  settingsMessage = refreshIssues.find(issue => issue.startsWith('Victron')) || '';
  updateSettings();
});
$('ha-settings').addEventListener('submit', event => {
  event.preventDefault();
  try { connectHa(boat.id, event.currentTarget.elements.address.value); }
  catch (error) { settingsMessage = error.message; updateSettings(); }
});

$('devices').addEventListener('click', async event => {
  const button = event.target.closest('[data-id]');
  const id = button?.dataset.id;
  if (activeCommand || refreshing || !id || button.getAttribute('aria-disabled') === 'true') return;
  const item = data.entities.get(id);
  if (!deviceStatus(item).canUse) return;
  if (demo) {
    item.state = deviceStatus(item).on ? 'off' : 'on';
    renderDevices();
    return;
  }
  if (!boat) return;
  const selectedBoat = boat;
  activeCommand = id;
  renderDevices();
  try {
    const states = await changePower(selectedBoat.id, id, item.state);
    if (boat === selectedBoat) {
      data.entities = new Map(states.map(entity => [entity.entity_id, entity]));
      lastRefresh = Date.now();
      notice();
    }
  } catch (error) {
    if (boat === selectedBoat) {
      data.entities.delete(id);
      notice(error.message || 'Bediening is mislukt.');
    }
  } finally {
    activeCommand = '';
    renderDevices();
  }
});

async function start() {
  if (!client) { notice('Inloggen is tijdelijk niet beschikbaar. Voorbeeldgegevens kunnen wel worden bekeken.'); return; }
  try {
    const { data: auth, error } = await client.auth.getSession();
    if (error) throw error;
    if (!demo) await openAccount(auth.session);
  } catch (error) { if (!demo) notice(error.message || 'MijnSerenity kon niet worden geopend.'); }
}
void start();
setInterval(() => { if (boat && !document.hidden) void refresh(); }, 45000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && boat) void refresh();
});
