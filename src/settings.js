/** Name of the npm package (must match package.json). */
export const PLUGIN_NAME = 'homebridge-pifacedigital';

/** Name of the platform, used as "platform" in the Homebridge config. */
export const PLATFORM_NAME = 'PifaceDigital';

/** Number of boards that can share one SPI chip select (MCP23S17 hardware address 0..3). */
export const MAX_BOARDS = 4;

/** Number of inputs and outputs on a PiFace Digital board. */
export const PINS_PER_PORT = 8;
