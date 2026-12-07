import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DEFAULTS, normalizeConfig } from '../src/config.js';

describe('normalizeConfig', () => {
  it('applies defaults', () => {
    const { config, problems } = normalizeConfig({
      outputs: [{ name: 'Relay', pin: 0 }],
      inputs: [{ name: 'Door', pin: 3 }],
    });
    assert.deepEqual(problems, []);
    assert.deepEqual(config.outputs, [{ name: 'Relay', board: 0, pin: 0, type: 'switch', autoOff: 0 }]);
    assert.deepEqual(config.inputs, [{ name: 'Door', board: 0, pin: 3, type: 'contact', invert: false, debounce: DEFAULTS.debounce }]);
    assert.equal(config.pollInterval, DEFAULTS.pollInterval);
    assert.equal(config.spiChipSelect, 0);
  });

  it('accepts an empty config', () => {
    const { config, problems } = normalizeConfig(undefined);
    assert.deepEqual(problems, []);
    assert.deepEqual(config.outputs, []);
    assert.deepEqual(config.inputs, []);
  });

  it('drops invalid entries and explains why', () => {
    const { config, problems } = normalizeConfig({
      outputs: [
        { name: 'Ok', pin: 1, autoOff: 0.5, type: 'outlet' },
        { pin: 2 },
        { name: 'Bad pin', pin: 8 },
        { name: 'Bad board', pin: 1, board: 4 },
        { name: 'Bad type', pin: 3, type: 'garage' },
        { name: 'Duplicate', pin: 1 },
        { name: 'Bad delay', pin: 4, autoOff: -1 },
      ],
      inputs: [
        { name: 'Same pin as an output is fine', pin: 1 },
        { name: 'Bad debounce', pin: 2, debounce: 'x' },
      ],
      pollInterval: 1,
    });
    assert.deepEqual(config.outputs.map((o) => o.name), ['Ok', 'Bad delay']);
    assert.equal(config.outputs[0].autoOff, 0.5);
    assert.equal(config.outputs[1].autoOff, 0);
    assert.deepEqual(config.inputs.map((i) => [i.name, i.debounce]), [
      ['Same pin as an output is fine', 20],
      ['Bad debounce', 20],
    ]);
    assert.equal(config.pollInterval, DEFAULTS.pollInterval);
    const text = problems.join('\n');
    for (const pattern of [/"name" is missing/, /"pin" must be 0..7/, /"board" must be 0..3/, /"type" must be one of/, /already used/, /auto-off disabled/, /debounce/, /pollInterval/]) {
      assert.match(text, pattern);
    }
  });

  it('accepts numbers given as strings', () => {
    const { config } = normalizeConfig({ outputs: [{ name: 'A', pin: '2', board: '1' }] });
    assert.deepEqual(config.outputs[0], { name: 'A', board: 1, pin: 2, type: 'switch', autoOff: 0 });
  });
});
