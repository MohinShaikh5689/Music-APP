Pod::Spec.new do |s|
  s.name           = 'NowPlayingWidget'
  s.version        = '1.0.0'
  s.summary        = 'Publishes the playing song to the home screen widget.'
  s.description    = 'Publishes the playing song to the home screen widget.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
