#!/usr/bin/env node
/**
 * Points expo-updates at this app's EAS project, so a build fetches the
 * JavaScript published with `eas update --channel production`.
 *
 * The update URL is derived from the project id that `eas init` writes into
 * app.json. Without one the build still works; it just runs the JavaScript it
 * was built with and never looks for anything newer.
 *
 * Run by CI before prebuild, after `eas init` has linked the project when an
 * EXPO_TOKEN secret is set. Safe to run any number of times.
 */
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'app.json');
const config = JSON.parse(fs.readFileSync(file, 'utf8'));
const expo = config.expo;
const projectId = expo.extra?.eas?.projectId;

if (!projectId) {
  console.warn(
    '::warning::No EAS project id in app.json, so this build will not receive OTA updates. ' +
      'Run `npx eas-cli init` once and commit app.json, or add an EXPO_TOKEN secret.'
  );
  process.exit(0);
}

const url = `https://u.expo.dev/${projectId}`;
expo.updates = { ...expo.updates, url };
fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
console.log(`expo-updates will check ${url}`);
