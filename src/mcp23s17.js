/**
 * Minimal driver for the Microchip MCP23S17 SPI port expander used on the
 * PiFace Digital (port A = outputs, port B = inputs).
 *
 * Register addresses assume IOCON.BANK = 0 (the power-on default).
 */

export const REGISTER = Object.freeze({
  IODIRA: 0x00,
  IODIRB: 0x01,
  IPOLA: 0x02,
  IPOLB: 0x03,
  GPINTENA: 0x04,
  GPINTENB: 0x05,
  DEFVALA: 0x06,
  DEFVALB: 0x07,
  INTCONA: 0x08,
  INTCONB: 0x09,
  IOCON: 0x0a,
  GPPUA: 0x0c,
  GPPUB: 0x0d,
  INTFA: 0x0e,
  INTFB: 0x0f,
  INTCAPA: 0x10,
  INTCAPB: 0x11,
  GPIOA: 0x12,
  GPIOB: 0x13,
  OLATA: 0x14,
  OLATB: 0x15,
});

/** IOCON bits. */
export const IOCON = Object.freeze({
  BANK: 0x80,
  MIRROR: 0x40,
  SEQOP: 0x20,
  DISSLW: 0x10,
  HAEN: 0x08,
  ODR: 0x04,
  INTPOL: 0x02,
});

const WRITE_OPCODE = 0x40;
const READ_OPCODE = 0x41;

/**
 * Serialises asynchronous operations so that SPI transfers never overlap.
 * One queue is shared by every chip on the same transport.
 */
export class SerialQueue {
  #tail = Promise.resolve();

  run(task) {
    const result = this.#tail.then(task);
    // Keep the queue alive even when a task fails.
    this.#tail = result.catch(() => {});
    return result;
  }
}

export class Mcp23s17 {
  /**
   * @param {{transfer(buf: Buffer): Promise<Buffer>}} transport
   * @param {number} hardwareAddress 0..7 (PiFace Digital uses 0..3, set by jumpers JP1/JP2)
   * @param {SerialQueue} [queue]
   */
  constructor(transport, hardwareAddress = 0, queue = new SerialQueue()) {
    if (!Number.isInteger(hardwareAddress) || hardwareAddress < 0 || hardwareAddress > 7) {
      throw new RangeError(`Invalid MCP23S17 hardware address: ${hardwareAddress}`);
    }
    this.transport = transport;
    this.hardwareAddress = hardwareAddress;
    this.queue = queue;
  }

  async readRegister(register) {
    const opcode = READ_OPCODE | (this.hardwareAddress << 1);
    const rx = await this.queue.run(() => this.transport.transfer(Buffer.from([opcode, register, 0x00])));
    return rx[2];
  }

  async writeRegister(register, value) {
    const opcode = WRITE_OPCODE | (this.hardwareAddress << 1);
    await this.queue.run(() => this.transport.transfer(Buffer.from([opcode, register, value & 0xff])));
  }
}
