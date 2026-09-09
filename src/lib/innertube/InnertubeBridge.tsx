import { StyleSheet } from 'react-native';
import WebView from 'react-native-webview';
import { handleBridgeMessage, markBridgeReady, setWebViewRef } from './eval-bridge';

// Mounted once, app-wide (see src/app/_layout.tsx). Invisible - it exists
// purely to give youtubei.js's signature-decipher step a real JS engine to
// run in, since Hermes can't eval arbitrary code.
//
// `containerStyle` is what matters here, NOT `style`. react-native-webview
// renders <View style={[styles.container, containerStyle]}> wrapping the
// native view, where its own styles.container is { flex: 1 }. The `style`
// prop only reaches the *inner* native view, so styling that alone leaves
// the outer container at flex: 1 - an in-flow sibling that split the screen
// 50/50 with the tab navigator, parking the tab bar mid-screen.
export function InnertubeBridge() {
  return (
    <WebView
      ref={setWebViewRef}
      source={{ html: '<!DOCTYPE html><html><head></head><body></body></html>' }}
      onLoadEnd={markBridgeReady}
      onMessage={handleBridgeMessage}
      javaScriptEnabled
      pointerEvents="none"
      containerStyle={styles.hidden}
      style={styles.hidden}
    />
  );
}

const styles = StyleSheet.create({
  hidden: {
    position: 'absolute',
    width: 0,
    height: 0,
    opacity: 0,
  },
});
