# homebridge-pifacedigital

Plugin [Homebridge](https://homebridge.io) qui expose les entrées et sorties d'une carte
[PiFace Digital](http://www.piface.org.uk/products/piface_digital/) (1 ou 2) branchée sur un
Raspberry Pi, pour les piloter depuis l'app Maison d'Apple.

- **Sorties** (0 à 7, les sorties 0 et 1 commandent les deux relais) : interrupteur, prise,
  lampe ou ventilateur. Option *auto-off* pour faire une impulsion (portail, gâche, sonnette...).
- **Entrées** (0 à 7, les entrées 0 à 3 sont aussi les 4 boutons de la carte) : capteur de
  contact (porte, fenêtre), de mouvement, de présence, de fuite d'eau, ou bouton avec appui
  simple, double et long, utilisable dans les automatisations.
- Jusqu'à 4 cartes sur le même port SPI (adresses 0 à 3 réglées par les cavaliers JP1/JP2).
- Configuration depuis l'interface web de Homebridge.
- Pilote SPI écrit en JavaScript : plus de script Python ni de bibliothèque `pifacedigitalio`.
- Au redémarrage de Homebridge, les sorties gardent leur état (pas de claquement des relais).

## Matériel et logiciels visés

| | Version |
|---|---|
| Raspberry Pi | 3, 4 ou 5 (Zero 2 W possible) |
| Système | Raspberry Pi OS récent (Trixie, 32 ou 64 bits ; Bookworm fonctionne aussi) |
| Homebridge | 2.x (1.8 et plus accepté) |
| Node.js | 22.12+, 24 ou 26 (installé avec Homebridge) |

## Installation

### 1. Activer le SPI

```sh
sudo raspi-config nonint do_spi 0
sudo reboot
```

Après redémarrage, `ls /dev/spidev0.*` doit afficher `/dev/spidev0.0` et `/dev/spidev0.1`.

### 2. Installer Homebridge

Suivre le guide officiel
[Install Homebridge on Raspberry Pi OS](https://github.com/homebridge/homebridge/wiki/Install-Homebridge-on-Raspbian)
(paquet `apt`, qui installe aussi Node.js et l'interface web sur le port 8581).

Le plugin utilise un module natif (`spi-device`) compilé à l'installation :

```sh
sudo apt install -y build-essential python3
```

Donner accès au SPI à l'utilisateur `homebridge` :

```sh
sudo usermod -aG spi,gpio homebridge
sudo hb-service restart
```

### 3. Installer le plugin

Tant que le plugin n'est pas publié sur npm, l'installer depuis la branche `dev` de GitHub :

```sh
sudo hb-shell
cd /var/lib/homebridge
npm install github:FlavienVernier/homebridge-pifacedigital#dev
exit
sudo hb-service restart
```

## Configuration

Depuis l'interface web : *Plugins* › *PiFace Digital* › *Paramètres*. Ou directement dans
`config.json` :

```json
{
  "platforms": [
    {
      "platform": "PifaceDigital",
      "name": "PiFace Digital",
      "outputs": [
        { "name": "Portail", "pin": 0, "type": "switch", "autoOff": 0.5 },
        { "name": "Arrosage", "pin": 1, "type": "outlet" },
        { "name": "Lumière garage", "pin": 2, "type": "lightbulb" }
      ],
      "inputs": [
        { "name": "Porte garage", "pin": 0, "type": "contact" },
        { "name": "Détecteur couloir", "pin": 4, "type": "motion" },
        { "name": "Bouton entrée", "pin": 3, "type": "button" }
      ]
    }
  ]
}
```

### Sorties (`outputs`)

| Champ | Défaut | Description |
|---|---|---|
| `name` | | Nom dans l'app Maison (obligatoire) |
| `pin` | | Numéro de sortie, 0 à 7 (obligatoire). 0 et 1 = relais |
| `board` | `0` | Adresse de la carte, 0 à 3 |
| `type` | `switch` | `switch`, `outlet`, `lightbulb` ou `fan` |
| `autoOff` | `0` | Coupe la sortie après ce délai en secondes (décimales acceptées). 0 = reste allumée |

### Entrées (`inputs`)

| Champ | Défaut | Description |
|---|---|---|
| `name` | | Nom dans l'app Maison (obligatoire) |
| `pin` | | Numéro d'entrée, 0 à 7 (obligatoire). 0 à 3 = boutons de la carte |
| `board` | `0` | Adresse de la carte, 0 à 3 |
| `type` | `contact` | `contact`, `motion`, `occupancy`, `leak` ou `button` |
| `invert` | `false` | Inverse l'état |
| `debounce` | `20` | Anti-rebond en millisecondes |

Une entrée est **active** quand elle est reliée à la masse (contact fermé, bouton appuyé).
Pour un capteur de contact, actif = « fermé ». Avec `invert`, c'est l'inverse.

Un bouton (`button`) envoie un appui simple, double (deux appuis en moins de 0,4 s) ou long
(maintenu plus d'1 s).

### Réglages avancés

| Champ | Défaut | Description |
|---|---|---|
| `pollInterval` | `50` | Intervalle de lecture des entrées, en ms (10 à 1000) |
| `spiBus` | `0` | Bus SPI (`/dev/spidev<bus>.x`) |
| `spiChipSelect` | `0` | Chip select (`/dev/spidevx.<cs>`), 0 sauf si la carte est câblée sur CE1 |
| `spiSpeedHz` | `1000000` | Fréquence SPI |

Les accessoires sont identifiés par carte + numéro de broche : on peut les renommer dans la
configuration sans perdre leur pièce ni les automatisations dans l'app Maison.

## Dépannage

- **`Unable to open /dev/spidev0.0`** : le SPI n'est pas activé, ou l'utilisateur `homebridge`
  n'est pas dans le groupe `spi` (voir l'étape 1 et 2, puis redémarrer Homebridge).
- **`No PiFace Digital found at hardware address N`** : la carte est mal enfoncée, ou ses
  cavaliers JP1/JP2 ne correspondent pas au champ `board`.
- **`Unable to load the "spi-device" module`** : le module natif n'a pas été compilé ;
  installer `build-essential` puis réinstaller le plugin.

## Développement

```sh
npm install
npm test
```

Les tests tournent sans Raspberry Pi : ils simulent la puce MCP23S17 de la carte.

Le code est organisé ainsi :

- `src/spi.js` : accès à `/dev/spidev*`
- `src/mcp23s17.js` : registres de la puce MCP23S17
- `src/piface-board.js` : une carte PiFace Digital (port A = sorties, port B = entrées)
- `src/piface-controller.js` : lecture périodique des entrées et anti-rebond
- `src/platform.js` et `src/accessories/` : intégration Homebridge / HomeKit

## Licence

MIT
