// YouTube's audio-only formats are fragmented MP4 (ftyp, moov, sidx, then
// moof/mdat pairs). AVPlayer on iOS won't play fragmented MP4 from a raw URL,
// but plays it natively when delivered as HLS. The `sidx` (segment index)
// box already lists the exact byte range and duration of every fragment, so
// we can synthesize an HLS media playlist whose segments are byte ranges of
// the real googlevideo URL - no remux, no server, fetched by the phone's own
// IP. This module is pure (no RN imports) so it can be unit-tested in Node.

export interface HlsSegment {
  offset: number;
  size: number;
  durationSec: number;
}

export interface FragmentedMp4Layout {
  /** Bytes [0, initEnd) are the init segment (ftyp + moov). */
  initEnd: number;
  segments: HlsSegment[];
  totalDurationSec: number;
}

/** Thrown when the buffer doesn't yet contain the whole sidx; refetch `needBytes`. */
export class NeedMoreBytesError extends Error {
  readonly needBytes: number;
  constructor(needBytes: number) {
    super(`need at least ${needBytes} bytes to parse sidx`);
    this.needBytes = needBytes;
  }
}

function readBoxHeader(dv: DataView, pos: number): { size: number; type: string; headerSize: number } {
  if (pos + 8 > dv.byteLength) throw new NeedMoreBytesError(pos + 8);
  let size = dv.getUint32(pos);
  const type = String.fromCharCode(
    dv.getUint8(pos + 4), dv.getUint8(pos + 5), dv.getUint8(pos + 6), dv.getUint8(pos + 7)
  );
  let headerSize = 8;
  if (size === 1) {
    if (pos + 16 > dv.byteLength) throw new NeedMoreBytesError(pos + 16);
    size = Number(dv.getBigUint64(pos + 8));
    headerSize = 16;
  } else if (size === 0) {
    size = dv.byteLength - pos; // box extends to end of file
  }
  return { size, type, headerSize };
}

export function parseFragmentedMp4Layout(bytes: ArrayBuffer): FragmentedMp4Layout {
  const dv = new DataView(bytes);
  let pos = 0;
  let sidxStart = -1;
  let sidxSize = 0;
  let sidxHeader = 8;

  while (pos < dv.byteLength) {
    const { size, type, headerSize } = readBoxHeader(dv, pos);
    if (type === 'sidx') {
      sidxStart = pos;
      sidxSize = size;
      sidxHeader = headerSize;
      break;
    }
    if (type === 'moof' || type === 'mdat') {
      throw new Error('fragmented MP4 has no sidx before media data; cannot build HLS playlist');
    }
    if (size < 8) throw new Error(`invalid box size ${size} at ${pos}`);
    pos += size;
  }
  if (sidxStart < 0) throw new NeedMoreBytesError(dv.byteLength * 2);
  if (sidxStart + sidxSize > dv.byteLength) throw new NeedMoreBytesError(sidxStart + sidxSize);

  let p = sidxStart + sidxHeader;
  const version = dv.getUint8(p);
  p += 4; // version(1) + flags(3)
  p += 4; // reference_ID
  const timescale = dv.getUint32(p);
  p += 4;
  let firstOffset: number;
  if (version === 0) {
    p += 4; // earliest_presentation_time
    firstOffset = dv.getUint32(p);
    p += 4;
  } else {
    p += 8; // earliest_presentation_time
    firstOffset = Number(dv.getBigUint64(p));
    p += 8;
  }
  p += 2; // reserved
  const referenceCount = dv.getUint16(p);
  p += 2;

  const segments: HlsSegment[] = [];
  let offset = sidxStart + sidxSize + firstOffset;
  let totalDurationSec = 0;
  for (let i = 0; i < referenceCount; i++) {
    const word = dv.getUint32(p);
    const referenceType = word >>> 31;
    const size = word & 0x7fffffff;
    const subsegmentDuration = dv.getUint32(p + 4);
    p += 12; // + SAP fields
    if (referenceType === 1) {
      throw new Error('hierarchical sidx (reference to another sidx) is not supported');
    }
    const durationSec = subsegmentDuration / timescale;
    segments.push({ offset, size, durationSec });
    offset += size;
    totalDurationSec += durationSec;
  }

  return { initEnd: sidxStart, segments, totalDurationSec };
}

// YouTube's fragments are ~10s each, which would be a valid but unusually
// chatty HLS playlist. Merge them into ~30s segments (the first stays a single
// fragment so playback starts without waiting on a large fetch). Segment size
// used to matter far more than this: before stream URLs carried a
// proof-of-origin token (see innertube/po-token.ts) the media servers refused
// any range beyond ~1MB, so segments had to be both few and small - an
// impossible pair. With `pot` that limit is gone and this is purely a
// latency/chattiness trade-off. A segment holding several moof/mdat pairs is
// valid fMP4 HLS: each still begins on a fragment boundary, so
// EXT-X-INDEPENDENT-SEGMENTS holds.
export const TARGET_SEGMENT_SECONDS = 30;

export function groupFragments(
  fragments: HlsSegment[],
  targetSeconds: number = TARGET_SEGMENT_SECONDS
): HlsSegment[] {
  const out: HlsSegment[] = [];
  fragments.forEach((fragment, index) => {
    const last = out[out.length - 1];
    // index 0 is emitted alone; from index 2 on, keep extending the segment
    // in progress until it reaches the target duration.
    const extend = index > 1 && last && last.durationSec + fragment.durationSec <= targetSeconds;
    if (extend) {
      last.size += fragment.size;
      last.durationSec += fragment.durationSec;
    } else {
      out.push({ ...fragment });
    }
  });
  return out;
}

export function buildHlsPlaylist(mediaUrl: string, layout: FragmentedMp4Layout): string {
  const segments = groupFragments(layout.segments);
  const maxDuration = Math.max(...segments.map((s) => s.durationSec));
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    `#EXT-X-TARGETDURATION:${Math.ceil(maxDuration)}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    '#EXT-X-INDEPENDENT-SEGMENTS',
    `#EXT-X-MAP:URI="${mediaUrl}",BYTERANGE="${layout.initEnd}@0"`,
  ];
  // Give every segment a unique URI (googlevideo ignores unknown query
  // params). With the identical URL repeated for contiguous byte ranges,
  // ffmpeg's HLS demuxer merged them into one connection and stopped after
  // the first segment; unique URIs decoded the full stream. Cheap insurance
  // against any player treating repeated URIs as one resource.
  const sep = mediaUrl.includes('?') ? '&' : '?';
  segments.forEach((seg, i) => {
    lines.push(`#EXTINF:${seg.durationSec.toFixed(3)},`);
    lines.push(`#EXT-X-BYTERANGE:${seg.size}@${seg.offset}`);
    lines.push(`${mediaUrl}${sep}hlsseg=${i}`);
  });
  lines.push('#EXT-X-ENDLIST');
  return lines.join('\n') + '\n';
}

const INITIAL_PROBE_BYTES = 64 * 1024;

/**
 * Fetches just enough of the stream to read its sidx and returns an HLS
 * playlist for it. `fetchRange` is injected so this stays testable in Node.
 */
export async function buildHlsPlaylistForStream(
  mediaUrl: string,
  fetchRange: (url: string, start: number, endInclusive: number) => Promise<ArrayBuffer> = defaultFetchRange
): Promise<{ playlist: string; layout: FragmentedMp4Layout }> {
  let want = INITIAL_PROBE_BYTES;
  for (let attempt = 0; attempt < 4; attempt++) {
    const bytes = await fetchRange(mediaUrl, 0, want - 1);
    try {
      const layout = parseFragmentedMp4Layout(bytes);
      return { playlist: buildHlsPlaylist(mediaUrl, layout), layout };
    } catch (err) {
      if (err instanceof NeedMoreBytesError && err.needBytes > bytes.byteLength) {
        want = Math.max(err.needBytes, want * 2);
        continue;
      }
      throw err;
    }
  }
  throw new Error('could not locate a complete sidx box within the probed range');
}

async function defaultFetchRange(url: string, start: number, endInclusive: number): Promise<ArrayBuffer> {
  const res = await fetch(url, { headers: { Range: `bytes=${start}-${endInclusive}` } });
  if (!res.ok) throw new Error(`range fetch failed with status ${res.status}`);
  return res.arrayBuffer();
}
