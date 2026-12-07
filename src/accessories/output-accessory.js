/**
 * A PiFace output (relay or open-collector output) exposed as a switch,
 * outlet, light bulb or fan. Optional auto-off turns it into a pulse
 * (gate opener, door strike, bell...).
 */
export class OutputAccessory {
  #timer = null;

  /**
   * @param {object} platform  the PifaceDigitalPlatform (log, api)
   * @param {object} accessory PlatformAccessory
   * @param {object} entry     normalised output config
   * @param {import('../piface-board.js').PifaceBoard} board
   */
  constructor(platform, accessory, entry, board) {
    const { Service, Characteristic } = platform.api.hap;
    this.platform = platform;
    this.log = platform.log;
    this.accessory = accessory;
    this.entry = entry;
    this.board = board;
    this.Characteristic = Characteristic;

    const types = {
      switch: Service.Switch,
      outlet: Service.Outlet,
      lightbulb: Service.Lightbulb,
      fan: Service.Fan,
    };
    const ServiceType = types[entry.type];

    // The type may have changed since the accessory was cached.
    for (const [type, OtherService] of Object.entries(types)) {
      const stale = type !== entry.type && accessory.getService(OtherService);
      if (stale) {
        accessory.removeService(stale);
      }
    }

    accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'PiFace')
      .setCharacteristic(Characteristic.Model, `PiFace Digital output (${entry.type})`)
      .setCharacteristic(Characteristic.SerialNumber, `board${entry.board}-out${entry.pin}`);

    this.service = accessory.getService(ServiceType) ?? accessory.addService(ServiceType, entry.name);
    this.service.setCharacteristic(Characteristic.Name, entry.name);
    this.service.getCharacteristic(Characteristic.On)
      .onGet(() => this.board.getOutput(entry.pin))
      .onSet((value) => this.set(Boolean(value)));
  }

  /** Called once the board is ready. */
  async init() {
    // An auto-off timer does not survive a restart: switch the output off.
    if (this.entry.autoOff > 0 && this.board.getOutput(this.entry.pin)) {
      this.log.info(`${this.entry.name}: was left on, switching it off (auto-off).`);
      await this.set(false).catch(() => {});
    }
    this.service.updateCharacteristic(this.Characteristic.On, this.board.getOutput(this.entry.pin));
  }

  async set(on) {
    clearTimeout(this.#timer);
    this.#timer = null;
    try {
      await this.board.setOutput(this.entry.pin, on);
    } catch (error) {
      this.log.error(`${this.entry.name}: unable to switch ${on ? 'on' : 'off'}: ${error.message}`);
      const { HapStatusError, HAPStatus } = this.platform.api.hap;
      throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    }
    this.log.info(`${this.entry.name}: ${on ? 'on' : 'off'}`);

    if (on && this.entry.autoOff > 0) {
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.set(false)
          .then(() => this.service.updateCharacteristic(this.Characteristic.On, false))
          .catch(() => {});
      }, this.entry.autoOff * 1000);
    }
  }

  dispose() {
    clearTimeout(this.#timer);
    this.#timer = null;
  }
}
