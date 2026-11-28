import { useLocales } from 'expo-localization';

/** Every string the user reads or hears. French is typed against English, so neither can miss a key. */
const en = {
  tabs: {
    conversations: 'Conversations',
    device: 'Device',
    settings: 'Settings',
  },
  conversations: {
    empty: 'No Conversations yet',
    emptyHint: 'Your Conversations will appear here once the Device captures speech.',
  },
  device: {
    checking: 'Checking Bluetooth…',
    accessTitle: 'Bluetooth',
    accessExplanation:
      'The app uses Bluetooth to find your Device and talk to it. Android will now ask you to allow Nearby devices.',
    accessContinue: 'Continue',
    accessBlocked: 'Bluetooth access is blocked. Allow Nearby devices for this app in the phone settings.',
    openSettings: 'Open settings',
    bluetoothOff: 'Bluetooth is off. Turn it on to find your Device.',
    bluetoothUnsupported: 'This phone has no Bluetooth Low Energy, which the Device needs.',
    find: 'Find my Device',
    searching: 'Searching…',
    found: 'Devices found',
    unnamed: 'Unnamed Device',
    pair: 'Pair',
    pairLabel: (name: string) => `Pair ${name}`,
    connection: {
      disconnected: 'Disconnected',
      connecting: 'Connecting…',
      connected: 'Connected',
    },
    battery: (percent: number) => `Battery ${percent}%`,
    batteryUnknown: 'Battery level unknown',
    problem: {
      scanFailed: 'The search could not start. Try again in a moment.',
      noDeviceFound:
        'No Device found. Check that it is on and close by. If the official Omi app is connected to it, force-stop that app or remove the Device from it: the Device talks to one phone at a time.',
      connectionFailed:
        'Could not connect. Check that the Device is on, close by, and not connected to another phone.',
    },
  },
  settings: {
    version: (version: string) => `Version ${version}`,
  },
};

export type Strings = typeof en;

// French typography: a no-break space ( ) before the colon and the percent sign.
const fr: Strings = {
  tabs: {
    conversations: 'Conversations',
    device: 'Appareil',
    settings: 'Paramètres',
  },
  conversations: {
    empty: 'Aucune conversation pour l’instant',
    emptyHint: 'Vos conversations apparaîtront ici dès que l’appareil captera de la parole.',
  },
  device: {
    checking: 'Vérification du Bluetooth…',
    accessTitle: 'Bluetooth',
    accessExplanation:
      'L’application utilise le Bluetooth pour trouver votre appareil et dialoguer avec lui. Android va vous demander d’autoriser les appareils à proximité.',
    accessContinue: 'Continuer',
    accessBlocked:
      'L’accès au Bluetooth est bloqué. Autorisez les appareils à proximité pour cette application dans les paramètres du téléphone.',
    openSettings: 'Ouvrir les paramètres',
    bluetoothOff: 'Le Bluetooth est désactivé. Activez-le pour trouver votre appareil.',
    bluetoothUnsupported: 'Ce téléphone n’a pas le Bluetooth basse consommation dont l’appareil a besoin.',
    find: 'Trouver mon appareil',
    searching: 'Recherche…',
    found: 'Appareils trouvés',
    unnamed: 'Appareil sans nom',
    pair: 'Associer',
    pairLabel: (name: string) => `Associer ${name}`,
    connection: {
      disconnected: 'Déconnecté',
      connecting: 'Connexion…',
      connected: 'Connecté',
    },
    battery: (percent: number) => `Batterie ${percent} %`,
    batteryUnknown: 'Niveau de batterie inconnu',
    problem: {
      scanFailed: 'La recherche n’a pas pu démarrer. Réessayez dans un instant.',
      noDeviceFound:
        'Aucun appareil trouvé. Vérifiez qu’il est allumé et à proximité. Si l’application Omi officielle y est connectée, forcez son arrêt ou supprimez l’appareil de cette application : l’appareil ne dialogue qu’avec un téléphone à la fois.',
      connectionFailed:
        'Connexion impossible. Vérifiez que l’appareil est allumé, à proximité, et qu’il n’est connecté à aucun autre téléphone.',
    },
  },
  settings: {
    version: (version: string) => `Version ${version}`,
  },
};

/** The strings in the phone's language: French for French, English otherwise. */
export function useStrings(): Strings {
  const [locale] = useLocales();
  return locale?.languageCode === 'fr' ? fr : en;
}
