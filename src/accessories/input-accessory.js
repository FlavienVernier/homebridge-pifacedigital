/** Delay after a release during which a second press counts as a double press. */
export const DOUBLE_PRESS_MS = 400;
/** Hold time after which a press counts as a long press. */
export const LONG_PRESS_MS = 1000;

/**
 * A PiFace input exposed as a sensor (contact, motion, occupancy, leak) or as
 * a stateless button with single, double and long press.
 *
 * "Active" means the input is connected to ground (switch closed / button
 * pressed), after applying the optional `invert`.
 */
export class InputAccessory {
  #singleTimer = null;
  #longTimer = null;
  #consumed = false;

  /**
   * @param {object} platform  the PifaceDigitalPlatform (log, api)
   * @param {object} accessory PlatformAccessory
   * @param {object} entry     normalised input config
   * @param {() => boolean} readActive  returns the current debounced, non-inverted input state
   */
  constructor(platform, accessory, entry, readActive) {
    const { Service, Characteristic } = platform.api.hap;
    this.log = platform.log;
    this.accessory = accessory;
    this.entry = entry;
    this.Characteristic = Characteristic;
    this.readActive = () => readActive() !== entry.invert;

    const C = Characteristic;
    const kinds = {
      contact: {
        service: Service.ContactSensor,
        characteristic: C.ContactSensorState,
        value: (active) => (active ? C.ContactSensorState.CONTACT_DETECTED : C.ContactSensorState.CONTACT_NOT_DETECTED),
      },
      motion: {
        service: Service.MotionSensor,
        characteristic: C.MotionDetected,
        value: (active) => active,
      },
      occupancy: {
        service: Service.OccupancySensor,
        characteristic: C.OccupancyDetected,
        value: (active) => (active ? C.OccupancyDetected.OCCUPANCY_DETECTED : C.OccupancyDetected.OCCUPANCY_NOT_DETECTED),
      },
      leak: {
        service: Service.LeakSensor,
        characteristic: C.LeakDetected,
        value: (active) => (active ? C.LeakDetected.LEAK_DETECTED : C.LeakDetected.LEAK_NOT_DETECTED),
      },
      button: {
        service: Service.StatelessProgrammableSwitch,
        characteristic: C.ProgrammableSwitchEvent,
        value: null,
      },
    };
    this.kind = kinds[entry.type];

    for (const [type, other] of Object.entries(kinds)) {
      const stale = type !== entry.type && accessory.getService(other.service);
      if (stale) {
        accessory.removeService(stale);
      }
    }

    accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(C.Manufacturer, 'PiFace')
      .setCharacteristic(C.Model, `PiFace Digital input (${entry.type})`)
      .setCharacteristic(C.SerialNumber, `board${entry.board}-in${entry.pin}`);

    this.service = accessory.getService(this.kind.service) ?? accessory.addService(this.kind.service, entry.name);
    this.service.setCharacteristic(C.Name, entry.name);

    if (entry.type === 'button') {
      // A stateless switch has no value to read: HomeKit only receives events.
      this.service.getCharacteristic(C.ProgrammableSwitchEvent).onGet(() => null);
    } else {
      this.service.getCharacteristic(this.kind.characteristic)
        .onGet(() => this.kind.value(this.readActive()));
    }
  }

  /** Push the current state to HomeKit (sensors only). */
  init() {
    if (this.kind.value) {
      this.service.updateCharacteristic(this.kind.characteristic, this.kind.value(this.readActive()));
    }
  }

  /** Called by the platform when the (non-inverted) input changes. */
  onChange(rawActive) {
    const active = rawActive !== this.entry.invert;
    this.log.debug(`${this.entry.name}: ${active ? 'active' : 'inactive'}`);
    if (this.kind.value) {
      this.service.updateCharacteristic(this.kind.characteristic, this.kind.value(active));
    } else if (active) {
      this.#pressed();
    } else {
      this.#released();
    }
  }

  #emit(event, label) {
    this.log.info(`${this.entry.name}: ${label}`);
    this.service.getCharacteristic(this.Characteristic.ProgrammableSwitchEvent).sendEventNotification(event);
  }

  #pressed() {
    const E = this.Characteristic.ProgrammableSwitchEvent;
    if (this.#singleTimer) {
      clearTimeout(this.#singleTimer);
      this.#singleTimer = null;
      this.#consumed = true;
      this.#emit(E.DOUBLE_PRESS, 'double press');
      return;
    }
    this.#consumed = false;
    this.#longTimer = setTimeout(() => {
      this.#longTimer = null;
      this.#consumed = true;
      this.#emit(E.LONG_PRESS, 'long press');
    }, LONG_PRESS_MS);
  }

  #released() {
    const E = this.Characteristic.ProgrammableSwitchEvent;
    clearTimeout(this.#longTimer);
    this.#longTimer = null;
    if (this.#consumed) {
      this.#consumed = false;
      return;
    }
    this.#singleTimer = setTimeout(() => {
      this.#singleTimer = null;
      this.#emit(E.SINGLE_PRESS, 'single press');
    }, DOUBLE_PRESS_MS);
  }

  dispose() {
    clearTimeout(this.#singleTimer);
    clearTimeout(this.#longTimer);
  }
}
