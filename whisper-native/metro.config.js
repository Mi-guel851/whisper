const { getDefaultConfig } = require("expo/metro-config");

/**
 * Standard Expo metro config (expo-router). NativeWind's metro wrapper was
 * removed with its Babel preset — nothing in the app uses `className`, and
 * the CSS interop runtime it pulled in was breaking Pressable styles. See
 * babel.config.js.
 */
const config = getDefaultConfig(__dirname);
// The web and native impression queues share a platform-neutral implementation.
config.watchFolders = [...(config.watchFolders ?? []), require("path").resolve(__dirname, "../shared")];
config.resolver.assetExts.push("wasm");

module.exports = config;
