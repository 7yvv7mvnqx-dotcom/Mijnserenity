import { ageLabel, old, quantity } from './measurements.js?v=victron-2';

const descriptions = {
  soc: 'Resterende lading van de huishoudaccu’s in procenten.',
  'house-voltage': 'Gelijkspanning van de huishoudaccu’s.',
  'house-power': 'Positief vermogen betekent laden. Negatief vermogen betekent ontladen.',
  'house-current': 'Positieve stroom loopt naar de accu’s. Negatieve stroom loopt uit de accu’s.',
  starter: 'Gemeten spanning van de startaccu’s.',
  thruster: 'Gemeten spanning van de hekschroefaccu.',
  'solar-power': 'Actueel vermogen van de uitgelezen MPPT-zonnelader.',
  'solar-voltage': 'Gelijkspanning van de zonnepanelen op de uitgelezen MPPT.',
  'solar-current': 'Stroom die de uitgelezen MPPT aan de accuzijde levert.',
  'ac-load': 'Vermogen op de 230 V-uitgang van de MultiPlus.',
  'ac-voltage': 'Gemeten spanning op de netingang van de MultiPlus.',
  'ac-input': 'Vermogen dat de MultiPlus van de walstroom afneemt.',
  'ac-charge': 'Laadvermogen aan de accuzijde van de MultiPlus wanneer walstroom is aangesloten.'
};
const gauges = { soc: 100, 'solar-power': 250, 'ac-load': 500 };
const byId = id => document.getElementById(id);
const svgNamespace = 'http://www.w3.org/2000/svg';
const valueOf = row => quantity(row.reading.value, row.digits, row.unit);
const stale = (row, offline) => row.reading.value !== null && (offline || old(row.reading));
const dateTime = at => new Date(at).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function svg(tag, attributes) {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function createGauge(row) {
  const button = element('button', 'instrument-gauge');
  button.type = 'button';
  button.dataset.metric = row.id;
  const label = element('span', 'instrument-gauge-label', row.name);
  const arc = svg('svg', { viewBox: '0 0 160 84', 'aria-hidden': 'true' });
  const track = { d: 'M 12 76 A 68 68 0 0 1 148 76', pathLength: '100' };
  const fill = svg('path', { ...track, class: 'gauge-fill' });
  arc.append(svg('path', { ...track, class: 'gauge-track' }), fill);
  const value = element('strong', 'instrument-value');
  const scale = element('span', 'instrument-scale subtle');
  const face = element('span', 'instrument-face');
  face.append(arc, value);
  button.append(label, face, scale);
  return { button, fill, value, scale };
}

function updateGauge(parts, row, offline) {
  const value = row.reading.value;
  const step = gauges[row.id];
  const max = row.unit === '%' ? 100 : Math.max(step, Math.ceil((value ?? 0) / step) * step);
  const percent = Math.max(0, Math.min(100, 100 * (value ?? 0) / max));
  parts.fill.setAttribute('stroke-dasharray', `${percent} 100`);
  parts.fill.toggleAttribute("hidden", !percent);
  parts.value.textContent = valueOf(row);
  parts.scale.textContent = '0–' + quantity(max, 0, row.unit);
  parts.button.dataset.old = String(stale(row, offline));
  parts.button.setAttribute('aria-label', row.name + ', ' + valueOf(row) + ', meer informatie');
}

function makePanel(group) {
  const panel = element('section', 'panel instrument-panel');
  panel.append(element('h2', '', group.name));
  const gauge = createGauge(group.rows.find(row => row.id === group.gauge));
  panel.append(gauge.button);
  const table = element('table', 'instrument-table');
  table.setAttribute('aria-label', 'Meetwaarden ' + group.name);
  const header = table.createTHead().insertRow();
  for (const text of ['Meting', 'Waarde']) {
    const cell = element('th', '', text);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  const values = new Map();
  for (const row of group.rows) {
    const tr = body.insertRow();
    tr.dataset.metric = row.id;
    const label = element('th', '', row.name);
    label.scope = 'row';
    tr.append(label);
    const button = element('button', 'instrument-cell');
    button.type = 'button';
    button.dataset.metric = row.id;
    const value = element('strong');
    const hint = element('span', 'instrument-chevron', '›');
    hint.setAttribute('aria-hidden', 'true');
    button.append(value, hint);
    tr.insertCell().append(button);
    values.set(row.id, { button, value });
  }
  panel.append(table);
  return { panel, gauge, values };
}

function drawTrend(chart, points) {
  chart.replaceChildren();
  if (points.length < 2) {
    chart.toggleAttribute('hidden', true);
    return;
  }
  chart.removeAttribute('hidden');
  const min = Math.min(...points.map(item => item.value));
  const max = Math.max(...points.map(item => item.value));
  const span = points.at(-1).at - points[0].at;
  const x = at => 12 + 296 * (at - points[0].at) / span;
  const y = value => max === min ? 55 : 100 - 86 * (value - min) / (max - min);
  for (const tick of [14, 57, 100]) {
    chart.append(svg('path', { d: `M 12 ${tick} H 308`, class: 'victron-chart-grid' }));
  }
  const route = points.map((point, i) => {
    const move = i === 0 || point.at - points[i - 1].at > 150000;
    return `${move ? 'M' : 'L'} ${x(point.at)} ${y(point.value)}`;
  });
  chart.append(svg('path', { d: route.join(' '), class: 'victron-chart-line' }));
  for (const point of points) chart.append(svg('circle', { cx: x(point.at), cy: y(point.value), r: 2, class: 'victron-chart-point' }));
}

export function createVictronView(refresh) {
  const root = byId('victron-instruments');
  const dialog = byId('victron-detail');
  const history = new Map();
  const panels = [];
  let rows = new Map();
  let selected = null;
  let savedOptions = {};

  function record(row) {
    const { value, at } = row.reading;
    if (value === null || !at) return;
    const points = history.get(row.id) || [];
    if (points.at(-1)?.at >= at) return;
    history.set(row.id, [...points, { value, at }].filter(point => point.at >= at - 3600000).slice(-100));
  }

  function paintDetails() {
    const row = rows.get(selected);
    if (!row) return;
    byId('victron-detail-title').textContent = row.name;
    byId('victron-detail-value').textContent = valueOf(row);
    const age = ageLabel(row.reading);
    byId('victron-detail-age').textContent = savedOptions.demo ? 'Voorbeeldgegevens · ' + age
      : savedOptions.offline ? 'Victron offline · ' + age : age;
    byId('victron-detail-info').textContent = descriptions[row.id];
    const points = history.get(row.id) || [];
    const range = points.length > 1 ? dateTime(points[0].at) + '–' + dateTime(points.at(-1).at) : '';
    const values = points.map(point => point.value);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const bounds = low < high ? ' · ' + quantity(low, row.digits, row.unit) + ' tot ' + quantity(high, row.digits, row.unit) : '';
    byId('victron-trend-text').textContent = range
      ? `${points.length} metingen · ${range}${bounds}`
      : 'Het verloop verschijnt vanaf twee metingen.';
    drawTrend(byId('victron-trend-chart'), points);
    byId('victron-detail-vrm').hidden = savedOptions.demo;
    byId('victron-detail-refresh').disabled = savedOptions.refreshing;
  }

  root.addEventListener('click', event => {
    selected = event.target.closest('[data-metric]')?.dataset.metric;
    if (!rows.has(selected)) return;
    paintDetails();
    dialog.showModal();
  });
  byId('victron-detail-refresh').addEventListener('click', refresh);

  return {
    update(groups, options) {
      savedOptions = options;
      rows = new Map(groups.flatMap(group => group.rows.map(row => [row.id, row])));
      if (!panels.length) {
        for (const group of groups) panels.push(makePanel(group));
        root.append(...panels.map(item => item.panel));
      }
      groups.forEach((group, index) => {
        const panel = panels[index];
        updateGauge(panel.gauge, rows.get(group.gauge), options.offline);
        for (const row of group.rows) {
          record(row);
          const { button, value } = panel.values.get(row.id);
          value.textContent = valueOf(row);
          button.dataset.old = String(stale(row, options.offline));
          button.setAttribute('aria-label', row.name + ', ' + valueOf(row) + ', meer informatie');
        }
      });
      if (dialog.open) paintDetails();
    },
    close() { if (dialog.open) dialog.close(); },
    reset() { history.clear(); this.close(); }
  };
}
