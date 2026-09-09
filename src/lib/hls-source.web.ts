// Web plays through the backend proxy (CORS); the HLS-synthesis path is iOS
// only. This stub keeps expo-file-system out of the web bundle.
export async function createHlsSourceUrl(_videoId: string, _mediaUrl: string): Promise<string> {
  throw new Error('HLS source synthesis is not used on web');
}
