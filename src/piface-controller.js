import { EventEmitter } from 'node:events';

import { PifaceBoard } from './piface-board.js';
import { SerialQueue } from './mcp23s17.js';
import { PINS_PER_PORT } from './settings.js';

/**
 * Owns every board on one SPI chip select, polls their inputs and emits
 * debounced changes:
 *
 *   'input'  (address, pin, active: boolean)
 *   'error'  is never emitted: polling errors go to the logger.
 */
export class PifaceController extends EventEmitter {
  #timer = null;
  #running = false;
  #failing = false;
  /** address -> stable input mask */
  #stable = new Map();
  /** `${address}:${pin}` -> { value, since } */
  #pending = new Map();
  /** `${address}:${pin}` -> debounce in ms */
  #debounce = new Map();

  /**
   * @param {object} options
   * @param {{transfer(buf: Buffer): Promise<Buffer>, close?(): Promise<void>}} options.transport
   * @param {number[]} options.addresses     hardware addresses of the boards to use
   * @param {number}   options.pollInterval  ms between two input reads
   * @param {{info: Function, warn: Function, error: Function, debug: Function}} options.log
   * @param {() => number} [options.now]     clock, for tests
   */
  constructor({ transport, addresses, pollInterval, log, now = () => Date.now() }) {
    super();
    this.transport = transport;
    this.pollInterval = pollInterval;
    this.log = log;
    this.now = now;
    this.queue = new SerialQueue();
    /** @type {Map<number, PifaceBoard>} */
    this.boards = new Map(addresses.map((address) => [address, new PifaceBoard(transport, address, this.queue)]));
  }

  /** Ignore input changes shorter than `ms` on this pin. */
  setDebounce(address, pin, ms) {
    this.#debounce.set(`${address}:${pin}`, ms);
  }

  board(address) {
    const board = this.boards.get(address);
    if (!board) {
      throw new Error(`PiFace Digital board ${address} is not configured`);
    }
    return board;
  }

  /** Current debounced state of an input. */
  getInput(address, pin) {
    return ((this.#stable.get(address) ?? 0) >> pin & 1) === 1;
  }

  /**
   * Initialise the boards. Boards that do not answer are dropped and
   * reported in the returned list instead of aborting the whole plugin.
   */
  async init() {
    await PifaceBoard.enableHardwareAddressing(this.transport, this.queue);
    const failed = [];
    for (const [address, board] of this.boards) {
      try {
        await board.init();
        this.#stable.set(address, await board.readInputs());
        this.log.info(`PiFace Digital ${address} ready (outputs 0b${board.outputs.toString(2).padStart(8, '0')}).`);
      } catch (error) {
        this.log.error(error.message);
        this.boards.delete(address);
        failed.push(address);
      }
    }
    return failed;
  }

  start() {
    if (this.#running) {
      return;
    }
    this.#running = true;
    this.#schedule();
  }

  async stop() {
    this.#running = false;
    clearTimeout(this.#timer);
    this.#timer = null;
    await this.transport.close?.();
  }

  #schedule() {
    if (!this.#running) {
      return;
    }
    this.#timer = setTimeout(async () => {
      await this.poll();
      this.#schedule();
    }, this.pollInterval);
    this.#timer.unref?.();
  }

  /** Read every board once and emit changes. Public for tests. */
  async poll() {
    try {
      for (const [address, board] of this.boards) {
        this.#update(address, await board.readInputs());
      }
      if (this.#failing) {
        this.log.info('PiFace Digital: SPI communication restored.');
        this.#failing = false;
      }
    } catch (error) {
      if (!this.#failing) {
        this.log.error(`PiFace Digital: unable to read inputs: ${error.message}`);
        this.#failing = true;
      }
    }
  }

  #update(address, raw) {
    const now = this.now();
    let stable = this.#stable.get(address) ?? 0;
    for (let pin = 0; pin < PINS_PER_PORT; pin++) {
      const key = `${address}:${pin}`;
      const value = raw >> pin & 1;
      if (value === (stable >> pin & 1)) {
        this.#pending.delete(key);
        continue;
      }
      const debounce = this.#debounce.get(key) ?? 0;
      const pending = this.#pending.get(key);
      if (debounce > 0) {
        if (!pending || pending.value !== value) {
          this.#pending.set(key, { value, since: now });
          continue;
        }
        if (now - pending.since < debounce) {
          continue;
        }
      }
      this.#pending.delete(key);
      stable ^= 1 << pin;
      this.#stable.set(address, stable);
      this.emit('input', address, pin, value === 1);
    }
  }
}
