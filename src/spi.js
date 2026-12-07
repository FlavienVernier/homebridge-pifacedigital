/**
 * Thin promise wrapper around the `spi-device` native module.
 *
 * Every transport exposes the same interface, so the rest of the plugin can be
 * tested with a fake one:
 *   transfer(Buffer) -> Promise<Buffer>   full-duplex transfer, same length
 *   close() -> Promise<void>
 */

/**
 * Open /dev/spidev<bus>.<device>.
 *
 * @param {object} options
 * @param {number} options.bus      SPI bus number (0 on every Raspberry Pi)
 * @param {number} options.device   chip select (0 for CE0, 1 for CE1)
 * @param {number} options.speedHz  clock speed
 */
export async function openSpi({ bus, device, speedHz }) {
  let spi;
  try {
    // spi-device is CommonJS: the module object is on `default`.
    spi = (await import('spi-device')).default;
  } catch (error) {
    throw new Error(
      `Unable to load the "spi-device" module (${error.message}). `
      + 'Reinstall the plugin on the Raspberry Pi so that it is compiled for this system.',
      { cause: error },
    );
  }

  const handle = await new Promise((resolve, reject) => {
    const dev = spi.open(bus, device, { mode: spi.MODE0, maxSpeedHz: speedHz }, (error) => {
      if (error) {
        reject(new Error(
          `Unable to open /dev/spidev${bus}.${device} (${error.message}). `
          + 'Check that SPI is enabled (sudo raspi-config nonint do_spi 0) '
          + 'and that the homebridge user is in the "spi" group.',
          { cause: error },
        ));
      } else {
        resolve(dev);
      }
    });
  });

  return {
    path: `/dev/spidev${bus}.${device}`,

    transfer(sendBuffer) {
      const receiveBuffer = Buffer.alloc(sendBuffer.length);
      const message = [{ sendBuffer, receiveBuffer, byteLength: sendBuffer.length, speedHz }];
      return new Promise((resolve, reject) => {
        handle.transfer(message, (error) => (error ? reject(error) : resolve(receiveBuffer)));
      });
    },

    close() {
      return new Promise((resolve) => handle.close(() => resolve()));
    },
  };
}
