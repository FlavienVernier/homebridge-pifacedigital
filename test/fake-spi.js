/**
 * Emulates one or more MCP23S17 chips on a single SPI chip select, the way
 * PiFace Digital boards are wired. Only what the plugin uses is modelled:
 * register read/write, hardware addressing (HAEN), and port B inputs.
 */
const IOCON = 0x0a;
const GPIOA = 0x12;
const GPIOB = 0x13;
const OLATA = 0x14;
const HAEN = 0x08;

class FakeChip {
  constructor() {
    this.registers = new Uint8Array(0x16);
    this.registers[0x00] = 0xff; // IODIRA reset value
    this.registers[0x01] = 0xff; // IODIRB reset value
    this.pins = 0xff; // port B pins, pulled up: nothing pressed
  }

  read(register) {
    if (register === GPIOB) {
      return this.pins;
    }
    if (register === GPIOA) {
      return this.registers[OLATA];
    }
    return this.registers[register];
  }

  write(register, value) {
    if (register === GPIOA || register === OLATA) {
      this.registers[OLATA] = value;
      return;
    }
    this.registers[register] = value;
  }
}

export class FakeSpi {
  /** @param {number[]} present hardware addresses of the boards plugged in */
  constructor(present = [0]) {
    this.chips = new Map(present.map((address) => [address, new FakeChip()]));
    this.transfers = [];
    this.closed = false;
    this.failNext = 0;
  }

  chip(address) {
    return this.chips.get(address);
  }

  /** Simulate a switch on an input: active = connected to ground. */
  setInput(address, pin, active) {
    const chip = this.chip(address);
    chip.pins = active ? chip.pins & ~(1 << pin) : chip.pins | (1 << pin);
  }

  output(address, pin) {
    return (this.chip(address).registers[OLATA] >> pin & 1) === 1;
  }

  async transfer(buffer) {
    this.transfers.push([...buffer]);
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('simulated SPI failure');
    }
    const [opcode, register, value] = buffer;
    const address = (opcode >> 1) & 0x07;
    const isRead = (opcode & 1) === 1;
    const rx = Buffer.alloc(buffer.length, 0xff); // floating bus when nobody answers

    for (const [chipAddress, chip] of this.chips) {
      const haen = (chip.registers[IOCON] & HAEN) !== 0;
      if (haen ? chipAddress !== address : address !== 0) {
        continue;
      }
      if (isRead) {
        rx[2] = chip.read(register);
      } else {
        chip.write(register, value);
      }
    }
    return rx;
  }

  async close() {
    this.closed = true;
  }
}

export const silentLog = Object.assign(() => {}, {
  info() {},
  warn() {},
  error() {},
  debug() {},
  success() {},
});

/** Logger that records messages, for assertions. */
export function recordingLog() {
  const lines = [];
  const make = (level) => (message) => lines.push(`${level}: ${message}`);
  return Object.assign(make('log'), {
    lines,
    info: make('info'),
    warn: make('warn'),
    error: make('error'),
    debug: make('debug'),
    success: make('success'),
  });
}
