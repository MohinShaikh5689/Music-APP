import WidgetKit
import SwiftUI

/// Named the same on both sides; this is the only thing the app and the
/// widget share, since a widget runs in its own process and can ask the app
/// nothing.
private let appGroup = "group.com.mohin.tactus"
private let artworkName = "widget-artwork.jpg"

struct NowPlaying {
  let title: String
  let artist: String
  let isPlaying: Bool
  let artwork: UIImage?

  /// What to draw before anything has ever played, and in the gallery preview.
  static let nothing = NowPlaying(
    title: "Nothing playing",
    artist: "Open Tactus to start something",
    isPlaying: false,
    artwork: nil
  )

  static func read() -> NowPlaying {
    guard let store = UserDefaults(suiteName: appGroup),
          let title = store.string(forKey: "title"), !title.isEmpty else {
      return .nothing
    }
    return NowPlaying(
      title: title,
      artist: store.string(forKey: "artist") ?? "",
      isPlaying: store.bool(forKey: "isPlaying"),
      artwork: readArtwork()
    )
  }

  private static func readArtwork() -> UIImage? {
    guard let container = FileManager.default
      .containerURL(forSecurityApplicationGroupIdentifier: appGroup) else { return nil }
    let file = container.appendingPathComponent(artworkName)
    guard let data = try? Data(contentsOf: file) else { return nil }
    return UIImage(data: data)
  }
}

struct NowPlayingEntry: TimelineEntry {
  let date: Date
  let song: NowPlaying
}

/**
 The widget never schedules anything ahead.

 There is nothing to predict: what is playing changes when someone changes it,
 and the app says so by reloading the timeline. A single entry that never
 expires is exactly right, and costs the system nothing between songs.
 */
struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> NowPlayingEntry {
    NowPlayingEntry(date: Date(), song: .nothing)
  }

  func getSnapshot(in context: Context, completion: @escaping (NowPlayingEntry) -> Void) {
    completion(NowPlayingEntry(date: Date(), song: NowPlaying.read()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<NowPlayingEntry>) -> Void) {
    let entry = NowPlayingEntry(date: Date(), song: NowPlaying.read())
    completion(Timeline(entries: [entry], policy: .never))
  }
}

struct widgetEntryView: View {
  @Environment(\.widgetFamily) private var family
  var entry: Provider.Entry

  var body: some View {
    switch family {
    case .systemSmall:
      small
    default:
      medium
    }
  }

  /// Artwork filling the tile, with the song over a scrim at the bottom.
  private var small: some View {
    ZStack(alignment: .bottomLeading) {
      artworkLayer
      LinearGradient(
        colors: [.clear, .black.opacity(0.75)],
        startPoint: .center,
        endPoint: .bottom
      )
      VStack(alignment: .leading, spacing: 1) {
        Text(entry.song.title)
          .font(.system(size: 14, weight: .semibold))
          .lineLimit(2)
        Text(entry.song.artist)
          .font(.system(size: 11))
          .opacity(0.75)
          .lineLimit(1)
      }
      .foregroundStyle(.white)
      .padding(12)
    }
  }

  /// Cover on the left, the song and its state beside it.
  private var medium: some View {
    HStack(spacing: 14) {
      artworkLayer
        .frame(width: 84, height: 84)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
      VStack(alignment: .leading, spacing: 4) {
        Text(entry.song.title)
          .font(.system(size: 17, weight: .bold))
          .lineLimit(2)
        Text(entry.song.artist)
          .font(.system(size: 13))
          .foregroundStyle(.secondary)
          .lineLimit(1)
        Label(
          entry.song.isPlaying ? "Playing" : "Paused",
          systemImage: entry.song.isPlaying ? "waveform" : "pause.fill"
        )
        .font(.system(size: 11, weight: .medium))
        .foregroundStyle(.secondary)
        .padding(.top, 2)
      }
      Spacer(minLength: 0)
    }
    .padding(14)
  }

  @ViewBuilder
  private var artworkLayer: some View {
    if let artwork = entry.song.artwork {
      Image(uiImage: artwork)
        .resizable()
        .aspectRatio(contentMode: .fill)
    } else {
      ZStack {
        Color.black.opacity(0.85)
        Image(systemName: "music.note")
          .font(.system(size: 22))
          .foregroundStyle(.white.opacity(0.55))
      }
    }
  }
}

struct widget: Widget {
  let kind: String = "widget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: Provider()) { entry in
      widgetEntryView(entry: entry)
        .containerBackground(.fill.tertiary, for: .widget)
    }
    .configurationDisplayName("Now Playing")
    .description("What Tactus is playing.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

#Preview(as: .systemSmall) {
  widget()
} timeline: {
  NowPlayingEntry(date: Date(), song: .nothing)
}
