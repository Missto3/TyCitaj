(() => {
  const capacitor = window.Capacitor;
  if (!capacitor || !capacitor.isNativePlatform()) return;

  const App = capacitor.registerPlugin("App");
  const Browser = capacitor.registerPlugin("Browser");
  const Timer = capacitor.registerPlugin("TyCitajTimer");
  const pendingLoginKey = "tycitaj-native-login";
  let handlingLogin = false;

  function base64Url(bytes) {
    let binary = "";
    bytes.forEach((value) => { binary += String.fromCharCode(value); });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function randomToken(size = 32) {
    return base64Url(crypto.getRandomValues(new Uint8Array(size)));
  }

  async function beginLogin() {
    if (!crypto.subtle) throw new Error("Bezpečné Google prihlásenie vyžaduje HTTPS.");
    const verifier = randomToken();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const state = randomToken(24);
    const codeChallenge = base64Url(new Uint8Array(digest));
    localStorage.setItem(pendingLoginKey, JSON.stringify({
      verifier,
      state,
      createdAt: Date.now()
    }));
    const loginUrl = new URL("/auth/google", window.location.origin);
    loginUrl.searchParams.set("native", "1");
    loginUrl.searchParams.set("state", state);
    loginUrl.searchParams.set("code_challenge", codeChallenge);
    await Browser.open({ url: loginUrl.toString() });
  }

  async function closeBrowser() {
    try {
      await Browser.close();
    } catch (error) {
      console.warn("Prihlasovacie okno sa nepodarilo zavrieť.", error);
    }
  }

  async function handleAppUrl(rawUrl) {
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      return;
    }
    if (url.protocol !== "tycitaj:" || url.hostname !== "auth") return;

    let pending;
    try {
      pending = JSON.parse(localStorage.getItem(pendingLoginKey) || "null");
    } catch {
      pending = null;
    }
    const state = url.searchParams.get("state") || "";
    if (!pending || pending.state !== state || Date.now() - pending.createdAt > 10 * 60 * 1000 || handlingLogin) {
      if (pending && Date.now() - pending.createdAt > 10 * 60 * 1000) {
        localStorage.removeItem(pendingLoginKey);
      }
      return;
    }
    handlingLogin = true;
    try {
      const authError = url.searchParams.get("error");
      if (authError) {
        localStorage.removeItem(pendingLoginKey);
        await closeBrowser();
        window.location.replace(`/?auth=${encodeURIComponent(authError)}`);
        return;
      }

      const ticket = url.searchParams.get("ticket") || "";
      if (!ticket) {
        localStorage.removeItem(pendingLoginKey);
        await closeBrowser();
        window.location.replace("/?auth=failed");
        return;
      }

      const response = await fetch("/api/auth/native/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket, verifier: pending.verifier })
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || `Prihlásenie zlyhalo (${response.status}).`);
      }
      localStorage.removeItem(pendingLoginKey);
      await closeBrowser();
      window.location.replace("/");
    } catch (error) {
      console.error("Android prihlásenie sa nepodarilo dokončiť:", error);
      localStorage.removeItem(pendingLoginKey);
      await closeBrowser();
      window.location.replace("/?auth=failed");
    } finally {
      handlingLogin = false;
    }
  }

  async function handleAppUrlEvent(event) {
    if (event && event.url) await handleAppUrl(event.url);
  }

  const appUrlListener = App.addListener("appUrlOpen", handleAppUrlEvent);
  if (appUrlListener && typeof appUrlListener.catch === "function") {
    appUrlListener.catch((error) => console.error("Android prihlasovací odkaz sa nepodarilo zachytiť:", error));
  }
  const launchUrl = App.getLaunchUrl();
  if (launchUrl && typeof launchUrl.then === "function") {
    launchUrl.then(handleAppUrlEvent)
      .catch((error) => console.error("Android štartovací odkaz sa nepodarilo načítať:", error));
  }

  window.TycitajAndroid = {
    isNative: true,
    beginLogin,
    requestNotificationPermission: () => Timer.requestNotificationPermission(),
    syncTimer: (state) => Timer.syncTimer(state)
  };
})();
