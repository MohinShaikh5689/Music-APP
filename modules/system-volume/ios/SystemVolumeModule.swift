import AVFoundation
import ExpoModulesCore
import MediaPlayer

/**
 The device's output volume - the one the hardware buttons move and the HUD
 shows - rather than a gain on our own player.

 Reading it is public API: AVAudioSession.outputVolume, observable with KVO.
 Setting it is not, so this drives the UISlider inside an offscreen
 MPVolumeView, which is the only route Apple leaves open. That slider is built
 in the view's layout pass and so only exists once the view is in a real
 window, hence the attach step.
 */
public class SystemVolumeModule: Module {
  private var observation: NSKeyValueObservation?
  private var volumeView: MPVolumeView?

  public func definition() -> ModuleDefinition {
    Name("SystemVolume")

    Events("onVolumeChange")

    Function("getVolume") {
      return Double(AVAudioSession.sharedInstance().outputVolume)
    }

    AsyncFunction("setVolume") { (volume: Double) in
      let target = Float(min(max(volume, 0), 1))
      guard let slider = self.volumeSlider() else {
        return
      }
      slider.setValue(target, animated: false)
      slider.sendActions(for: .valueChanged)
    }
    .runOnQueue(.main)

    OnStartObserving("onVolumeChange") {
      let session = AVAudioSession.sharedInstance()
      self.observation = session.observe(\.outputVolume, options: [.new]) { [weak self] _, change in
        guard let value = change.newValue else {
          return
        }
        self?.sendEvent("onVolumeChange", ["volume": Double(value)])
      }
      // Built now rather than on the first drag: the slider needs a layout pass
      // before it exists, and a drag that silently did nothing would look like
      // the bar was broken.
      DispatchQueue.main.async {
        _ = self.volumeSlider()
      }
    }

    OnStopObserving("onVolumeChange") {
      self.observation?.invalidate()
      self.observation = nil
    }

    OnDestroy {
      self.observation?.invalidate()
      self.observation = nil
      DispatchQueue.main.async {
        self.volumeView?.removeFromSuperview()
        self.volumeView = nil
      }
    }
  }

  /** Main queue only. Kept across calls, since attaching is the expensive half. */
  private func volumeSlider() -> UISlider? {
    if volumeView == nil {
      guard let window = Self.activeWindow() else {
        return nil
      }
      let view = MPVolumeView(frame: CGRect(x: -1000, y: -1000, width: 1, height: 1))
      view.alpha = 0.0001
      view.isUserInteractionEnabled = false
      window.addSubview(view)
      view.layoutIfNeeded()
      volumeView = view
    }
    return volumeView?.subviews.compactMap { $0 as? UISlider }.first
  }

  private static func activeWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
    return scene?.windows.first { $0.isKeyWindow } ?? scene?.windows.first
  }
}
