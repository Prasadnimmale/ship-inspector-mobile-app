// Expo config plugin to add network security config for cleartext HTTP in development.
// This allows the app to connect to http://192.168.1.44:4000 on Android 9+ (API 28+).
//
// Usage: Add to app.json plugins array:
//   "plugins": [
//     ...
//     "./plugins/withNetworkSecurityConfig"
//   ]
//
// IMPORTANT: This should ONLY be used for development. For production, the backend
// MUST use HTTPS with a valid certificate. Never disable certificate validation
// or allow cleartext HTTP in production builds.

const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

/** Name of the network security config file in the project root. */
const NETWORK_SECURITY_CONFIG_FILE = 'network_security_config.xml';

/** Target location in the generated Android project. */
const ANDROID_RES_XML_DIR = 'android/app/src/main/res/xml';

/**
 * Modify AndroidManifest.xml to reference the network security config.
 */
function addNetworkSecurityConfigToManifest(manifest) {
  const application = manifest.manifest.application[0];
  if (!application) {
    throw new Error('No <application> element found in AndroidManifest.xml');
  }

  // Add the android:networkSecurityConfig attribute
  application.$ = {
    ...application.$,
    'android:networkSecurityConfig': '@xml/network_security_config',
  };

  return manifest;
}

/**
 * Copy the network security config file to the Android project using withDangerousMod.
 */
function copyNetworkSecurityConfig(config) {
  return withDangerousMod(config, [
    'android',
    async (config) => {
      const sourcePath = path.join(process.cwd(), NETWORK_SECURITY_CONFIG_FILE);
      if (!fs.existsSync(sourcePath)) {
        throw new Error(`Network security config not found at ${sourcePath}`);
      }

      const fileContents = fs.readFileSync(sourcePath, 'utf8');
      // Use the android directory under project root
      const targetDir = path.join(config.modRequest.projectRoot, ANDROID_RES_XML_DIR);
      const targetPath = path.join(targetDir, NETWORK_SECURITY_CONFIG_FILE);

      // Ensure target directory exists
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }

      // Write the file
      fs.writeFileSync(targetPath, fileContents);
      
      return config;
    },
  ]);
}

module.exports = function withNetworkSecurityConfig(config) {
  // withAndroidManifest and withDangerousMod only run for Android, so no platform check needed
  
  // First, copy the network security config file to the Android project
  config = copyNetworkSecurityConfig(config);

  // Then modify the AndroidManifest.xml to reference the config
  return withAndroidManifest(config, (config) => {
    config.modResults = addNetworkSecurityConfigToManifest(config.modResults);
    return config;
  });
};