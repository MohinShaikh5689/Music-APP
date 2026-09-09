// Regenerates src/lib/innertube/botguard-bundle.ts from
// scripts/botguard-webview-entry.mjs. Run after changing that entry or
// bumping bgutils-js:  node scripts/build-botguard-bundle.mjs
//
// The bundle is vendored as a string rather than fetched from a CDN so the
// app has no third-party runtime dependency for playback to work.
import { build } from 'esbuild';
import { writeFileSync } from 'node:fs';

const result = await build({
  entryPoints: ['scripts/botguard-webview-entry.mjs'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  minify: true,
  write: false,
});

const code = result.outputFiles[0].text;
writeFileSync(
  'src/lib/innertube/botguard-bundle.ts',
  `// GENERATED FILE - do not edit.\n` +
    `// Source: scripts/botguard-webview-entry.mjs (bgutils-js bundled for the browser).\n` +
    `// Regenerate with: node scripts/build-botguard-bundle.mjs\n` +
    `export const BOTGUARD_BUNDLE = ${JSON.stringify(code)};\n`
);
console.log(`wrote src/lib/innertube/botguard-bundle.ts (${code.length} bytes of JS)`);
