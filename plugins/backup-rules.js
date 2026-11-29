// Android's backup rules for the app. They leave out the LinTO token, which expo-secure-store keeps in its own shared
// preferences (ADR 0002: credentials stay on the phone), and keep Android's default for everything else. They replace
// expo-secure-store's rules, which back up the shared preferences alone, and so would leave the database out.
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const NAME = 'backup_rules';

// The app's minimum SDK is 31, so Android reads these rules, never the older android:fullBackupContent.
const RULES = `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by plugins/backup-rules.js at prebuild. -->
<data-extraction-rules>
  <cloud-backup>
    <exclude domain="sharedpref" path="SecureStore.xml" />
  </cloud-backup>
  <device-transfer>
    <exclude domain="sharedpref" path="SecureStore.xml" />
  </device-transfer>
</data-extraction-rules>
`;

module.exports = function withBackupRules(config) {
  const written = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const directory = path.join(modConfig.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
      await fs.promises.mkdir(directory, { recursive: true });
      await fs.promises.writeFile(path.join(directory, `${NAME}.xml`), RULES);
      return modConfig;
    },
  ]);
  return withAndroidManifest(written, (modConfig) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(modConfig.modResults);
    application.$['android:dataExtractionRules'] = `@xml/${NAME}`;
    return modConfig;
  });
};
