import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import * as hap from '@homebridge/hap-nodejs';

import { PifaceDigitalPlatform } from '../src/platform.js';
import { PLATFORM_NAME, PLUGIN_NAME } from '../src/settings.js';
import { DOUBLE_PRESS_MS, LONG_PRESS_MS } from '../src/accessories/input-accessory.js';
import { FakeSpi, recordingLog } from './fake-spi.js';

/** Just enough of Homebridge's PlatformAccessory for the plugin. */
class FakePlatformAccessory {
  constructor(displayName, uuid) {
    this.displayName = displayName;
    this.UUID = uuid;
    this.context = {};
    this._associatedHAPAccessory = new hap.Accessory(displayName, uuid);
  }

  getService(type) {
    return this._associatedHAPAccessory.getService(type);
  }

  addService(...args) {
    return this._associatedHAPAccessory.addService(...args);
  }

  removeService(service) {
    this._associatedHAPAccessory.removeService(service);
  }
}

class FakeApi extends EventEmitter {
  hap = hap;
  platformAccessory = FakePlatformAccessory;
  registered = [];
  unregistered = [];
  updated = [];

  registerPlatformAccessories(plugin, platform, accessories) {
    assert.equal(plugin, PLUGIN_NAME);
    assert.equal(platform, PLATFORM_NAME);
    this.registered.push(...accessories);
  }

  unregisterPlatformAccessories(plugin, platform, accessories) {
    this.unregistered.push(...accessories);
  }

  updatePlatformAccessories(accessories) {
    this.updated.push(...accessories);
  }
}

const { Service, Characteristic } = hap;

async function start(config, { spi = new FakeSpi([0]), cached = [] } = {}) {
  const api = new FakeApi();
  const log = recordingLog();
  PifaceDigitalPlatform.openTransport = async () => spi;
  const platform = new PifaceDigitalPlatform(log, { platform: PLATFORM_NAME, ...config }, api);
  cached.forEach((acc) => platform.configureAccessory(acc));
  api.emit('didFinishLaunching');
  await platform.ready;
  return { api, log, platform, spi };
}

const byName = (accessories, name) => accessories.find((a) => a.displayName === name);

describe('PifaceDigitalPlatform', () => {
  let platform;

  afterEach(async () => {
    await platform?.shutdown();
    platform = undefined;
    mock.timers.reset();
  });

  it('creates one accessory per input and output', async () => {
    const ctx = await start({
      outputs: [{ name: 'Gate', pin: 0, autoOff: 1 }, { name: 'Lamp', pin: 2, type: 'lightbulb' }],
      inputs: [{ name: 'Door', pin: 0 }, { name: 'Bell', pin: 1, type: 'button' }],
    });
    platform = ctx.platform;
    assert.deepEqual(ctx.api.registered.map((a) => a.displayName), ['Gate', 'Lamp', 'Door', 'Bell']);
    assert.ok(byName(ctx.api.registered, 'Gate').getService(Service.Switch));
    assert.ok(byName(ctx.api.registered, 'Lamp').getService(Service.Lightbulb));
    assert.ok(byName(ctx.api.registered, 'Door').getService(Service.ContactSensor));
    assert.ok(byName(ctx.api.registered, 'Bell').getService(Service.StatelessProgrammableSwitch));
    const info = byName(ctx.api.registered, 'Lamp').getService(Service.AccessoryInformation);
    assert.equal(info.getCharacteristic(Characteristic.SerialNumber).value, 'board0-out2');
  });

  it('switches an output from HomeKit', async () => {
    const ctx = await start({ outputs: [{ name: 'Lamp', pin: 2, type: 'lightbulb' }] });
    platform = ctx.platform;
    const on = byName(ctx.api.registered, 'Lamp').getService(Service.Lightbulb).getCharacteristic(Characteristic.On);
    await on.handleSetRequest(true);
    assert.equal(ctx.spi.output(0, 2), true);
    assert.equal(await on.handleGetRequest(), true);
    await on.handleSetRequest(false);
    assert.equal(ctx.spi.output(0, 2), false);
  });

  it('reports an SPI error to HomeKit instead of crashing', async () => {
    const ctx = await start({ outputs: [{ name: 'Lamp', pin: 2 }] });
    platform = ctx.platform;
    const on = byName(ctx.api.registered, 'Lamp').getService(Service.Switch).getCharacteristic(Characteristic.On);
    ctx.spi.failNext = 1;
    await assert.rejects(on.handleSetRequest(true), (status) => status === hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  });

  it('turns an output off after the auto-off delay', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const ctx = await start({ outputs: [{ name: 'Gate', pin: 0, autoOff: 0.5 }] });
    platform = ctx.platform;
    const on = byName(ctx.api.registered, 'Gate').getService(Service.Switch).getCharacteristic(Characteristic.On);
    await on.handleSetRequest(true);
    assert.equal(ctx.spi.output(0, 0), true);
    mock.timers.tick(499);
    await Promise.resolve();
    assert.equal(ctx.spi.output(0, 0), true);
    mock.timers.tick(1);
    await new Promise(setImmediate);
    assert.equal(ctx.spi.output(0, 0), false);
    assert.equal(on.value, false);
  });

  it('switches off a pulse output that was left on before a restart', async () => {
    const spi = new FakeSpi([0]);
    spi.chip(0).registers[0x14] = 0b11; // OLATA: outputs 0 and 1 on
    const ctx = await start({ outputs: [{ name: 'Gate', pin: 0, autoOff: 1 }, { name: 'Pump', pin: 1 }] }, { spi });
    platform = ctx.platform;
    assert.equal(spi.output(0, 0), false);
    assert.equal(spi.output(0, 1), true, 'a normal output keeps its state');
  });

  it('updates sensors when an input changes, honouring invert', async () => {
    const ctx = await start({
      inputs: [
        { name: 'Door', pin: 0, debounce: 0 },
        { name: 'Motion', pin: 1, type: 'motion', invert: true, debounce: 0 },
      ],
    });
    platform = ctx.platform;
    const door = byName(ctx.api.registered, 'Door').getService(Service.ContactSensor).getCharacteristic(Characteristic.ContactSensorState);
    const motion = byName(ctx.api.registered, 'Motion').getService(Service.MotionSensor).getCharacteristic(Characteristic.MotionDetected);
    assert.equal(door.value, Characteristic.ContactSensorState.CONTACT_NOT_DETECTED);
    assert.equal(motion.value, true, 'inverted input open = motion');

    ctx.spi.setInput(0, 0, true);
    ctx.spi.setInput(0, 1, true);
    await ctx.platform.controller.poll();
    assert.equal(door.value, Characteristic.ContactSensorState.CONTACT_DETECTED);
    assert.equal(motion.value, false);
    assert.equal(await door.handleGetRequest(), Characteristic.ContactSensorState.CONTACT_DETECTED);
  });

  describe('button', () => {
    let ctx;
    let events;

    beforeEach(async () => {
      mock.timers.enable({ apis: ['setTimeout'] });
      ctx = await start({ inputs: [{ name: 'Bell', pin: 3, type: 'button', debounce: 0 }] });
      platform = ctx.platform;
      events = [];
      const service = byName(ctx.api.registered, 'Bell').getService(Service.StatelessProgrammableSwitch);
      service.getCharacteristic(Characteristic.ProgrammableSwitchEvent).on('change', ({ newValue }) => events.push(newValue));
    });

    const press = async (down) => {
      ctx.spi.setInput(0, 3, down);
      await ctx.platform.controller.poll();
    };
    const E = Characteristic.ProgrammableSwitchEvent;

    it('single press', async () => {
      await press(true);
      await press(false);
      assert.deepEqual(events, []);
      mock.timers.tick(DOUBLE_PRESS_MS);
      assert.deepEqual(events, [E.SINGLE_PRESS]);
    });

    it('double press', async () => {
      await press(true);
      await press(false);
      mock.timers.tick(DOUBLE_PRESS_MS / 2);
      await press(true);
      await press(false);
      mock.timers.tick(DOUBLE_PRESS_MS * 2);
      assert.deepEqual(events, [E.DOUBLE_PRESS]);
    });

    it('long press', async () => {
      await press(true);
      mock.timers.tick(LONG_PRESS_MS);
      await press(false);
      mock.timers.tick(DOUBLE_PRESS_MS * 2);
      assert.deepEqual(events, [E.LONG_PRESS]);
    });
  });

  it('reuses cached accessories, changes their type and removes stale ones', async () => {
    const first = await start({
      outputs: [{ name: 'Lamp', pin: 2 }],
      inputs: [{ name: 'Old', pin: 5 }],
    });
    await first.platform.shutdown();
    const cached = first.api.registered;

    const ctx = await start({ outputs: [{ name: 'Renamed lamp', pin: 2, type: 'outlet' }] }, { cached });
    platform = ctx.platform;
    assert.deepEqual(ctx.api.registered, []);
    assert.deepEqual(ctx.api.unregistered.map((a) => a.displayName), ['Old']);
    const lamp = ctx.api.updated[0];
    assert.equal(lamp.displayName, 'Renamed lamp');
    assert.equal(lamp.getService(Service.Switch), undefined);
    assert.ok(lamp.getService(Service.Outlet));
  });

  it('keeps cached accessories when SPI cannot be opened', async () => {
    const first = await start({ outputs: [{ name: 'Lamp', pin: 2 }] });
    await first.platform.shutdown();

    const api = new FakeApi();
    const log = recordingLog();
    PifaceDigitalPlatform.openTransport = async () => { throw new Error('no /dev/spidev0.0'); };
    platform = new PifaceDigitalPlatform(log, { outputs: [{ name: 'Lamp', pin: 2 }] }, api);
    first.api.registered.forEach((acc) => platform.configureAccessory(acc));
    api.emit('didFinishLaunching');
    await platform.ready;
    assert.deepEqual(api.unregistered, []);
    assert.match(log.lines.join('\n'), /setup failed: no \/dev\/spidev0.0/);
  });

  it('skips the accessories of a missing board', async () => {
    const ctx = await start({ outputs: [{ name: 'A', pin: 0 }, { name: 'B', pin: 0, board: 1 }] });
    platform = ctx.platform;
    assert.deepEqual(ctx.api.registered.map((a) => a.displayName), ['A']);
    assert.match(ctx.log.lines.join('\n'), /B: skipped, board 1 is not available/);
  });
});
