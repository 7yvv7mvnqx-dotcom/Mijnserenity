(() => {
  'use strict';

  const STALE_MS = 6 * 60 * 1000;
  const locale = 'nl-NL';
  const $ = id => document.getElementById(id);
  const tankTypes = [
    ['water', 'Drinkwater'],
    ['fuel', 'Diesel'],
    ['waste', 'Vuilwater']
  ];
  const number = value => {
    if (typeof value === 'string' && value.trim()) value = Number(value);
    return Number.isFinite(value) ? value : null;
  };
  const format = (value, digits) => value.toLocaleString(locale, {
    minimumFractionDigits: digits, maximumFractionDigits: digits
  });
  const timestamp = value => Date.parse(value) || 0;
  const measurement = (value, at) => ({ value: number(value), at: timestamp(at) });
  const latest = (...readings) => readings.filter(item => item.value !== null)
    .sort((a, b) => b.at - a.at)[0] ?? { value: null, at: 0 };
  let command = null;

  function technicalData() {
    if (typeof currentBoat === 'undefined' || !currentBoat) return {};
    return (typeof technicalStateCache !== 'undefined' && technicalStateCache) ||
      (typeof readTechnicalLocalState === 'function' && readTechnicalLocalState()) || {};
  }

  function display(reading, digits, unit) {
    return reading.value === null ? '—' : format(reading.value, digits) + unit;
  }

  function measurementNote(reading) {
    if (reading.value === null) return 'Niet gekoppeld';
    if (!reading.at) return 'Meettijd onbekend';
    const time = new Date(reading.at).toLocaleString(locale, {
      day: 'numeric', month: 'short',
      hour: '2-digit', minute: '2-digit'
    });
    return Date.now() - reading.at > STALE_MS ? `Verouderd · ${time}` : `Gemeten om ${time}`;
  }

  function setText(node, value) {
    if (node.textContent !== value) node.textContent = value;
  }

  function renderRows(container, rows, create, update) {
    const previous = new Map([...container.children].map(node => [node.dataset.key, node]));
    rows.forEach((row, index) => {
      const node = previous.get(row.key) || create(row);
      node.dataset.key = row.key;
      update(node, row);
      if (container.children[index] !== node) container.insertBefore(node, container.children[index] || null);
      previous.delete(row.key);
    });
    previous.forEach(node => node.remove());
  }

  function createReading() {
    const row = document.createElement('div');
    row.className = 'basis-row';
    row.innerHTML = '<div class="basis-reading"><span class="basis-label"></span><strong class="basis-value"></strong></div><progress max="100" hidden></progress><small class="basis-detail"></small>';
    return row;
  }

  function updateReading(node, row) {
    const { label, reading, unit, digits, bar, details, prominent, text } = row;
    setText(node.querySelector('.basis-label'), label);
    setText(node.querySelector('.basis-value'), text ?? display(reading, digits, unit));
    node.classList.toggle('basis-soc', Boolean(prominent));
    const progress = node.querySelector('progress');
    progress.hidden = !bar || reading.value === null;
    if (!progress.hidden) {
      progress.value = reading.value;
      progress.setAttribute('aria-label', label);
    }
    const detail = node.querySelector('.basis-detail');
    setText(detail, [measurementNote(reading), details].filter(Boolean).join(' · '));
    detail.dataset.stale = String(reading.value !== null && (!reading.at || Date.now() - reading.at > STALE_MS));
  }

  function batteryRows(technical, live, diagnosis, entities) {
    const readings = (key, saved, entityId) => {
      const sensor = entities.get(entityId);
      const diag = diagnosis.battery?.[key];
      return latest(
        measurement(live.battery?.[key], live.sampledAt),
        measurement(sensor?.state, sensor?.reportedAt),
        measurement(diag?.value, diag?.sampledAt || diagnosis.sampledAt),
        measurement(technical[saved], '')
      );
    };
    const soc = readings('soc', 'houseSoc', 'sensor.vrm_state_of_charge');
    const voltage = readings('voltage', 'houseVoltage', 'sensor.vrm_voltage');
    const power = latest(readings('power', 'housePower', 'sensor.vrm_battery_power'),
      measurement(number(live.battery?.voltage) !== null && number(live.battery?.current) !== null
        ? live.battery.voltage * live.battery.current : null, live.sampledAt));
    const start = readings('starterVoltage', 'startVoltage', '');
    // Keep stern-thruster and starter readings separate. Use a sensor only when its name identifies the bank.
    const thrusterSensors = [...entities.values()].filter(item =>
      item.domain === 'sensor' && item.attributes?.unit_of_measurement === 'V' &&
      /hekschroef|stern[\s_-]*thruster/i.test(item.entity_id + ' ' + item.name) &&
      /serenity|victron|vrm|cerbo|accu|battery/i.test(item.entity_id + ' ' + item.name)
    );
    const thruster = thrusterSensors.length === 1 ? thrusterSensors[0] : null;
    const signedPower = power.value === null ? 'Geen vermogensmeting'
      : power.value === 0 ? '0 W' : `${display({ value: Math.abs(power.value) }, 0, ' W')} ${power.value > 0 ? 'laden' : 'ontladen'}`;
    const voltageText = voltage.value === null ? 'Geen spanningsmeting'
      : `${display(voltage, 2, ' V')}${Date.now() - voltage.at > STALE_MS ? ` (${measurementNote(voltage).toLowerCase()})` : ''}`;
    const powerText = power.value !== null && Date.now() - power.at > STALE_MS
      ? `${signedPower} (${measurementNote(power).toLowerCase()})` : signedPower;

    return [
      { key: 'house', label: 'Huishoudaccu’s', reading: soc, unit: '%', digits: 0, prominent: true, bar: true, details: voltageText + ' · ' + powerText },
      { key: 'start', label: 'Startaccu’s', reading: start, unit: ' V', digits: 2 },
      {
        key: 'thruster', label: 'Hekschroefaccu', unit: ' V', digits: 2,
        reading: latest(measurement(live.battery?.thrusterVoltage, live.sampledAt),
          measurement(thruster?.state, thruster?.reportedAt), measurement(technical.thrusterVoltage, ''))
      }
    ];
  }

  function tankReading(tank, at) {
    const value = number(tank?.levelPct);
    if (value === null || value < 0 || value > 100 || (tank.status != null && Number(tank.status) !== 0)) {
      return { value: null, at: 0 };
    }
    const capacity = number(tank.capacityLiters);
    const remaining = number(tank.remainingLiters);
    const liters = capacity > 0 ? (remaining !== null && remaining >= 0 && remaining <= capacity ? remaining : capacity * value / 100) : null;
    return { ...measurement(value, at), liters };
  }

  function tankRows(technical, live) {
    const knownInstances = new Set();
    const row = (key, label, reading) => ({
      key, label, reading, unit: '%', digits: 0, bar: true,
      details: reading.liters == null ? '' : format(reading.liters, 0) + ' L'
    });
    const standard = tankTypes.map(([key, label]) => {
      const liveTank = live.tanks?.[key];
      const savedTank = technical.victronTanks?.[key];
      for (const tank of [liveTank, savedTank]) {
        if (tank?.instance != null) knownInstances.add(String(tank.instance));
      }
      const cloudReading = tankReading(savedTank, technical.victronTankSampledAt);
      // Generic saved percentages do not carry a field-level timestamp or calibration.
      const fallback = measurement(technical[key + 'Pct'], '');
      if (fallback.value < 0 || fallback.value > 100) fallback.value = null;
      return row(key, label, latest(tankReading(liveTank, live.sampledAt), cloudReading, fallback));
    });
    const extra = (live.tanks?.all || []).filter(tank => tank.instance != null && !knownInstances.has(String(tank.instance)))
      .map(tank => row('tank-' + tank.instance, tank.name || tank.fluidName || 'Tank', tankReading(tank, live.sampledAt)));
    return [...standard, ...extra];
  }

  function deviceRows(technical, entities) {
    const config = typeof ms712Config === 'function' ? ms712Config() : technical.entertainment || {};
    const heater = { key: mapped('heater', entities)?.entity_id || 'heater-unmapped', label: 'Verwarming', heater: true };
    const configured = [];
    if (config.enabled) {
      for (const device of [...(config.hue?.lights || []), ...(config.players || [])]) {
        if (device.entityId) configured.push({ key: device.entityId, label: device.name || device.entityId });
      }
      const appleTv = config.appleTv?.mediaEntity || config.appleTv?.remoteEntity;
      if (appleTv) configured.push({ key: appleTv, label: config.appleTv.name || 'Apple TV' });
      if (config.ring?.motionSwitchEntity) {
        configured.push({ key: config.ring.motionSwitchEntity, label: 'Ring-bewegingsdetectie' });
      }
    }
    const online = window.ms730StateSnapshotOnline?.();
    return [...new Map([...configured, heater].map(device => [device.key, device])).values()]
      .sort((a, b) => Number(Boolean(b.heater)) - Number(Boolean(a.heater)))
      .map(device => {
        const entity = entities.get(device.key);
        const state = entity?.state;
        const available = online && state && !['unknown', 'unavailable'].includes(state);
        const validHeater = !device.heater || (entity?.domain === 'climate' && ['heat', 'off'].includes(state));
        const manoeuvre = /thruster|boegschroef|hekschroef|ankerwinch|windlass|motor|engine/i.test(device.key + ' ' + device.label);
        // Media players that only support playback remain accessible on the Home Assistant page.
        const powerFeatures = 128 | 256;
        const canSwitch = available && validHeater && !manoeuvre && (['light', 'switch', 'remote'].includes(entity.domain) ||
          (entity.domain === 'climate' && ['heat', 'off'].every(mode => entity.hvacModes?.includes(mode))) ||
          (entity.domain === 'media_player' && (entity.supportedFeatures & powerFeatures) === powerFeatures));
        const heaterAt = timestamp(technical.homeAssistantLastSync);
        const recentlySynced = heaterAt && Date.now() - heaterAt <= STALE_MS;
        const reportedHeater = recentlySynced ? { running: 'Aan', off: 'Uit', fault: 'Storing', service: 'Onderhoud' }[technical.heater] : '';
        return {
          ...device, state, canSwitch,
          labelState: available ? (state === 'off' || state === 'standby' ? 'Uit' : 'Aan')
            : (device.heater && reportedHeater ? `${reportedHeater} · alleen uitlezen` : (entity || !online ? 'Offline' : 'Niet gekoppeld'))
        };
      });
  }

  function readDashboard() {
    const technical = technicalData();
    const liveData = window.MIJSERENITY_VRM_LIVE_ENERGY;
    const live = liveData?.success === false ? {} : liveData || {};
    const diagnosis = window.MIJSERENITY_VRM_DIAGNOSTICS || {};
    const entities = new Map((window.ms730GetStateSnapshot?.() || []).map(item => [item.entity_id, item]));
    return { technical, live, diagnosis, entities };
  }

  function createControl() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'basis-control';
    button.innerHTML = '<span class="basis-label"></span><span></span>';
    return button;
  }

  function updateControl(button, device) {
    const busy = command?.key === device.key;
    button.dataset.device = device.key;
    button.dataset.state = device.labelState === 'Aan' ? 'on' : 'off';
    button.setAttribute('aria-disabled', String(!device.canSwitch || Boolean(command)));
    setText(button.children[0], device.label);
    setText(button.children[1], busy ? 'Even wachten…' : device.labelState);
    const action = device.labelState === 'Uit' ? 'aanzetten' : 'uitzetten';
    button.setAttribute('aria-label', `${device.label}: ${device.labelState}${device.canSwitch ? ', ' + action : ''}`);
  }

  function render() {
    if (document.hidden || !$('serenityBasis').open || $('appView').classList.contains('hidden') || $('dashboard').classList.contains('hidden')) return;
    if (activeBoatKey !== mappingKey()) {
      activeBoatKey = mappingKey();
      storedMeasurements.clear();
      recorded = {};
      historySignature = '';
      historyVersion++;
      clearCamera();
    }
    const { technical, live, diagnosis, entities } = readDashboard();
    const batteries = batteryRows(technical, live, diagnosis, entities);
    renderRows($('basisBatteries'), activePage === 'overview' ? batteries.slice(0, 1) : batteries, createReading, updateReading);
    renderRows($('basisTanks'), tankRows(technical, live), createReading, updateReading);
    renderRows($('basisControls'), deviceRows(technical, entities), createControl, updateControl);
    renderBoordData(technical, live, diagnosis, entities);
  }

  async function setDevicePower(key) {
    if (!key || command || !$('serenityBasis').open || $('appView').classList.contains('hidden')) return;
    const { technical, entities } = readDashboard();
    const device = deviceRows(technical, entities).find(item => item.key === key);
    if (!device?.canSwitch) return;

    const turnOn = device.labelState === 'Uit';
    command = { key };
    const message = $('basisControlMessage');
    setText(message, '');
    render();
    try {
      await window.ms730SetPower(key, device.state, turnOn);
      // Wait for the device's actual state. Some integrations confirm asynchronously.
      const until = Date.now() + 12000;
      while (Date.now() < until) {
        const state = (await window.ms730RefreshStateSnapshot()).find(item => item.entity_id === key)?.state;
        if (state && !['unknown', 'unavailable'].includes(state)) {
          const isOn = state !== 'off' && state !== 'standby';
          if (isOn === turnOn) return;
        }
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      setText(message, `${device.label}: opdracht verzonden, stand nog onbevestigd.`);
    } catch {
      setText(message, `${device.label}: opdracht of bevestiging mislukt.`);
    } finally {
      command = null;
      render();
    }
  }

  const fields = {
    engineTemp: ['Motortemperatuur', ['sensor'], '°C'],
    oilPressure: ['Oliedruk', ['sensor']],
    engineHours: ['Motoruren', ['sensor']],
    speed: ['Vaarsnelheid', ['sensor']],
    depth: ['Diepte', ['sensor']],
    bow: ['Boegschroef', ['binary_sensor', 'sensor', 'switch']],
    stern: ['Hekschroef', ['binary_sensor', 'sensor', 'switch']],
    shorePower: ['Walstroom', ['binary_sensor', 'sensor']],
    orion: ['Orion-lader', ['binary_sensor', 'sensor']],
    load: ['Verbruik', ['sensor'], 'W'],
    solarPower: ['Zonnevermogen', ['sensor'], 'W'],
    heater: ['Verwarming', ['climate']],
    camera: ['Serenity-camera', ['camera']]
  };
  const hints = {
    engineTemp: /motortemperatuur|engine[_ ](?:coolant[_ ])?temp/i,
    oilPressure: /oliedruk|oil[_ ]pressure/i,
    engineHours: /motoruren|engine[_ ]hours/i,
    speed: /vaarsnelheid|speed[_ ]over[_ ]ground/i,
    depth: /waterdiepte|water[_ ]depth/i,
    bow: /(?:boegschroef|bow[_ ]thruster)(?:[_ ]status|$)/i,
    stern: /(?:hekschroef|stern[_ ]thruster)(?:[_ ]status|$)/i,
    orion: /orion.*(?:status|state)/i,
    heater: /nordkapp/i,
    camera: /serenity|radarbeugel/i
  };
  const storedMeasurements = new Map();
  let activePage = 'overview';
  let requestedPreview = new URLSearchParams(location.search).get('dashboard') === 'nieuw';
  let activeBoatKey = '';
  let cameraUrl = '';
  let cameraVersion = 0;
  let mappingSignature = '';
  let historyVersion = 0;
  let historySignature = '';
  let recorded = {};
  let refreshing = false;

  function mappingKey() {
    return 'mijnserenity-dashboard-sensors-' + (typeof currentBoat !== 'undefined' ? currentBoat?.id : '') ;
  }

  function mappings() {
    try { return JSON.parse(localStorage.getItem(mappingKey()) || '{}') || {}; }
    catch { return {}; }
  }

  function eligible(key, item) {
    const [, domains, unit] = fields[key];
    return domains.includes(item?.domain) && (!unit || item.attributes?.unit_of_measurement === unit);
  }

  function mapped(key, entities) {
    const saved = mappings();
    if (Object.hasOwn(saved, key)) {
      const match = entities.get(saved[key]);
      return eligible(key, match) ? match : null;
    }
    const config = typeof readHomeAssistantLocalConfig === 'function' ? readHomeAssistantLocalConfig().mappings : {};
    const configuredId = key === 'camera'
      ? technicalData().camera?.entityId || window.ms730GetSelectedLiveCameras?.().find(item => hints.camera.test(item.entityId + ' ' + item.name))?.entityId
      : config?.[key];
    const configured = entities.get(configuredId);
    if (eligible(key, configured)) return configured;
    const matches = [...entities.values()].filter(item => eligible(key, item) &&
      hints[key]?.test(item.entity_id.split('.')[1]) && hints[key]?.test(item.name || item.entity_id));
    return matches.length === 1 ? matches[0] : null;
  }

  function sensorReading(item) {
    return measurement(item?.state, item?.reportedAt);
  }

  function readingRow(key, label, reading, unit = '', digits = 0, text) {
    return { key, label, reading, unit, digits, text };
  }

  function entityRow(key, entities) {
    const item = mapped(key, entities);
    const [label] = fields[key];
    if (!item) return readingRow(key, label, measurement(null));
    const reading = sensorReading(item);
    const unit = item.attributes?.unit_of_measurement || '';
    if (reading.value !== null) return readingRow(key, label, reading, unit && ' ' + unit, 1);
    const states = { on: 'Aan', off: 'Uit', unavailable: 'Onbeschikbaar', unknown: 'Onbekend' };
    const text = states[item.state] || item.state || 'Onbekend';
    return {
      ...readingRow(key, label, { value: 0, at: timestamp(item.reportedAt) }, '', 0, text),
      details: !window.ms730StateSnapshotOnline?.() ? 'Home Assistant offline' : ''
    };
  }

  function renderMappings(entities) {
    const container = $('basisMappings');
    if (!container.closest('details').open) return;
    const saved = mappings();
    const signature = JSON.stringify([mappingKey(), saved, [...entities.values()].map(item => [item.entity_id, item.name, item.attributes?.unit_of_measurement])]);
    if (signature === mappingSignature) return;
    mappingSignature = signature;
    const rows = Object.entries(fields).map(([key, [label]]) => {
      const row = document.createElement('label');
      const select = document.createElement('select');
      select.dataset.basisMapping = key;
      select.add(new Option('Bestaande koppeling of herkenning', 'auto'));
      select.add(new Option('Niet gekoppeld', ''));
      for (const item of entities.values()) {
        if (eligible(key, item)) select.add(new Option(`${item.name} · ${item.entity_id}`, item.entity_id));
      }
      if (saved[key] && ![...select.options].some(option => option.value === saved[key])) {
        select.add(new Option(`${saved[key]} · niet gevonden`, saved[key]));
      }
      select.value = Object.hasOwn(saved, key) ? saved[key] : 'auto';
      row.append(label, select);
      return row;
    });
    container.replaceChildren(...rows);
    setText($('basisMappingNote'), entities.size ? 'Koppelingen worden op dit apparaat bewaard.' : 'Open Home Assistant om je account te koppelen en entiteiten op te halen.');
  }

  function sampleSeries(key, reading) {
    if (!reading.at || reading.value === null) return;
    const points = storedMeasurements.get(key) || new Map();
    points.set(reading.at, reading.value);
    const cutoff = Date.now() - 86400000;
    for (const at of points.keys()) if (at < cutoff) points.delete(at);
    storedMeasurements.set(key, points);
  }

  function graph(series, key, label) {
    const block = document.createElement('section');
    const title = document.createElement('h3');
    const note = document.createElement('small');
    title.textContent = label;
    const raw = [...series, ...(storedMeasurements.get(key) || [])];
    const points = [...new Map(raw.filter(([at, value]) => Number.isFinite(at) && Number.isFinite(value) && at >= Date.now() - 86400000))]
      .sort(([a], [b]) => a - b);
    block.append(title);
    if (points.length < 2) {
      note.textContent = 'Nog onvoldoende meetpunten voor een grafiek.';
      block.append(note);
      return block;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 500;
    canvas.height = 140;
    const values = points.map(([, value]) => value);
    const min = Math.min(0, ...values);
    const max = Math.max(0, ...values);
    const first = points[0][0];
    const span = points.at(-1)[0] - first;
    const ctx = canvas.getContext('2d');
    const scaleY = value => 126 - (value - min) / (max - min || 1) * 112;
    ctx.strokeStyle = '#52758a';
    ctx.beginPath();
    ctx.moveTo(8, scaleY(0));
    ctx.lineTo(492, scaleY(0));
    ctx.stroke();
    ctx.strokeStyle = '#69e1d3';
    ctx.lineWidth = 3;
    ctx.beginPath();
    points.forEach(([at, value], index) => {
      const x = 8 + (at - first) / span * 484;
      if (index && at - points[index - 1][0] <= 20 * 60000) ctx.lineTo(x, scaleY(value));
      else ctx.moveTo(x, scaleY(value));
    });
    ctx.stroke();
    for (const [at, value] of points) {
      ctx.fillStyle = '#69e1d3';
      ctx.fillRect(7 + (at - first) / span * 484, scaleY(value) - 1, 2, 2);
    }
    canvas.setAttribute('aria-hidden', 'true');
    const timeLabel = at => new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    note.textContent = `${timeLabel(first)}–${timeLabel(points.at(-1)[0])} · ${format(Math.min(...values), 0)} tot ${format(Math.max(...values), 0)} W`;
    block.append(canvas, note);
    return block;
  }

  function renderBoordData(technical, live, diagnosis, entities) {
    const at = live.sampledAt;
    const solar = latest(measurement(live.solar?.power, at),
      measurement(diagnosis.solar?.power?.value, diagnosis.sampledAt), sensorReading(mapped('solarPower', entities)));
    const load = latest(measurement(live.ac?.outputPower, at), sensorReading(mapped('load', entities)));
    const input = measurement(live.ac?.inputVoltage, at);
    const shore = entityRow('shorePower', entities);
    const ac = live.ac || {};
    const shoreRow = typeof ac.shoreConnected === 'boolean' && timestamp(at) >= shore.reading.at
      ? readingRow('shorePower', 'Walstroom', { value: 0, at: timestamp(at) }, '', 0, ac.shoreConnected ? 'Aangesloten' : 'Afwezig')
      : shore;
    const solarYield = measurement(diagnosis.solar?.yieldToday?.value, diagnosis.sampledAt);
    const yieldDay = new Date(solarYield.at);
    const yieldLabel = solarYield.at && yieldDay.toDateString() !== new Date().toDateString()
      ? 'Zon op ' + yieldDay.toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : 'Zon vandaag';
    const energy = [
      shoreRow,
      readingRow('solar', 'Zonnevermogen', solar, ' W'),
      readingRow('yield', yieldLabel, solarYield, ' kWh', 2)
    ];
    if (activePage !== 'overview') energy.push(
      readingRow('ac-in', 'MultiPlus AC-ingang', input, ' V', 1),
      readingRow('charger', 'MultiPlus laadvermogen', measurement(ac.sourceMetrics?.dcPower?.value != null ? ac.chargerPower : null, at), ' W'),
      readingRow('mppt', 'MPPT laadstroom', latest(measurement(live.solar?.chargeCurrent, at),
        measurement(diagnosis.solar?.chargeCurrent?.value, diagnosis.sampledAt)), ' A', 1),
      readingRow('load', 'Verbruik', load, ' W'),
      entityRow('orion', entities)
    );
    renderRows($('basisEnergy'), energy, createReading, updateReading);

    const alarmAt = timestamp(diagnosis.sampledAt);
    const alarms = diagnosis.alarms?.active;
    let alarmText = 'Niet gekoppeld';
    if (Array.isArray(alarms)) {
      if (alarms.length) alarmText = alarms.map(item => item.name || item.label || 'Victron-alarm').join(' · ');
      else alarmText = alarmAt && Date.now() - alarmAt <= STALE_MS ? 'Geen actieve Victron-alarmen' : 'Geen alarmen bij de laatste meting';
      alarmText += ' · ' + measurementNote({ value: 0, at: alarmAt });
    }
    const bilgeId = typeof readHomeAssistantLocalConfig === 'function' ? readHomeAssistantLocalConfig().mappings?.bilge : '';
    const bilge = entities.get(bilgeId);
    if (bilge?.state === 'on' && window.ms730StateSnapshotOnline?.()) alarmText = 'Bilgealarm actief. ' + alarmText;
    setText($('basisAlarms'), alarmText);

    const ruuvi = window.ms7102GetRuuviClimate?.() || {};
    const vrm = window.MIJSERENITY_VRM_DATA || {};
    const climate = [['salon', 'Salon', vrm.salon], ['forward', 'Machinekamer', vrm.machinekamer || vrm.forward]];
    renderRows($('basisClimate'), climate.map(([key, label, data]) => readingRow(key, label, latest(
      sensorReading(entities.get(ruuvi[key]?.temperatureEntity)),
      measurement(data?.temperature, vrm.updatedAt),
      measurement(ruuvi[key]?.temperature, '')
    ), ' °C', 1)), createReading, updateReading);

    renderRows($('basisNavigation'), ['engineTemp','oilPressure','engineHours','speed','depth'].map(key => entityRow(key, entities)), createReading, updateReading);
    renderRows($('basisThrusters'), ['bow','stern'].map(key => entityRow(key, entities)), createReading, updateReading);
    renderMappings(entities);

    sampleSeries('solar', solar);
    sampleSeries('load', load);
    if (activePage === 'energy') {
      void fetchHistory(entities);
      $('basisCharts').replaceChildren(
        graph(recorded.solar || [], 'solar', 'Zonnevermogen'),
        graph(recorded.load || [], 'load', 'Verbruik'),
        graph(diagnosis.history?.dcPower?.points || [], 'battery', 'Accuvermogen · laden en ontladen')
      );
    }
    const camera = mapped('camera', entities);
    $('basisCamera').disabled = !camera || !window.ms730StateSnapshotOnline?.();
    if (!cameraUrl && !$('basisCamera').disabled) setText($('basisCameraNote'), camera.name);
    if (!cameraUrl && $('basisCamera').disabled) setText($('basisCameraNote'), camera ? 'Camera offline' : 'Serenity-camera niet gekoppeld');
  }

  async function fetchHistory(entities) {
    if (!window.ms730StateSnapshotOnline?.() || !window.ms730GetHistory) return;
    const matching = { solar: mapped('solarPower', entities)?.entity_id, load: mapped('load', entities)?.entity_id };
    const signature = JSON.stringify([mappingKey(), matching, Math.floor(Date.now() / 300000)]);
    if (signature === historySignature) return;
    historySignature = signature;
    recorded = {};
    const version = ++historyVersion;
    const ids = [...new Set(Object.values(matching).filter(Boolean))];
    if (!ids.length) return;
    try {
      const ranges = await window.ms730GetHistory(ids, new Date(Date.now() - 86400000).toISOString(), new Date().toISOString());
      if (version !== historyVersion) return;
      for (const [key, id] of Object.entries(matching)) {
        const entries = ranges.find(series => series[0]?.entity_id === id) || [];
        recorded[key] = entries.map(item => [timestamp(item.last_updated || item.last_changed), number(item.state)]);
      }
      render();
    } catch { /* The chart still shows measurements received during this session. */ }
  }

  function clearCamera() {
    cameraVersion++;
    if (cameraUrl) URL.revokeObjectURL(cameraUrl);
    cameraUrl = '';
    $('basisCameraImage').hidden = true;
    $('basisCameraImage').removeAttribute('src');
  }

  async function cameraFrame() {
    const camera = mapped('camera', readDashboard().entities);
    if (!camera || !window.ms730StateSnapshotOnline?.()) return;
    const version = ++cameraVersion;
    setText($('basisCameraNote'), 'Camerabeeld ophalen…');
    try {
      const blob = await window.ms730FetchCameraFrame(camera.entity_id);
      if (version !== cameraVersion) return;
      clearCamera();
      cameraUrl = URL.createObjectURL(blob);
      $('basisCameraImage').src = cameraUrl;
      $('basisCameraImage').hidden = false;
      setText($('basisCameraNote'), 'Opgehaald om ' + new Date().toLocaleTimeString(locale));
    } catch {
      if (version === cameraVersion) setText($('basisCameraNote'), 'Camerabeeld niet beschikbaar.');
    }
  }

  function showPage(page) {
    if (page !== 'cruise') clearCamera();
    activePage = page;
    for (const button of $('serenityBasis').querySelectorAll('[data-basis-page]')) {
      button.setAttribute('aria-pressed', String(button.dataset.basisPage === page));
    }
    for (const panel of $('serenityBasis').querySelectorAll('[data-basis-panel]')) {
      panel.hidden = !panel.dataset.basisPanel.split(' ').includes(page);
    }
    render();
  }

  async function refresh() {
    if (refreshing || !$('serenityBasis').open || $('appView').classList.contains('hidden') ||
      $('dashboard').classList.contains('hidden') || document.hidden) return;
    refreshing = true;
    try {
      if (!window.ms730StateSnapshotOnline?.() && window.ms730HomeAssistantConnected?.()) {
        await window.ms730RefreshStateSnapshot?.();
      }
    } catch { /* Existing readings keep their original timestamps. */ }
    finally { refreshing = false; render(); }
  }

  function openDashboard() {
    if ($('appView').classList.contains('hidden')) return;
    if (!$('serenityBasis').open) $('serenityBasis').showModal();
    showPage(activePage);
    $('basisClose').focus({ preventScroll: true });
    void refresh();
  }

  function closeDashboard() {
    requestedPreview = false;
    clearCamera();
    if ($('serenityBasis').open) $('serenityBasis').close();
    document.querySelector('[data-serenity-launch]')?.focus({ preventScroll: true });
  }

  document.addEventListener('click', event => {
    if (event.target.closest('[data-serenity-launch]')) openDashboard();
  });
  $('basisClose').addEventListener('click', closeDashboard);
  $('basisCamera').addEventListener('click', cameraFrame);
  $('basisControls').addEventListener('click', event => {
    void setDevicePower(event.target.closest('button')?.dataset.device);
  });
  const root = $('serenityBasis');
  root.addEventListener('cancel', event => { event.preventDefault(); closeDashboard(); });
  root.querySelector('details').addEventListener('toggle', render);
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button?.dataset.basisPage) showPage(button.dataset.basisPage);
    const destination = button?.dataset.basisGo;
    if (destination === 'waterkaarten') { closeDashboard(); window.openWaterkaarten?.(); }
    if (destination === 'live' && typeof captainNavigate === 'function') { closeDashboard(); captainNavigate('live'); }
    if (destination === 'entertainment' && typeof captainNavigate === 'function') { closeDashboard(); captainNavigate(destination); }
  });
  $('basisMappings').addEventListener('change', event => {
    const key = event.target.dataset.basisMapping;
    if (!Object.hasOwn(fields, key)) return;
    const saved = mappings();
    if (event.target.value === 'auto') delete saved[key];
    else saved[key] = event.target.value;
    try {
      localStorage.setItem(mappingKey(), JSON.stringify(saved));
      storedMeasurements.clear();
      if (key === 'camera') clearCamera();
      render();
    } catch {
      setText($('basisMappingNote'), 'De koppeling kon op dit apparaat niet worden opgeslagen.');
    }
  });
  const observer = new MutationObserver(() => {
    if (root.open && ($('appView').classList.contains('hidden') || $('dashboard').classList.contains('hidden'))) closeDashboard();
    if (requestedPreview && !$('dashboard').classList.contains('hidden') && !root.open) {
      openDashboard();
    }
    render();
  });
  for (const id of ['appView', 'dashboard']) observer.observe($(id), { attributes: true, attributeFilter: ['class'] });
  for (const event of ['mijnserenity-ha-state-updated', 'mijnserenity-ha-connection-closed', 'mijnserenity:live-core-ready',
    'mijnserenity-vrm-energy-live-updated', 'mijnserenity-vrm-diagnostics-updated', 'mijnserenity-victron-water-updated',
    'mijnserenity-ruuvi-vrm-updated']) window.addEventListener(event, render);
  document.addEventListener('visibilitychange', refresh);
  setInterval(refresh, 30000);
  if (requestedPreview && !$('dashboard').classList.contains('hidden')) openDashboard();
})();
