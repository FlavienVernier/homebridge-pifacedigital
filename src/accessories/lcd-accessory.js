import { TEXTS } from '../texts.js';

/** HSV (h 0..360, s 0..100, v 0..100) to RGB 0..255. */
export function hsvToRgb(h, s, v) {
  const S = s / 100;
  const V = v / 100;
  const k = (n) => (n + h / 60) % 6;
  const f = (n) => V - V * S * Math.max(0, Math.min(k(n), 4 - k(n), 1));
  return [f(5), f(3), f(1)].map((x) => Math.round(x * 255));
}

/**
 * The Grove LCD RGB Backlight.
 *
 * HomeKit has no "display" accessory, so:
 *  - the backlight is a colour light in Apple Home (on/off, brightness, colour);
 *  - the screen shows the state of the other accessories, one per page:
 *    name on the first line, state on the second. Pages rotate every
 *    `rotate` seconds, and a page is shown immediately when its accessory
 *    changes.
 */
export class LcdAccessory {
  #timer = null;
  #page = 0;
  /** @type {{name: string, statusText(t: object): string}[]} */
  #pages = [];

  /**
   * @param {object} platform  the GrovePiPlatform (log, api)
   * @param {object} accessory PlatformAccessory
   * @param {object} entry     normalised lcd config
   * @param {import('../lcd.js').RgbLcd} lcd
   */
  constructor(platform, accessory, entry, lcd) {
    const { Service, Characteristic } = platform.api.hap;
    const C = Characteristic;
    this.platform = platform;
    this.log = platform.log;
    this.accessory = accessory;
    this.entry = entry;
    this.lcd = lcd;
    this.t = TEXTS[entry.language] ?? TEXTS.fr;
    this.Characteristic = C;

    const saved = accessory.context.saved ?? {};
    this.state = {
      on: saved.on !== false,
      brightness: Number.isFinite(saved.brightness) ? saved.brightness : 100,
      hue: Number.isFinite(saved.hue) ? saved.hue : 0,
      saturation: Number.isFinite(saved.saturation) ? saved.saturation : 0,
    };

    accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(C.Manufacturer, 'Seeed')
      .setCharacteristic(C.Model, 'Grove LCD RGB Backlight')
      .setCharacteristic(C.SerialNumber, 'I2C-0x3E');

    this.service = accessory.getService(Service.Lightbulb) ?? accessory.addService(Service.Lightbulb, entry.name);
    this.service.setCharacteristic(C.Name, entry.name);
    const bind = (characteristic, key, cast) => this.service.getCharacteristic(characteristic)
      .onGet(() => this.state[key])
      .onSet((value) => this.update({ [key]: cast(value) }));
    bind(C.On, 'on', Boolean);
    bind(C.Brightness, 'brightness', Number);
    bind(C.Hue, 'hue', Number);
    bind(C.Saturation, 'saturation', Number);
  }

  /** Accessories to show, in order. */
  setPages(pages) {
    this.#pages = pages;
    this.#page = 0;
  }

  async init() {
    for (const [characteristic, key] of [['On', 'on'], ['Brightness', 'brightness'], ['Hue', 'hue'], ['Saturation', 'saturation']]) {
      this.service.updateCharacteristic(this.Characteristic[characteristic], this.state[key]);
    }
    await this.#applyBacklight();
    await this.render();
    this.#restartRotation();
  }

  async #applyBacklight() {
    const { on, hue, saturation, brightness } = this.state;
    const [r, g, b] = on ? hsvToRgb(hue, saturation, brightness) : [0, 0, 0];
    await this.lcd.setColor(r, g, b);
    await this.lcd.setDisplay(on);
  }

  async update(changes) {
    Object.assign(this.state, changes);
    this.accessory.context.saved = { ...this.state };
    try {
      await this.#applyBacklight();
    } catch (error) {
      this.log.error(`${this.entry.name}: unable to update the backlight: ${error.message}`);
      const { HapStatusError, HAPStatus } = this.platform.api.hap;
      throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    }
  }

  /** Show the current page. */
  async render() {
    let lines;
    if (this.#pages.length === 0) {
      lines = [this.entry.title, this.t.noAccessory];
    } else {
      const page = this.#pages[this.#page % this.#pages.length];
      lines = [page.name, page.statusText(this.t)];
    }
    try {
      await this.lcd.setText(...lines);
    } catch (error) {
      this.log.debug(`${this.entry.name}: ${error.message}`);
    }
  }

  /** Called when an accessory changes: show its page now. */
  show(page) {
    const index = this.#pages.indexOf(page);
    if (index < 0) {
      return Promise.resolve();
    }
    this.#page = index;
    this.#restartRotation();
    return this.render();
  }

  #restartRotation() {
    clearInterval(this.#timer);
    this.#timer = null;
    if (this.entry.rotate > 0 && this.#pages.length > 1) {
      this.#timer = setInterval(() => {
        this.#page = (this.#page + 1) % this.#pages.length;
        this.render();
      }, this.entry.rotate * 1000);
      this.#timer.unref?.();
    }
  }

  dispose() {
    clearInterval(this.#timer);
    this.#timer = null;
  }
}
