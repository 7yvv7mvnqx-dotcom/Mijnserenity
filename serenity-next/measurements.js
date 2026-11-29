const knownTanks = [['water', 'Drinkwater'], ['fuel', 'Diesel'], ['waste', 'Vuilwater']];
const number = value => (typeof value === 'number' || (typeof value === 'string' && value.trim())) && Number.isFinite(Number(value)) ? Number(value) : null;
const time = value => Date.parse(value) || 0;
const measurement = (value, at) => ({ value: number(value), at: time(at) });
const newest = (...values) => values.filter(item => item?.value != null).sort((a, b) => b.at - a.at)[0] || measurement(null);
export const old = item => item.value != null && Date.now() - item.at > 6 * 60 * 1000;
export const quantity = (number, digits, unit) => number == null ? '—' : number.toLocaleString('nl-NL', {
  minimumFractionDigits: digits, maximumFractionDigits: digits
}) + unit;

export function ageLabel(item) {
  if (item.value == null) return 'Geen meting';
  if (!item.at) return 'Meettijd onbekend';
  const when = new Date(item.at).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  return (old(item) ? 'Verouderd · ' : 'Gemeten om ') + when;
}

export function batteries({ technical, victron, entities }) {
  const meter = (key, saved, id) => {
    const item = entities.get(id);
    return newest(
      measurement(victron?.battery?.[key], victron?.sampledAt),
      measurement(item?.state, item?.last_reported || item?.last_updated),
      measurement(technical[saved])
    );
  };
  const soc = meter('soc', 'houseSoc', 'sensor.vrm_state_of_charge');
  if (soc.value < 0 || soc.value > 100) soc.value = null;
  const volt = meter('voltage', 'houseVoltage', 'sensor.vrm_voltage');
  const power = meter('power', 'housePower', 'sensor.vrm_battery_power');
  const volts = volt.value == null ? 'Geen spanningsmeting'
    : quantity(volt.value, 2, ' V') + (old(volt) ? ' (' + ageLabel(volt).toLowerCase() + ')' : '');
  const watts = power.value == null ? 'Geen vermogensmeting'
    : quantity(Math.abs(power.value), 0, ' W') + (power.value ? (power.value > 0 ? ' laden' : ' ontladen') : '')
      + (old(power) ? ' (' + ageLabel(power).toLowerCase() + ')' : '');
  const thrusters = [...entities.values()].filter(item => item.entity_id.startsWith('sensor.')
    && item.attributes?.unit_of_measurement === 'V'
    && /hekschroef|stern[_ -]*thruster/i.test(item.entity_id + ' ' + item.attributes?.friendly_name)
    && number(item.state) != null);
  const thruster = thrusters.length === 1 ? thrusters[0] : null;
  return [
    { id: 'soc', name: 'Huishoudaccu’s', reading: soc, digits: 0, unit: '%', featured: true, detail: volts + ' · ' + watts },
    { id: 'starter', name: 'Startaccu’s', reading: meter('starterVoltage', 'startVoltage'), digits: 2, unit: ' V' },
    { id: 'thruster', name: 'Hekschroefaccu', reading: newest(
      measurement(victron?.battery?.thrusterVoltage, victron?.sampledAt),
      measurement(thruster?.state, thruster?.last_reported || thruster?.last_updated),
      measurement(technical.thrusterVoltage)
    ), digits: 2, unit: ' V' }
  ];
}

function tankReading(tank, at) {
  const reading = measurement(tank?.levelPct, at);
  if (reading.value < 0 || reading.value > 100 || (tank?.status != null && Number(tank.status) !== 0)) reading.value = null;
  const capacity = number(tank?.capacityLiters);
  const remaining = number(tank?.remainingLiters);
  if (reading.value != null && capacity > 0) {
    reading.liters = remaining != null && remaining >= 0 && remaining <= capacity ? remaining : capacity * reading.value / 100;
  }
  return reading;
}

export function tanks({ technical, victron }) {
  const seen = new Set();
  const row = (name, reading) => ({
    name, reading, bar: true, digits: 0, unit: '%',
    detail: reading.liters == null ? '' : quantity(reading.liters, 0, ' L')
  });
  const rows = knownTanks.map(([key, name]) => {
    const live = victron?.tanks?.[key];
    const cloud = technical.victronTanks?.[key];
    for (const item of [live, cloud]) if (item?.instance != null) seen.add(String(item.instance));
    const stored = measurement(technical[key + 'Pct']);
    if (stored.value < 0 || stored.value > 100) stored.value = null;
    return row(name, newest(tankReading(live, victron?.sampledAt), tankReading(cloud, technical.victronTankSampledAt), stored));
  });
  for (const item of victron?.tanks?.all || []) {
    if (item.instance == null || seen.has(String(item.instance))) continue;
    seen.add(String(item.instance));
    rows.push(row(item.name || item.fluidName || 'Tank', tankReading(item, victron.sampledAt)));
  }
  return rows;
}

export function controls({ technical, heater }) {
  const config = technical.entertainment || {};
  const result = new Map([[heater, 'Verwarming']]);
  if (!config.enabled) return result;
  for (const item of [...(config.hue?.lights || []), ...(config.players || [])]) {
    if (item.entityId && !result.has(item.entityId)) result.set(item.entityId, item.name || item.entityId);
  }
  const appleTv = config.appleTv?.mediaEntity || config.appleTv?.remoteEntity;
  if (appleTv && !result.has(appleTv)) result.set(appleTv, config.appleTv.name || 'Apple TV');
  const ring = config.ring?.motionSwitchEntity;
  if (ring && !result.has(ring)) result.set(ring, 'Ring-bewegingsdetectie');
  return result;
}

export function example() {
  const heater = 'climate.nordkapp_heater';
  return {
    heater,
    technical: { entertainment: { enabled: true, hue: { lights: [{ entityId: 'light.salon', name: 'Salonlicht' }] } } },
    entities: new Map([
      [heater, { entity_id: heater, state: 'off', attributes: { hvac_modes: ['heat','off'] } }],
      ['light.salon', { entity_id: 'light.salon', state: 'on' }]
    ]),
    victron: {
      sampledAt: new Date().toISOString(),
      battery: { soc: 78, voltage: 13.28, current: -9.5, power: -126, starterVoltage: 12.66 },
      solar: { power: 146, pvVoltage: 21.4, chargeCurrent: 10.6 },
      ac: { shoreConnected: false, inputVoltage: 0, inputPower: 0, outputPower: 180, dcPower: -200 },
      tanks: {
        water: { levelPct: 62, capacityLiters: 300, remainingLiters: 186 },
        fuel: { levelPct: 54 },
        waste: { levelPct: 18 }
      }
    }
  };
}

export function victronReadings(data) {
  const { victron, technical, entities } = data;
  const at = victron?.sampledAt;
  const battery = victron?.battery;
  const solar = victron?.solar;
  const ac = victron?.ac;
  const row = (id, name, value, digits, unit, recordedAt = at) => ({
    id, name, reading: measurement(value, recordedAt), digits, unit
  });
  const batteryRow = (id, name, field, stored, entityId, digits, unit) => {
    const entity = entities.get(entityId);
    const result = row(id, name, battery?.[field], digits, unit);
    result.reading = newest(result.reading,
      measurement(entity?.state, entity?.last_reported || entity?.last_updated),
      measurement(technical[stored]));
    return result;
  };
  const [soc, starter, thruster] = batteries(data);
  const chargerPower = ac?.shoreConnected === true && ac.dcPower != null ? Math.max(0, ac.dcPower) : null;
  return {
    groups: [
      { name: 'Accu’s', gauge: 'soc', rows: [
        { ...soc, name: 'Huishoudaccu · lading' },
        batteryRow('house-voltage', 'Huishoudaccu · spanning', 'voltage', 'houseVoltage', 'sensor.vrm_voltage', 2, ' V'),
        batteryRow('house-power', 'Huishoudaccu · vermogen', 'power', 'housePower', 'sensor.vrm_battery_power', 0, ' W'),
        batteryRow('house-current', 'Huishoudaccu · stroom', 'current', 'houseCurrent', 'sensor.vrm_current', 1, ' A'),
        starter, thruster
      ] },
      { name: 'Zonnepanelen', gauge: 'solar-power', rows: [
        row('solar-power', 'Vermogen gemeten MPPT', solar?.power, 0, ' W'),
        row('solar-voltage', 'Paneelspanning', solar?.pvVoltage, 1, ' V'),
        row('solar-current', 'Laadstroom', solar?.chargeCurrent, 1, ' A')
      ] },
      { name: 'MultiPlus en walstroom', gauge: 'ac-load', rows: [
        row('ac-load', '230 V-verbruik', ac?.outputPower, 0, ' W'),
        row('ac-voltage', 'Walspanning', ac?.inputVoltage, 0, ' V'),
        row('ac-input', 'Afname walstroom', ac?.inputPower, 0, ' W'),
        row('ac-charge', 'Laadvermogen MultiPlus', chargerPower, 0, ' W')
      ] }
    ],
    shore: typeof ac?.shoreConnected === 'boolean' ? { connected: ac.shoreConnected, reading: measurement(1, at) } : null
  };
}
