import ExpoModulesCore
import WidgetKit

/**
 Hands the playing song to the home screen widget.

 A widget runs in its own process and cannot ask the app anything, so the two
 meet in the app group container: the app writes what is playing, then asks
 WidgetKit to redraw, and the widget reads whatever was last written. The
 artwork goes in as a file rather than a URL because a widget is given very
 little time to draw and no reasonable way to wait on the network.
 */
public final class NowPlayingWidgetModule: Module {
  /// Shared with the widget extension; both sides must name the same group.
  private static let appGroup = "group.com.mohin.tactus"
  private static let artworkName = "widget-artwork.jpg"

  public func definition() -> ModuleDefinition {
    Name("NowPlayingWidget")

    Function("isSupported") { () -> Bool in
      UserDefaults(suiteName: Self.appGroup) != nil
    }

    /// Everything the widget draws, in one write.
    AsyncFunction("publish") { (title: String, artist: String, artworkUrl: String?, isPlaying: Bool, promise: Promise) in
      guard let store = UserDefaults(suiteName: Self.appGroup) else {
        promise.resolve(false)
        return
      }
      store.set(title, forKey: "title")
      store.set(artist, forKey: "artist")
      store.set(isPlaying, forKey: "isPlaying")
      store.set(Date().timeIntervalSince1970, forKey: "updatedAt")

      // The picture is fetched here rather than in the widget, and only when
      // it changes: a song is worth one download, a redraw is not.
      let previous = store.string(forKey: "artworkUrl")
      if let artworkUrl, artworkUrl != previous {
        store.set(artworkUrl, forKey: "artworkUrl")
        Self.cacheArtwork(from: artworkUrl) {
          Self.reload()
          promise.resolve(true)
        }
        return
      }
      if artworkUrl == nil {
        store.removeObject(forKey: "artworkUrl")
        Self.removeArtwork()
      }
      Self.reload()
      promise.resolve(true)
    }

    /// Emptied when there is nothing playing and nothing to come back to.
    Function("clear") {
      guard let store = UserDefaults(suiteName: Self.appGroup) else { return }
      for key in ["title", "artist", "isPlaying", "artworkUrl", "updatedAt"] {
        store.removeObject(forKey: key)
      }
      Self.removeArtwork()
      Self.reload()
    }
  }

  private static func containerUrl() -> URL? {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)
  }

  private static func artworkUrlOnDisk() -> URL? {
    containerUrl()?.appendingPathComponent(artworkName)
  }

  private static func removeArtwork() {
    guard let target = artworkUrlOnDisk() else { return }
    try? FileManager.default.removeItem(at: target)
  }

  private static func cacheArtwork(from urlString: String, completion: @escaping () -> Void) {
    guard let source = URL(string: urlString), let target = artworkUrlOnDisk() else {
      completion()
      return
    }
    URLSession.shared.dataTask(with: source) { data, _, _ in
      // A song with no picture is still a song worth showing, so a failure
      // here leaves the last one in place rather than blanking the widget.
      if let data, !data.isEmpty {
        try? data.write(to: target, options: .atomic)
      }
      completion()
    }.resume()
  }

  private static func reload() {
    if #available(iOS 14.0, *) {
      WidgetCenter.shared.reloadAllTimelines()
    }
  }
}
