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
  const format = info.chooseFormat({ type: 'audio', quality: 'best' });
  const url = await format.decipher(yt.session.player);
  return { url, format };
}
