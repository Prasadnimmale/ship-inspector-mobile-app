// Metro configuration for Expo.
//
// Adds react-native-svg-transformer so a `.svg` file can be imported directly
// as a React component (e.g. `import Avatar from '../assets/svg/avatar.svg'`).
// react-native-svg renders it as real vector graphics at runtime.
//
// This is the documented Expo setup and only affects bundling — it adds no
// native code, so it keeps working in Expo Go.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

config.transformer.babelTransformerPath = require.resolve('react-native-svg-transformer');

// .svg moves from "static asset" to "source file".
config.resolver.assetExts = config.resolver.assetExts.filter((ext) => ext !== 'svg');
config.resolver.sourceExts.push('svg');

module.exports = config;
