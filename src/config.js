import { MAX_BOARDS, PINS_PER_PORT } from './settings.js';

export const OUTPUT_TYPES = Object.freeze(['switch', 'outlet', 'lightbulb', 'fan']);
export const INPUT_TYPES = Object.freeze(['contact', 'motion', 'occupancy', 'leak', 'button']);

export const DEFAULTS = Object.freeze({
  spiBus: 0,
  spiChipSelect: 0,
  spiSpeedHz: 1_000_000,
  pollInterval: 50,
  debounce: 20,
});

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

function intOr(value, fallback, min, max, label, problems) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const n = Number(value);
  if (!isInt(n, min, max)) {
    problems.push(`${label}: ${JSON.stringify(value)} is not an integer between ${min} and ${max}, using ${fallback}.`);
    return fallback;
  }
  return n;
}

function checkEntry(raw, kind, index, types, defaultType, problems) {
  const label = `${kind} #${index + 1}${raw?.name ? ` "${raw.name}"` : ''}`;
  if (typeof raw !== 'object' || raw === null) {
    problems.push(`${label}: ignored, not an object.`);
    return null;
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) {
    problems.push(`${label}: ignored, "name" is missing.`);
    return null;
  }
  const pin = Number(raw.pin);
  if (!isInt(pin, 0, PINS_PER_PORT - 1)) {
    problems.push(`${label}: ignored, "pin" must be 0..${PINS_PER_PORT - 1}.`);
    return null;
  }
  const board = raw.board === undefined || raw.board === '' ? 0 : Number(raw.board);
  if (!isInt(board, 0, MAX_BOARDS - 1)) {
    problems.push(`${label}: ignored, "board" must be 0..${MAX_BOARDS - 1}.`);
    return null;
  }
  const type = raw.type ?? defaultType;
  if (!types.includes(type)) {
    problems.push(`${label}: ignored, "type" must be one of ${types.join(', ')}.`);
    return null;
  }
  return { label, name, pin, board, type };
}

/**
 * Validate the platform config from config.json.
 * Never throws: invalid entries are dropped and described in `problems`.
 */
export function normalizeConfig(raw = {}) {
  const problems = [];
  const outputs = [];
  const inputs = [];
  const used = new Set();

  const rawOutputs = Array.isArray(raw.outputs) ? raw.outputs : [];
  const rawInputs = Array.isArray(raw.inputs) ? raw.inputs : [];

  rawOutputs.forEach((entry, index) => {
    const base = checkEntry(entry, 'Output', index, OUTPUT_TYPES, 'switch', problems);
    if (!base) {
      return;
    }
    const key = `${base.board}:out:${base.pin}`;
    if (used.has(key)) {
      problems.push(`${base.label}: ignored, output ${base.pin} of board ${base.board} is already used.`);
      return;
    }
    let autoOff = 0;
    if (entry.autoOff !== undefined && entry.autoOff !== null && entry.autoOff !== '') {
      autoOff = Number(entry.autoOff);
      if (!Number.isFinite(autoOff) || autoOff < 0 || autoOff > 86_400) {
        problems.push(`${base.label}: "autoOff" must be 0..86400 seconds, auto-off disabled.`);
        autoOff = 0;
      }
    }
    used.add(key);
    outputs.push({ name: base.name, board: base.board, pin: base.pin, type: base.type, autoOff });
  });

  rawInputs.forEach((entry, index) => {
    const base = checkEntry(entry, 'Input', index, INPUT_TYPES, 'contact', problems);
    if (!base) {
      return;
    }
    const key = `${base.board}:in:${base.pin}`;
    if (used.has(key)) {
      problems.push(`${base.label}: ignored, input ${base.pin} of board ${base.board} is already used.`);
      return;
    }
    used.add(key);
    inputs.push({
      name: base.name,
      board: base.board,
      pin: base.pin,
      type: base.type,
      invert: entry.invert === true,
      debounce: intOr(entry.debounce, DEFAULTS.debounce, 0, 5000, `${base.label} debounce`, problems),
    });
  });

  return {
    config: {
      name: typeof raw.name === 'string' && raw.name ? raw.name : 'PiFace Digital',
      spiBus: intOr(raw.spiBus, DEFAULTS.spiBus, 0, 6, 'spiBus', problems),
      spiChipSelect: intOr(raw.spiChipSelect, DEFAULTS.spiChipSelect, 0, 1, 'spiChipSelect', problems),
      spiSpeedHz: intOr(raw.spiSpeedHz, DEFAULTS.spiSpeedHz, 10_000, 10_000_000, 'spiSpeedHz', problems),
      pollInterval: intOr(raw.pollInterval, DEFAULTS.pollInterval, 10, 1000, 'pollInterval', problems),
      outputs,
      inputs,
    },
    problems,
  };
}
