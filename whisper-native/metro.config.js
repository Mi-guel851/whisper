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
// Shared files live outside the native project, so resolve injected Babel
// helpers and package imports from the native dependency tree as well.
config.resolver.nodeModulesPaths = [require("path").resolve(__dirname, "node_modules"), ...(config.resolver.nodeModulesPaths ?? [])];
config.resolver.assetExts.push("wasm");

module.exports = config;
