'use strict';

const { AdsbRadarPlatform, PLUGIN_NAME, PLATFORM_NAME } = require('./src/platform');

module.exports = (api) => {
  api.registerPlatform(PLUGIN_NAME, PLATFORM_NAME, AdsbRadarPlatform);
};
