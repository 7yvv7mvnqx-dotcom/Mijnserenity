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
  const capitalize = value => value[0].toUpperCase() + value.slice(1);
  const measurement = (value, at) => ({ value: number(value), at: timestamp(at) });
  const latest = (...readings) => readings.filter(item => item.value !== null)
    .sort((a, b) => b.at - a.at)[0] ?? { value: null, at: 0 };
  let command = null;

  function technicalData() {
    if (typeof currentBoat === 'undefined' || !currentBoat) return {};
    return technicalStateCache || readTechnicalLocalState() || {};
  }

  function display(reading, digits, unit) {
    return reading.value === null ? '—' : format(reading.value, digits) + unit;
  }

  function measurementNote(reading) {
    if (reading.value === null) return 'Geen meting';
    if (!reading.at) return 'Meettijd onbekend';
    const time = new Date(reading.at).toLocaleTimeString(locale, {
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
    const { label, reading, unit, digits, bar, details, prominent } = row;
    setText(node.querySelector('.basis-label'), label);
    setText(node.querySelector('.basis-value'), display(reading, digits, unit));
    node.classList.toggle('basis-soc', Boolean(prominent));
    const progress = node.querySelector('progress');
    progress.hidden = !bar || reading.value === null;
    if (!progress.hidden) {
      progress.value = reading.value;
      progress.setAttribute('aria-label', label);
    }
    const detail = node.querySelector('.basis-detail');
    setText(detail, [measurementNote(reading), details].filter(Boolean).join(' · '));
    detail.dataset.stale = String(reading.value !== null && Date.now() - reading.at > STALE_MS);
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
    const power = readings('power', 'housePower', 'sensor.vrm_battery_power');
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
      { key: 'house', label: 'Huishoudaccu’s', reading: soc, unit: '%', digits: 0, prominent: true, details: voltageText + ' · ' + powerText },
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
    const mappings = typeof currentBoat !== 'undefined' && currentBoat
      ? readHomeAssistantLocalConfig().mappings : {};
    const config = technical.entertainment || {};
    const heater = { key: mappings.heater || 'climate.nordkapp_heater', label: 'Verwarming', heater: true };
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
        // Media players that only support playback remain accessible on the Home Assistant page.
        const powerFeatures = 128 | 256;
        const canSwitch = available && (['light', 'switch', 'remote'].includes(entity.domain) ||
          (entity.domain === 'climate' && ['heat', 'off'].every(mode => entity.hvacModes?.includes(mode))) ||
          (entity.domain === 'media_player' && (entity.supportedFeatures & powerFeatures) === powerFeatures));
        const heaterAt = timestamp(technical.homeAssistantLastSync);
        const recentlySynced = heaterAt && Date.now() - heaterAt <= STALE_MS;
        const reportedHeater = recentlySynced ? { running: 'Aan', off: 'Uit', fault: 'Storing', service: 'Onderhoud' }[technical.heater] : '';
        return {
          ...device, state, canSwitch,
          labelState: available ? (state === 'off' || state === 'standby' ? 'Uit' : 'Aan')
            : (device.heater && reportedHeater ? `${reportedHeater} · alleen uitlezen` : 'Offline')
        };
      });
  }

  function readDashboard() {
    const technical = technicalData();
    const live = window.MIJSERENITY_VRM_LIVE_ENERGY || {};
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
    if (document.hidden || $('appView').classList.contains('hidden') || $('dashboard').classList.contains('hidden')) return;
    const { technical, live, diagnosis, entities } = readDashboard();
    renderRows($('basisBatteries'), batteryRows(technical, live, diagnosis, entities), createReading, updateReading);
    renderRows($('basisTanks'), tankRows(technical, live), createReading, updateReading);
    renderRows($('basisControls'), deviceRows(technical, entities), createControl, updateControl);
  }

  async function setDevicePower(key) {
    if (!key || command || $('appView').classList.contains('hidden')) return;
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

  function populateMenu() {
    const menu = $('basisMenuLinks');
    const dialog = $('basisMenu');
    if (menu.childElementCount) return;
    for (const tab of document.querySelectorAll('#appView > .tabs > [data-target]')) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = tab.textContent.trim();
      if (tab.classList.contains('admin-only')) button.classList.add('admin-only');
      button.addEventListener('click', () => {
        dialog.close();
        tab.click();
      });
      menu.appendChild(button);
    }
    const extended = document.createElement('a');
    extended.className = 'basis-menu-link';
    extended.textContent = 'Uitgebreid dashboard';
    const url = new URL(location.href);
    url.searchParams.set('dashboard', 'uitgebreid');
    url.hash = 'dashboard';
    extended.href = url.href;
    menu.appendChild(extended);
    if ($('msKnrmHelp')) {
      const help = document.createElement('button');
      help.type = 'button';
      help.textContent = 'Bel voor hulp';
      help.addEventListener('click', () => {
        dialog.close();
        $('msKnrmHelp').showModal();
      });
      menu.appendChild(help);
    }
  }

  window.msSerenityBasisStart = () => {
    $('serenityBasis').hidden = false;
    $('basisMenuButton').addEventListener('click', () => {
      populateMenu();
      const admin = typeof isAppAdmin === 'function' && isAppAdmin();
      $('basisMenuLinks').querySelectorAll('.admin-only').forEach(button => { button.hidden = !admin; });
      $('basisMenu').showModal();
    });
    $('basisControls').addEventListener('click', event => {
      void setDevicePower(event.target.closest('button')?.dataset.device);
    });
    const observer = new MutationObserver(render);
    for (const id of ['appView', 'dashboard']) observer.observe($(id), { attributes: true, attributeFilter: ['class'] });
    ['mijnserenity-ha-state-updated', 'mijnserenity-ha-connection-closed', 'mijnserenity:live-core-ready', 'mijnserenity-vrm-energy-live-updated',
      'mijnserenity-vrm-diagnostics-updated', 'mijnserenity-victron-water-updated'].forEach(event => {
      window.addEventListener(event, render);
    });
    document.addEventListener('visibilitychange', render);
    setInterval(render, 4000);
    render();
    window.dispatchEvent(new CustomEvent('mijnserenity:dashboard-ready', { detail: { source: 'basisdashboard' } }));
  };
})();
