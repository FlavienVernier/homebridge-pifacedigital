import { IOCON, Mcp23s17, REGISTER } from './mcp23s17.js';
import { PINS_PER_PORT } from './settings.js';

/** IOCON value used by the official pifacedigitalio library: hardware addressing on, rest default. */
const IOCON_VALUE = IOCON.HAEN;

export class BoardNotFoundError extends Error {
  constructor(address, found) {
    super(
      `No PiFace Digital found at hardware address ${address} `
      + `(IOCON read back 0x${found.toString(16).padStart(2, '0')}, expected 0x${IOCON_VALUE.toString(16).padStart(2, '0')}). `
      + 'Check the board is seated correctly, its JP1/JP2 jumpers, and the SPI chip select.',
    );
    this.name = 'BoardNotFoundError';
    this.address = address;
  }
}

function checkPin(pin) {
  if (!Number.isInteger(pin) || pin < 0 || pin >= PINS_PER_PORT) {
    throw new RangeError(`Invalid PiFace pin: ${pin} (expected 0..${PINS_PER_PORT - 1})`);
  }
}

/**
 * One PiFace Digital board.
 * Outputs are on port A (open collector, relays on outputs 0 and 1).
 * Inputs are on port B, pulled up and active low: a closed switch reads as 1 here.
 */
export class PifaceBoard {
  #latch = 0;

  /**
   * @param {{transfer(buf: Buffer): Promise<Buffer>}} transport
   * @param {number} address hardware address 0..3
   * @param {import('./mcp23s17.js').SerialQueue} [queue]
   */
  constructor(transport, address, queue) {
    this.address = address;
    this.chip = new Mcp23s17(transport, address, queue);
  }

  /**
   * Enable hardware addressing on every chip sharing the chip select. Until
   * HAEN is set, all MCP23S17 answer to address 0, so this must run once
   * before the boards are initialised.
   */
  static async enableHardwareAddressing(transport, queue) {
    await new Mcp23s17(transport, 0, queue).writeRegister(REGISTER.IOCON, IOCON_VALUE);
  }

  /**
   * Configure the board. Output states are kept as they are, so a Homebridge
   * restart does not switch a relay off.
   */
  async init() {
    await this.chip.writeRegister(REGISTER.IOCON, IOCON_VALUE);
    const iocon = await this.chip.readRegister(REGISTER.IOCON);
    if (iocon !== IOCON_VALUE) {
      throw new BoardNotFoundError(this.address, iocon);
    }
    await this.chip.writeRegister(REGISTER.IODIRA, 0x00); // port A: outputs
    await this.chip.writeRegister(REGISTER.IODIRB, 0xff); // port B: inputs
    await this.chip.writeRegister(REGISTER.GPPUB, 0xff); // pull-ups on inputs
    await this.chip.writeRegister(REGISTER.GPINTENB, 0x00); // no interrupts, we poll
    this.#latch = await this.chip.readRegister(REGISTER.OLATA);
  }

  /** Bit mask of the inputs, 1 = input active (connected to ground). */
  async readInputs() {
    const raw = await this.chip.readRegister(REGISTER.GPIOB);
    return ~raw & 0xff;
  }

  /** Bit mask of the outputs as last written. */
  get outputs() {
    return this.#latch;
  }

  getOutput(pin) {
    checkPin(pin);
    return (this.#latch >> pin & 1) === 1;
  }

  async setOutput(pin, on) {
    checkPin(pin);
    const mask = 1 << pin;
    this.#latch = on ? this.#latch | mask : this.#latch & ~mask;
    await this.chip.writeRegister(REGISTER.GPIOA, this.#latch);
  }
}
