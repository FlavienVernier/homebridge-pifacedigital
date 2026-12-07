import { InputAccessory } from './accessories/input-accessory.js';
import { OutputAccessory } from './accessories/output-accessory.js';
import { normalizeConfig } from './config.js';
import { PifaceController } from './piface-controller.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import { openSpi } from './spi.js';

/**
 * Dynamic platform: one HomeKit accessory per configured input or output.
 * Accessories are keyed by board + pin, so renaming one in the config keeps
 * its HomeKit room and automations.
 */
export class PifaceDigitalPlatform {
  /** Replaced in tests by a fake SPI transport. */
  static openTransport = openSpi;

  /** @type {Map<string, object>} uuid -> cached PlatformAccessory */
  cached = new Map();
  /** @type {(OutputAccessory|InputAccessory)[]} */
  handlers = [];
  controller = null;

  constructor(log, rawConfig, api) {
    this.log = log;
    this.api = api;

    const { config, problems } = normalizeConfig(rawConfig ?? {});
    this.config = config;
    for (const problem of problems) {
      this.log.warn(problem);
    }

    // Resolved once setup is finished; lets tests wait for it.
    this.ready = new Promise((resolve) => {
      api.on('didFinishLaunching', () => {
        this.setup()
          .catch((error) => this.log.error(`PiFace Digital setup failed: ${error.message}`))
          .finally(resolve);
      });
    });
    api.on('shutdown', () => this.shutdown());
  }

  /** Called by Homebridge for each accessory restored from its cache. */
  configureAccessory(accessory) {
    this.cached.set(accessory.UUID, accessory);
  }

  uuidFor(board, kind, pin) {
    return this.api.hap.uuid.generate(`${PLATFORM_NAME}:${board}:${kind}:${pin}`);
  }

  async setup() {
    const { outputs, inputs } = this.config;
    const entries = [
      ...outputs.map((entry) => ({ ...entry, kind: 'output' })),
      ...inputs.map((entry) => ({ ...entry, kind: 'input' })),
    ];
    const wanted = new Set(entries.map((e) => this.uuidFor(e.board, e.kind, e.pin)));

    // Accessories removed from the config.
    const stale = [...this.cached.values()].filter((acc) => !wanted.has(acc.UUID));
    if (stale.length > 0) {
      this.log.info(`Removing ${stale.length} accessory(ies) no longer in the config.`);
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      stale.forEach((acc) => this.cached.delete(acc.UUID));
    }

    if (entries.length === 0) {
      this.log.warn('No input or output configured.');
      return;
    }

    const { spiBus, spiChipSelect, spiSpeedHz, pollInterval } = this.config;
    // If SPI or a board is unavailable we stop here and keep the cached
    // accessories, so HomeKit rooms and automations survive until it is fixed.
    const transport = await PifaceDigitalPlatform.openTransport({ bus: spiBus, device: spiChipSelect, speedHz: spiSpeedHz });
    const addresses = [...new Set(entries.map((e) => e.board))].sort();
    this.controller = new PifaceController({ transport, addresses, pollInterval, log: this.log });
    const failedBoards = new Set(await this.controller.init());

    const created = [];
    const updated = [];
    const inputHandlers = new Map();

    for (const entry of entries) {
      if (failedBoards.has(entry.board)) {
        this.log.warn(`${entry.name}: skipped, board ${entry.board} is not available.`);
        continue;
      }
      const uuid = this.uuidFor(entry.board, entry.kind, entry.pin);
      let accessory = this.cached.get(uuid);
      if (accessory) {
        accessory.displayName = entry.name;
        updated.push(accessory);
      } else {
        accessory = new this.api.platformAccessory(entry.name, uuid);
        created.push(accessory);
        this.cached.set(uuid, accessory);
      }
      accessory.context = { board: entry.board, kind: entry.kind, pin: entry.pin };

      const board = this.controller.board(entry.board);
      if (entry.kind === 'output') {
        const handler = new OutputAccessory(this, accessory, entry, board);
        await handler.init();
        this.handlers.push(handler);
      } else {
        const handler = new InputAccessory(this, accessory, entry, () => this.controller.getInput(entry.board, entry.pin));
        this.controller.setDebounce(entry.board, entry.pin, entry.debounce);
        handler.init();
        inputHandlers.set(`${entry.board}:${entry.pin}`, handler);
        this.handlers.push(handler);
      }
    }

    if (created.length > 0) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, created);
    }
    if (updated.length > 0) {
      this.api.updatePlatformAccessories(updated);
    }

    this.controller.on('input', (address, pin, active) => {
      inputHandlers.get(`${address}:${pin}`)?.onChange(active);
    });
    this.controller.start();
    this.log.info(`PiFace Digital: ${outputs.length} output(s), ${inputs.length} input(s), polling every ${pollInterval} ms.`);
  }

  async shutdown() {
    this.handlers.forEach((handler) => handler.dispose());
    await this.controller?.stop();
  }
}
