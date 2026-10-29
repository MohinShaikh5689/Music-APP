import AVFoundation
import AVKit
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
  private var routeObserver: NSObjectProtocol?
  private var routePicker: AVRoutePickerView?

  public func definition() -> ModuleDefinition {
    Name("SystemVolume")

    Events("onVolumeChange", "onRouteChange")

    // Where the sound is going right now: the headphones' own name ("AirPods
    // Pro") and what kind of output it is, for the label under the volume bar.
    Function("getOutputRoute") {
      return SystemVolumeModule.currentRoute()
    }

    // The system's own output picker - AirPods, Bluetooth, AirPlay - opened by
    // tapping the button inside an offscreen AVRoutePickerView, which is the
    // only way to show it from a control of our own.
    AsyncFunction("showRoutePicker") {
      if self.routePicker == nil {
        guard let window = Self.activeWindow() else {
          return
        }
        let picker = AVRoutePickerView(frame: CGRect(x: -1000, y: -1000, width: 1, height: 1))
        picker.alpha = 0.0001
        window.addSubview(picker)
        picker.layoutIfNeeded()
        self.routePicker = picker
      }
      self.routePicker?.subviews.compactMap { $0 as? UIButton }.first?.sendActions(for: .touchUpInside)
    }
    .runOnQueue(.main)

    OnStartObserving("onRouteChange") {
      self.routeObserver = NotificationCenter.default.addObserver(
        forName: AVAudioSession.routeChangeNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onRouteChange", SystemVolumeModule.currentRoute())
      }
    }

    OnStopObserving("onRouteChange") {
      if let observer = self.routeObserver {
        NotificationCenter.default.removeObserver(observer)
      }
      self.routeObserver = nil
    }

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
      if let observer = self.routeObserver {
        NotificationCenter.default.removeObserver(observer)
      }
      self.routeObserver = nil
      DispatchQueue.main.async {
        self.volumeView?.removeFromSuperview()
        self.volumeView = nil
        self.routePicker?.removeFromSuperview()
        self.routePicker = nil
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

  private static func currentRoute() -> [String: String] {
    guard let output = AVAudioSession.sharedInstance().currentRoute.outputs.first else {
      return ["name": "iPhone", "kind": "speaker"]
    }
    let kind: String
    switch output.portType {
    case .headphones, .usbAudio:
      kind = "headphones"
    case .bluetoothA2DP, .bluetoothLE, .bluetoothHFP:
      kind = "bluetooth"
    case .airPlay:
      kind = "airplay"
    case .carAudio:
      kind = "car"
    case .HDMI, .lineOut:
      kind = "external"
    default:
      kind = "speaker"
    }
    let name = kind == "speaker" ? UIDevice.current.model : output.portName
    return ["name": name, "kind": kind]
  }

  private static func activeWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
    return scene?.windows.first { $0.isKeyWindow } ?? scene?.windows.first
  }
}
