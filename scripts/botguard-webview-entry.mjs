// Bundled (see scripts/build-botguard-bundle.mjs) and injected into the hidden
// WebView by src/lib/innertube/po-token.ts. This is the only part of the PO
// token flow that must run in a real browser engine: BotGuard's interpreter is
// evaluated code that inspects its host environment, and its snapshot output
// holds live closures that the minter later calls, so both sides have to share
// one realm. Every network request stays on the React Native side.
import { BotGuardClient } from 'bgutils-js/botguard';
import { WebPoMinter } from 'bgutils-js/webpo';

const state = {
  webPoSignalOutput: null,
  minter: null,
};

globalThis.__po = {
  /** Runs BotGuard's interpreter and returns the attestation snapshot. */
  async initVm({ interpreterJavascript, program, globalName }) {
    // eslint-disable-next-line no-new-func
    new Function(interpreterJavascript)();
    const client = await BotGuardClient.create({ program, globalName, globalObject: globalThis });
    const webPoSignalOutput = [];
    const snapshot = await client.snapshot({ webPoSignalOutput });
    state.webPoSignalOutput = webPoSignalOutput;
    state.minter = null;
    return snapshot;
  },

  /** Builds the minter from the integrity token RN fetched for our snapshot. */
  async setIntegrityToken(integrityTokenData) {
    if (!state.webPoSignalOutput) throw new Error('initVm must run before setIntegrityToken');
    state.minter = await WebPoMinter.create(integrityTokenData, state.webPoSignalOutput);
    return true;
  },

  /** Mints a token bound to one video id, for that video's stream URL. */
  async mint(videoId) {
    if (!state.minter) throw new Error('setIntegrityToken must run before mint');
    return state.minter.mintAsWebsafeString(videoId);
  },
};
