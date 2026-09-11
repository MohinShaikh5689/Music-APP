/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = config => ({
  type: 'widget',
  name: 'Tactus Now Playing',
  icon: '../../assets/images/icon.png',
  // The app group is the whole of the connection between the app and this
  // widget: the app writes the song into it, the widget reads it back. Both
  // sides must name the same group or the widget simply finds nothing.
  entitlements: {
    'com.apple.security.application-groups': ['group.com.mohin.tactus'],
  },
});
