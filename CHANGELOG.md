# Changelog

## 2.0.0 (en cours, branche `dev`)

Réécriture complète.

- Plugin de type *platform* (un seul bloc de configuration pour toutes les entrées/sorties),
  compatible Homebridge 2.x et 1.8+, Node.js 22+.
- Interface de configuration dans Homebridge UI (`config.schema.json`).
- Pilote SPI du MCP23S17 en JavaScript (`spi-device`) : le script Python
  `PifaceDigital.py`, `pifacedigitalio` et le service systemd ne sont plus nécessaires.
- Sorties : interrupteur, prise, lampe, ventilateur ; auto-off en secondes.
- Entrées : contact, mouvement, présence, fuite, bouton (simple, double, long) ; inversion et anti-rebond.
- Plusieurs cartes (adresses 0 à 3).
- Les erreurs SPI ne font plus planter Homebridge.
- Corrige la logique on/off inversée et les autres bugs de la version 1.

## 1.0.0 (2017)

Version d'origine : plugin *accessory* qui appelle un script Python.
