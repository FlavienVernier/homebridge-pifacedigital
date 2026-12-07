import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Mcp23s17, REGISTER, SerialQueue } from '../src/mcp23s17.js';
import { BoardNotFoundError, PifaceBoard } from '../src/piface-board.js';
import { PifaceController } from '../src/piface-controller.js';
import { FakeSpi, recordingLog, silentLog } from './fake-spi.js';

describe('Mcp23s17', () => {
  it('sends the read and write opcodes with the hardware address', async () => {
    const spi = new FakeSpi([0]);
    const chip = new Mcp23s17(spi, 3);
    await chip.writeRegister(REGISTER.GPIOA, 0x1ff);
    await chip.readRegister(REGISTER.GPIOB);
    assert.deepEqual(spi.transfers, [[0x46, 0x12, 0xff], [0x47, 0x13, 0x00]]);
  });

  it('rejects an invalid hardware address', () => {
    assert.throws(() => new Mcp23s17(new FakeSpi(), 8), RangeError);
  });

  it('runs queued transfers one after the other, even after a failure', async () => {
    const queue = new SerialQueue();
    const order = [];
    const slow = queue.run(async () => {
      await new Promise((r) => setTimeout(r, 10));
      order.push('slow');
      throw new Error('boom');
    });
    const fast = queue.run(async () => order.push('fast'));
    await assert.rejects(slow, /boom/);
    await fast;
    assert.deepEqual(order, ['slow', 'fast']);
  });
});

describe('PifaceBoard', () => {
  it('configures the board like pifacedigitalio does', async () => {
    const spi = new FakeSpi([0]);
    await PifaceBoard.enableHardwareAddressing(spi);
    const board = new PifaceBoard(spi, 0);
    await board.init();
    const regs = spi.chip(0).registers;
    assert.equal(regs[REGISTER.IOCON], 0x08);
    assert.equal(regs[REGISTER.IODIRA], 0x00);
    assert.equal(regs[REGISTER.IODIRB], 0xff);
    assert.equal(regs[REGISTER.GPPUB], 0xff);
  });

  it('keeps the outputs as they were (no relay click on restart)', async () => {
    const spi = new FakeSpi([0]);
    spi.chip(0).registers[REGISTER.OLATA] = 0b101;
    const board = new PifaceBoard(spi, 0);
    await board.init();
    assert.equal(board.getOutput(0), true);
    assert.equal(board.getOutput(1), false);
    assert.equal(board.getOutput(2), true);
  });

  it('switches outputs independently', async () => {
    const spi = new FakeSpi([0]);
    const board = new PifaceBoard(spi, 0);
    await board.init();
    await board.setOutput(1, true);
    await board.setOutput(7, true);
    await board.setOutput(1, false);
    assert.equal(spi.chip(0).registers[REGISTER.OLATA], 0b1000_0000);
    await assert.rejects(board.setOutput(8, true), RangeError);
  });

  it('reads inputs as active when connected to ground', async () => {
    const spi = new FakeSpi([0]);
    const board = new PifaceBoard(spi, 0);
    await board.init();
    spi.setInput(0, 2, true);
    assert.equal(await board.readInputs(), 0b100);
  });

  it('reports a missing board', async () => {
    const spi = new FakeSpi([0]);
    await PifaceBoard.enableHardwareAddressing(spi);
    await assert.rejects(new PifaceBoard(spi, 2).init(), BoardNotFoundError);
  });

  it('addresses several boards on the same chip select', async () => {
    const spi = new FakeSpi([0, 1]);
    await PifaceBoard.enableHardwareAddressing(spi);
    const b0 = new PifaceBoard(spi, 0);
    const b1 = new PifaceBoard(spi, 1);
    await b0.init();
    await b1.init();
    await b1.setOutput(3, true);
    assert.equal(spi.output(0, 3), false);
    assert.equal(spi.output(1, 3), true);
  });
});

describe('PifaceController', () => {
  async function setup({ present = [0], addresses = [0], log = silentLog } = {}) {
    const spi = new FakeSpi(present);
    let now = 0;
    const controller = new PifaceController({ transport: spi, addresses, pollInterval: 10, log, now: () => now });
    const failed = await controller.init();
    const events = [];
    controller.on('input', (...args) => events.push(args));
    return { spi, controller, failed, events, tick: (ms) => { now += ms; } };
  }

  it('emits input changes without debounce', async () => {
    const { spi, controller, events } = await setup();
    spi.setInput(0, 4, true);
    await controller.poll();
    spi.setInput(0, 4, false);
    await controller.poll();
    assert.deepEqual(events, [[0, 4, true], [0, 4, false]]);
  });

  it('reads the initial state without emitting', async () => {
    const spi = new FakeSpi([0]);
    spi.setInput(0, 1, true);
    const controller = new PifaceController({ transport: spi, addresses: [0], pollInterval: 10, log: silentLog });
    await controller.init();
    assert.equal(controller.getInput(0, 1), true);
    assert.equal(controller.getInput(0, 0), false);
  });

  it('ignores bounces shorter than the debounce delay', async () => {
    const { spi, controller, events, tick } = await setup();
    controller.setDebounce(0, 0, 30);
    spi.setInput(0, 0, true);
    await controller.poll(); // change seen at t=0
    tick(10);
    spi.setInput(0, 0, false);
    await controller.poll(); // bounced back: forgotten
    tick(10);
    spi.setInput(0, 0, true);
    await controller.poll(); // seen again at t=20
    tick(20);
    await controller.poll(); // only 20 ms stable
    assert.deepEqual(events, []);
    tick(10);
    await controller.poll(); // 30 ms stable
    assert.deepEqual(events, [[0, 0, true]]);
    assert.equal(controller.getInput(0, 0), true);
  });

  it('drops boards that do not answer and keeps the others', async () => {
    const log = recordingLog();
    const { failed, controller } = await setup({ present: [0], addresses: [0, 1], log });
    assert.deepEqual(failed, [1]);
    assert.deepEqual([...controller.boards.keys()], [0]);
    assert.match(log.lines.join('\n'), /No PiFace Digital found at hardware address 1/);
  });

  it('logs SPI failures once and recovers', async () => {
    const log = recordingLog();
    const { spi, controller, events } = await setup({ log });
    spi.failNext = 3;
    await controller.poll();
    await controller.poll();
    await controller.poll();
    spi.setInput(0, 5, true);
    await controller.poll();
    assert.equal(log.lines.filter((l) => l.startsWith('error')).length, 1);
    assert.ok(log.lines.some((l) => /restored/.test(l)));
    assert.deepEqual(events, [[0, 5, true]]);
  });

  it('polls on a timer and closes the transport on stop', async () => {
    const { spi, controller, events } = await setup();
    controller.start();
    spi.setInput(0, 6, true);
    await new Promise((r) => setTimeout(r, 50));
    await controller.stop();
    assert.deepEqual(events, [[0, 6, true]]);
    assert.equal(spi.closed, true);
  });
});
