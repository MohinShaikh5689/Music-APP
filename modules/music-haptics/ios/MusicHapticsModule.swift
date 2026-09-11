import ExpoModulesCore
import MediaAccessibility

/**
 iOS's own Music Haptics, reported rather than driven.

 The app never plays a haptic itself here. The system does, when three things
 are true at once: the app declares MusicHapticsSupported in its Info.plist, it
 is the Now Playing app, and the Now Playing item carries the recording's ISRC
 (see the isrc field on a track, which is what the patched player passes
 through). What is left for this module is telling the interface what is going
 on - whether the listener has the feature switched on at all, and whether
 Apple holds a haptic track for the recording playing.

 Everything is behind an availability check: the framework's manager arrived in
 iOS 18, and the app runs on older versions where the honest answer to all of
 this is "no".
 */
public class MusicHapticsModule: Module {
  private var statusToken: (any NSCopying)?

  public func definition() -> ModuleDefinition {
    Name("MusicHaptics")

    // Fired when the listener turns the feature on or off in Settings, and
    // when the system starts or stops playing a haptic track for a recording.
    Events("onStatusChange")

    /** Whether this build and this device can do any of it. */
    Function("isSupported") { () -> Bool in
      if #available(iOS 18.0, *) {
        return true
      }
      return false
    }

    /** Whether the listener has Music Haptics switched on in Accessibility. */
    Function("isActive") { () -> Bool in
      if #available(iOS 18.0, *) {
        return MAMusicHapticsManager.shared.isActive
      }
      return false
    }

    /**
     Whether Apple holds a haptic track for one recording, by its ISRC.

     False covers both "no such recording" and "no haptics for it", which are
     the same answer to anything asking: this song will not buzz.
     */
    AsyncFunction("hasHapticTrack") { (isrc: String, promise: Promise) in
      guard #available(iOS 18.0, *) else {
        promise.resolve(false)
        return
      }
      MAMusicHapticsManager.shared.checkHapticTrackAvailabilityForMedia(matchingCode: isrc) {
        available in
        promise.resolve(available)
      }
    }

    OnStartObserving("onStatusChange") {
      guard #available(iOS 18.0, *) else { return }
      // Two separate signals, both reported through the one event: the setting
      // being switched, and a haptic track starting or stopping for a song.
      NotificationCenter.default.addObserver(
        self,
        selector: #selector(self.activeStatusDidChange),
        name: MAMusicHapticsManager.activeStatusDidChangeNotification,
        object: nil
      )
      self.statusToken = MAMusicHapticsManager.shared.addStatusObserver {
        [weak self] isrc, isPlaying in
        self?.sendEvent(
          "onStatusChange",
          [
            "active": MAMusicHapticsManager.shared.isActive,
            "isrc": isrc,
            "playing": isPlaying,
          ])
      }
    }

    OnStopObserving("onStatusChange") {
      guard #available(iOS 18.0, *) else { return }
      NotificationCenter.default.removeObserver(
        self, name: MAMusicHapticsManager.activeStatusDidChangeNotification, object: nil)
      if let token = self.statusToken {
        MAMusicHapticsManager.shared.removeStatusObserver(token)
        self.statusToken = nil
      }
    }

    OnDestroy {
      guard #available(iOS 18.0, *) else { return }
      NotificationCenter.default.removeObserver(self)
      if let token = self.statusToken {
        MAMusicHapticsManager.shared.removeStatusObserver(token)
      }
    }
  }

  @available(iOS 18.0, *)
  @objc private func activeStatusDidChange() {
    sendEvent(
      "onStatusChange",
      [
        "active": MAMusicHapticsManager.shared.isActive,
        "isrc": NSNull(),
        "playing": false,
      ])
  }
}
