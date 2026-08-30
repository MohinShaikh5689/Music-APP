import WebView from 'react-native-webview';
import { handleBridgeMessage, markBridgeReady, setWebViewRef } from './eval-bridge';

// Mounted once, app-wide (see src/app/_layout.tsx). Invisible - it exists
// purely to give youtubei.js's signature-decipher step a real JS engine to
// run in, since Hermes can't eval arbitrary code.
export function InnertubeBridge() {
  return (
    <WebView
      ref={setWebViewRef}
      source={{ html: '<!DOCTYPE html><html><head></head><body></body></html>' }}
      onLoadEnd={markBridgeReady}
      onMessage={handleBridgeMessage}
      javaScriptEnabled
      style={{ width: 0, height: 0 }}
    />
  );
}
