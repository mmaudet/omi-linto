import { getLocales, useLocales } from 'expo-localization';
import { useMemo } from 'react';

type TimeUnit = 'hour' | 'minute' | 'second';

/**
 * A duration in whole hours, minutes and seconds, leaving out the parts that are zero, such as "2 min 5 s".
 * `unitName` names the unit of one part; a no-break space keeps each number with its unit.
 */
function formatDuration(ms: number, unitName: (value: number, unit: TimeUnit) => string): string {
  const total = Math.floor(ms / 1000);
  const parts: [number, TimeUnit][] = [
    [Math.floor(total / 3600), 'hour'],
    [Math.floor((total % 3600) / 60), 'minute'],
    [total % 60, 'second'],
  ];
  const shown = parts.filter(([value]) => value > 0);
  const kept: [number, TimeUnit][] = shown.length > 0 ? shown : [[0, 'second']];
  return kept.map(([value, unit]) => `${value} ${unitName(value, unit)}`).join(' ');
}

/** About how much audio the Device lost, as the user reads it: to the nearest second, and a second at least. */
export function roundedLoss(ms: number): number {
  return Math.max(1000, Math.round(ms / 1000) * 1000);
}

/** A position in audio as players show it, such as "1:05" or "1:02:05". */
function formatClock(ms: number): string {
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

const SYMBOLS: Record<TimeUnit, string> = { hour: 'h', minute: 'min', second: 's' };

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
    state: {
      inProgress: 'In progress',
      pending: 'Pending',
      transcribed: 'Transcribed',
      failed: 'Not transcribed',
    },
    durationAndState: (length: string, state: string) => `${length} · ${state}`,
    durationAndStateLabel: (length: string, state: string) => `${length}, ${state}`,
    call: (details: string) => `Call · ${details}`,
    callLabel: (details: string) => `Call, ${details}`,
    approximate: (dateTime: string) => `${dateTime} (approximate time)`,
    close: 'Close',
    closeLabel: 'Close the Conversation in progress',
    openLabel: (startedAt: string, durationAndState: string) => `${startedAt}, ${durationAndState}`,
    openHint: 'Opens the Conversation and its audio',
  },
  conversation: {
    title: 'Conversation',
    missing: 'This Conversation no longer exists.',
    audioOnceClosed: 'Its audio can be played once the Conversation is closed.',
    noAudio: 'This Conversation has no audio.',
    callExplanation:
      'A Call holds only what the Device heard during the phone call, usually your side of it, since no app can record the call itself.',
    approximateExplanation:
      'Its times are estimates: the Device recorded some of its audio while its clock was not set, or wrong in a way the phone could not correct.',
    transcript: 'Transcript',
    transcriptPending: 'Its Transcript will appear here once LinTO has transcribed it.',
    transcriptNeedsToken: 'Enter your LinTO token in Settings to have it transcribed.',
    transcriptFailed: 'This Conversation could not be transcribed.',
    transcriptEmpty: 'LinTO found no speech in this Conversation.',
    transcriptUnreadable: 'The app could not read the Transcript.',
    speaker: (number: number) => `Speaker ${number}`,
    segment: (speaker: string, start: string, end: string) => `${speaker} · ${start} – ${end}`,
    segmentLabel: (speaker: string, start: string, end: string, text: string) =>
      `${speaker}, from ${start} to ${end}: ${text}`,
  },
  player: {
    play: 'Play',
    pause: 'Pause',
    back: 'Back 10 seconds',
    forward: 'Forward 10 seconds',
    position: 'Position',
    time: (elapsed: string, total: string) => `${elapsed} / ${total}`,
    timeLabel: (elapsed: string, total: string) => `${elapsed} of ${total}`,
  },
  duration: {
    short: (ms: number) => formatDuration(ms, (_, unit) => SYMBOLS[unit]),
    long: (ms: number) => formatDuration(ms, (value, unit) => (value === 1 ? unit : `${unit}s`)),
    clock: formatClock,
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
    retrieving: 'Retrieving Offline recordings…',
    retrieved: (percent: number) => `${percent}% received`,
    caughtUp: 'All Offline recordings retrieved',
    notReady: 'The Device is not ready to send its Offline recordings',
    notReadyHint: 'If this lasts more than a minute, switch the Device off and on again.',
    lostAudio: (duration: string) => `About ${duration} of audio lost`,
    lostAudioExplanation: (dateTime: string) =>
      `Found on ${dateTime}. The Device’s memory was full, so it overwrote audio the phone had not received yet. Bring the Device back near the phone more often to keep it all.`,
    notificationsTitle: 'Notifications',
    notificationsExplanation:
      'A persistent notification shows whether the app is capturing, even while it is closed, and others tell you when the Device battery runs low or when the Device lost audio. Android will now ask you to allow notifications.',
    notificationsBlocked: 'Notifications are blocked. Allow them for this app in the phone settings.',
    associationTitle: 'Let Android restart Capture',
    associationExplanation:
      'If the app stops, Android can start it again as soon as your Device comes back in range, and Capture resumes. Android will now look for the Device: it disconnects for a few seconds and keeps what it hears meanwhile.',
    associationContinue: 'Continue',
    associationSearching: 'Android is looking for your Device…',
    associationNotNow: 'Not now',
    problem: {
      scanFailed: 'The search could not start. Try again in a moment.',
      noDeviceFound:
        'No Device found. Check that it is on and close by. If the official Omi app is connected to it, force-stop that app or remove the Device from it: the Device talks to one phone at a time.',
      connectionFailed:
        'Could not connect. Check that the Device is on, close by, and not connected to another phone.',
    },
  },
  pause: {
    pause: 'Pause',
    resume: 'Resume',
    paused: 'Paused',
    explanation: 'The phone keeps nothing. The Device’s microphone is turned down, not off.',
    micNotTurnedDown: 'The phone keeps nothing. The Device’s microphone could not be turned down.',
    /** What the screen reader says as the user Pauses, or resumes. */
    pausedAnnouncement: 'Paused. The phone keeps nothing.',
    resumedAnnouncement: 'Capture resumes.',
    deviceButton:
      'A double tap on the Device’s button also Pauses or resumes. A single tap closes the Conversation in progress.',
  },
  /**
   * The persistent notification of the service that keeps Capture going while the app is closed. During a Pause, it
   * says what the Pause card says, with the same button.
   */
  capture: {
    channel: 'Capture',
    connected: { title: 'Capturing', text: 'The Device is connected.' },
    disconnected: { title: 'Device disconnected', text: 'Capture resumes as soon as the Device is back.' },
  },
  notices: {
    channel: 'Device alerts',
    batteryLow: (percent: number) => ({
      title: 'Device battery low',
      text: `${percent}% left. Charge the Device to keep capturing.`,
    }),
    audioLost: (duration: string) => ({
      title: 'Audio lost',
      text: `The Device’s memory was full, so it overwrote about ${duration} of audio the phone had not received yet.`,
    }),
  },
  settings: {
    silenceDuration: 'Close a Conversation after a silence of',
    callDetection: 'Detect phone calls',
    callDetectionExplanation:
      'When a phone call starts, the Conversation in progress closes, and what the Device hears until the call ends becomes a Call.',
    callAccessTitle: 'Phone permission',
    callAccessExplanation:
      'The app needs the Phone permission to know whether a call is going on. Android will now ask you to allow the app to make and manage phone calls: that is how it names this permission. The app never makes a call, and never reads numbers, contacts or the call log.',
    callAccessContinue: 'Continue',
    callAccessCancel: 'Not now',
    callAccessBlocked:
      'The Phone permission is blocked. Allow it for this app in the phone settings, then turn call detection on.',
    openSettings: 'Open settings',
    version: (version: string) => `Version ${version}`,
    linTo: 'LinTO transcription',
    linToNone:
      'Conversations wait as pending until you enter your LinTO token, which you create in LinTO Studio. The app keeps it in the phone’s secure storage only.',
    linToKept: 'Each Conversation goes to LinTO once it closes, and its Transcript comes back here.',
    linToRefused: 'LinTO no longer accepts the token: it may have expired or been revoked. Enter a new one.',
    linToQuota:
      'LinTO refused audio for your organization’s quota. No more audio goes to LinTO until you enter the token again.',
    linToToken: 'LinTO token',
    linToSave: 'Check and save',
    linToRemove: 'Remove the token',
    tokenCheck: {
      accepted: 'LinTO accepted the token.',
      refused: 'LinTO refused this token. Check that you copied it whole.',
      unreachable: 'LinTO could not be reached. Check the network, then try again.',
      failed: 'LinTO did not answer as expected. Try again later.',
      notKept: 'The phone could not keep the token. Try again.',
    },
  },
};

export type Strings = typeof en;

const FRENCH_UNITS: Record<TimeUnit, string> = { hour: 'heure', minute: 'minute', second: 'seconde' };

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
    state: {
      inProgress: 'En cours',
      pending: 'En attente',
      transcribed: 'Transcrite',
      failed: 'Non transcrite',
    },
    durationAndState: (length: string, state: string) => `${length} · ${state}`,
    durationAndStateLabel: (length: string, state: string) => `${length}, ${state}`,
    call: (details: string) => `Appel · ${details}`,
    callLabel: (details: string) => `Appel, ${details}`,
    approximate: (dateTime: string) => `${dateTime} (heure approximative)`,
    close: 'Terminer',
    closeLabel: 'Terminer la conversation en cours',
    openLabel: (startedAt: string, durationAndState: string) => `${startedAt}, ${durationAndState}`,
    openHint: 'Ouvre la conversation et son audio',
  },
  conversation: {
    title: 'Conversation',
    missing: 'Cette conversation n’existe plus.',
    audioOnceClosed: 'Son audio pourra être écouté une fois la conversation terminée.',
    noAudio: 'Cette conversation n’a pas d’audio.',
    callExplanation:
      'Un appel ne contient que ce que l’appareil a entendu pendant l’appel téléphonique, en général votre côté de l’échange, car aucune application ne peut enregistrer l’appel lui-même.',
    approximateExplanation:
      'Ses heures sont estimées : l’appareil a enregistré une partie de son audio alors que son horloge n’était pas réglée, ou fausse sans que le téléphone puisse la corriger.',
    transcript: 'Transcription',
    transcriptPending: 'Sa transcription apparaîtra ici une fois que LinTO l’aura transcrite.',
    transcriptNeedsToken: 'Saisissez votre jeton LinTO dans les paramètres pour la faire transcrire.',
    transcriptFailed: 'Cette conversation n’a pas pu être transcrite.',
    transcriptEmpty: 'LinTO n’a trouvé aucune parole dans cette conversation.',
    transcriptUnreadable: 'L’application n’a pas pu lire la transcription.',
    speaker: (number: number) => `Locuteur ${number}`,
    segment: (speaker: string, start: string, end: string) => `${speaker} · ${start} – ${end}`,
    segmentLabel: (speaker: string, start: string, end: string, text: string) =>
      `${speaker}, de ${start} à ${end} : ${text}`,
  },
  player: {
    play: 'Lire',
    pause: 'Pause',
    back: 'Reculer de 10 secondes',
    forward: 'Avancer de 10 secondes',
    position: 'Position',
    time: (elapsed: string, total: string) => `${elapsed} / ${total}`,
    timeLabel: (elapsed: string, total: string) => `${elapsed} sur ${total}`,
  },
  duration: {
    short: (ms: number) => formatDuration(ms, (_, unit) => SYMBOLS[unit]),
    // In French, 0 and 1 take the singular.
    long: (ms: number) =>
      formatDuration(ms, (value, unit) => (value < 2 ? FRENCH_UNITS[unit] : `${FRENCH_UNITS[unit]}s`)),
    clock: formatClock,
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
    retrieving: 'Récupération des enregistrements hors connexion…',
    retrieved: (percent: number) => `${percent} % reçus`,
    caughtUp: 'Tous les enregistrements hors connexion sont récupérés',
    notReady: 'L’appareil n’est pas prêt à envoyer ses enregistrements hors connexion',
    notReadyHint: 'Si cela dure plus d’une minute, éteignez l’appareil puis rallumez-le.',
    lostAudio: (duration: string) => `Environ ${duration} d’audio perdu`,
    lostAudioExplanation: (dateTime: string) =>
      `Constaté le ${dateTime}. La mémoire de l’appareil était pleine, il a donc écrasé de l’audio que le téléphone n’avait pas encore reçu. Rapprochez plus souvent l’appareil du téléphone pour tout garder.`,
    notificationsTitle: 'Notifications',
    notificationsExplanation:
      'L’application indique dans une notification permanente si la capture est en cours, même quand elle est fermée, et vous prévient quand la batterie de l’appareil est faible ou quand l’appareil a perdu de l’audio. Android va vous demander d’autoriser les notifications.',
    notificationsBlocked:
      'Les notifications sont bloquées. Autorisez-les pour cette application dans les paramètres du téléphone.',
    associationTitle: 'Laisser Android relancer la capture',
    associationExplanation:
      'Si l’application s’arrête, Android peut la relancer dès que votre appareil revient à portée, et la capture reprend. Android va chercher l’appareil : il se déconnecte quelques secondes et garde ce qu’il entend pendant ce temps.',
    associationContinue: 'Continuer',
    associationSearching: 'Android cherche votre appareil…',
    associationNotNow: 'Pas maintenant',
    problem: {
      scanFailed: 'La recherche n’a pas pu démarrer. Réessayez dans un instant.',
      noDeviceFound:
        'Aucun appareil trouvé. Vérifiez qu’il est allumé et à proximité. Si l’application Omi officielle y est connectée, forcez son arrêt ou supprimez l’appareil de cette application : l’appareil ne dialogue qu’avec un téléphone à la fois.',
      connectionFailed:
        'Connexion impossible. Vérifiez que l’appareil est allumé, à proximité, et qu’il n’est connecté à aucun autre téléphone.',
    },
  },
  pause: {
    pause: 'Mettre en pause',
    resume: 'Reprendre',
    paused: 'En pause',
    explanation: 'Le téléphone ne garde rien. Le micro de l’appareil est baissé, pas coupé.',
    micNotTurnedDown: 'Le téléphone ne garde rien. Le micro de l’appareil n’a pas pu être baissé.',
    pausedAnnouncement: 'En pause. Le téléphone ne garde rien.',
    resumedAnnouncement: 'La capture reprend.',
    deviceButton:
      'Un double appui sur le bouton de l’appareil met aussi en pause ou reprend. Un appui simple termine la conversation en cours.',
  },
  capture: {
    channel: 'Capture',
    connected: { title: 'Capture en cours', text: 'L’appareil est connecté.' },
    disconnected: { title: 'Appareil déconnecté', text: 'La capture reprendra dès le retour de l’appareil.' },
  },
  notices: {
    channel: 'Alertes de l’appareil',
    batteryLow: (percent: number) => ({
      title: 'Batterie de l’appareil faible',
      text: `Il reste ${percent} %. Rechargez l’appareil pour continuer la capture.`,
    }),
    audioLost: (duration: string) => ({
      title: 'Audio perdu',
      text: `La mémoire de l’appareil était pleine, il a donc écrasé environ ${duration} d’audio que le téléphone n’avait pas encore reçu.`,
    }),
  },
  settings: {
    silenceDuration: 'Terminer une conversation après un silence de',
    callDetection: 'Détecter les appels téléphoniques',
    callDetectionExplanation:
      'Quand un appel téléphonique commence, la conversation en cours se termine, et ce que l’appareil entend jusqu’à la fin de l’appel devient un appel.',
    callAccessTitle: 'Autorisation Téléphone',
    callAccessExplanation:
      'L’application a besoin de l’autorisation Téléphone pour savoir si un appel est en cours. Android va maintenant vous demander d’autoriser l’application à passer et gérer des appels téléphoniques : c’est ainsi qu’il nomme cette autorisation. L’application ne passe jamais d’appel et ne lit jamais les numéros, les contacts ni le journal d’appels.',
    callAccessContinue: 'Continuer',
    callAccessCancel: 'Plus tard',
    callAccessBlocked:
      'L’autorisation Téléphone est bloquée. Autorisez-la pour cette application dans les paramètres du téléphone, puis activez la détection des appels.',
    openSettings: 'Ouvrir les paramètres',
    version: (version: string) => `Version ${version}`,
    linTo: 'Transcription LinTO',
    linToNone:
      'Les conversations restent en attente jusqu’à ce que vous saisissiez votre jeton LinTO, que vous créez dans LinTO Studio. L’application le garde uniquement dans le stockage sécurisé du téléphone.',
    linToKept: 'Chaque conversation part chez LinTO dès qu’elle se termine, et sa transcription revient ici.',
    linToRefused: 'LinTO n’accepte plus le jeton : il a peut-être expiré ou été révoqué. Saisissez-en un nouveau.',
    linToQuota:
      'LinTO a refusé de l’audio à cause du quota de votre organisation. Plus aucun audio ne part chez LinTO tant que vous n’avez pas saisi à nouveau le jeton.',
    linToToken: 'Jeton LinTO',
    linToSave: 'Vérifier et enregistrer',
    linToRemove: 'Supprimer le jeton',
    tokenCheck: {
      accepted: 'LinTO a accepté le jeton.',
      refused: 'LinTO a refusé ce jeton. Vérifiez que vous l’avez copié en entier.',
      unreachable: 'LinTO est injoignable. Vérifiez le réseau, puis réessayez.',
      failed: 'LinTO n’a pas répondu comme prévu. Réessayez plus tard.',
      notKept: 'Le téléphone n’a pas pu garder le jeton. Réessayez.',
    },
  },
};

function stringsFor(languageCode: string | null | undefined): Strings {
  return languageCode === 'fr' ? fr : en;
}

/** The strings in the phone's language: French for French, English otherwise. */
export function useStrings(): Strings {
  const [locale] = useLocales();
  return stringsFor(locale?.languageCode);
}

/** The same strings, for what the app writes outside its screens, such as its notifications. */
export function currentStrings(): Strings {
  return stringsFor(getLocales()[0]?.languageCode);
}

/**
 * The locale the app writes dates in: the phone's own when the app speaks its language, otherwise English as written
 * in the phone's region, so that dates read in the same language as the strings.
 */
function useDateLocale(): string {
  const [locale] = useLocales();
  if (!locale) return 'en';
  if (locale.languageCode === 'fr' || locale.languageCode === 'en') return locale.languageTag;
  return locale.regionCode ? `en-${locale.regionCode}` : 'en';
}

/** Writes a moment as a date and a time in the app's language, such as "28 Nov 2026, 09:00". */
export function useDateTimeFormatter(): (ms: number) => string {
  const languageTag = useDateLocale();
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(languageTag, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
    return (ms) => format.format(new Date(ms));
  }, [languageTag]);
}
