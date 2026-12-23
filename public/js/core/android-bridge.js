// Whether the app runs inside the Android app.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

export function appIsNative() {
  return Boolean(window.TycitajAndroid && window.TycitajAndroid.isNative);
}
