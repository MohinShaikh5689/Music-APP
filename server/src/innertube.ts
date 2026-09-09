import { Innertube, Platform } from 'youtubei.js';

// YouTube's stream URLs require executing their obfuscated player JS to
// decipher signatures/n-params. youtubei.js ships no interpreter by design;
// Node's native Function constructor is sufficient to run it.
Platform.shim.eval = (data) => new Function(data.output)();

let clientPromise: Promise<Innertube> | null = null;

export function getClient(): Promise<Innertube> {
  if (!clientPromise) {
    clientPromise = Innertube.create({ generate_session_locally: true });
  }
  return clientPromise;
}

export async function resolveAudioFormat(videoId: string) {
  const yt = await getClient();
  const info = await yt.music.getInfo(videoId);
  // codec: 'mp4a' forces AAC/MP4 rather than YouTube's higher-bitrate
  // Opus/WebM audio option, which "best quality" would otherwise often pick.
  // Safari (and iOS generally) can't decode WebM/Opus at all, so keep this
  // consistent with the native client's format choice.
  const format = info.chooseFormat({ type: 'audio', quality: 'best', codec: 'mp4a' });
  const url = await format.decipher(yt.session.player);
  return { url, format };
}
