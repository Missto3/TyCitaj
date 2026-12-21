(() => {
  const capacitor = window.Capacitor;
  if (!capacitor || typeof capacitor.isNativePlatform !== "function" || !capacitor.isNativePlatform()) return;

  const App = capacitor.registerPlugin("App");
  const Browser = capacitor.registerPlugin("Browser");
  const Timer = capacitor.registerPlugin("TyCitajTimer");
  const pendingLoginKey = "tycitaj-native-login";
  const loginErrorKey = "tycitaj-native-login-error";
  const handledLaunchKey = "tycitaj-native-launch-handled";
  let handlingLogin = false;

  function base64Url(bytes) {
    let binary = "";
    bytes.forEach((value) => { binary += String.fromCharCode(value); });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function randomToken(size = 32) {
    return base64Url(crypto.getRandomValues(new Uint8Array(size)));
  }

  async function beginLogin(options = {}) {
    if (!crypto.subtle) throw new Error("Bezpečné Google prihlásenie vyžaduje HTTPS.");
    sessionStorage.removeItem(loginErrorKey);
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
    // Znova si vyžiadať prístup ku Google Drive (napr. po jeho odobratí v Google účte).
    if (options && options.consent) loginUrl.searchParams.set("consent", "1");
    await Browser.open({ url: loginUrl.toString() });
  }

  async function closeBrowser() {
    try {
      await Browser.close();
    } catch (error) {
      console.warn("Prihlasovacie okno sa nepodarilo zavrieť.", error);
    }
  }

  function checkPendingLoginAfterResume() {
    let pending;
    try {
      pending = JSON.parse(localStorage.getItem(pendingLoginKey) || "null");
    } catch {
      pending = null;
    }
    if (!pending || Date.now() - pending.createdAt > 10 * 60 * 1000) return;

    const expectedState = pending.state;
    setTimeout(() => {
      if (handlingLogin) return;
      let current;
      try {
        current = JSON.parse(localStorage.getItem(pendingLoginKey) || "null");
      } catch {
        current = null;
      }
      if (!current || current.state !== expectedState) return;

      sessionStorage.setItem(
        loginErrorKey,
        "APK sa vrátilo z prihlasovacieho prehliadača, ale nedostalo prihlasovací odkaz. Skús znova a potvrď otvorenie aplikácie."
      );
      localStorage.removeItem(pendingLoginKey);
      void closeBrowser().finally(() => window.location.replace("/?auth=failed"));
    }, 5000);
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
    if (handlingLogin) return;
    if (!pending || pending.state !== state || Date.now() - pending.createdAt > 10 * 60 * 1000) {
      if (pending && Date.now() - pending.createdAt > 10 * 60 * 1000) {
        localStorage.removeItem(pendingLoginKey);
      }
      sessionStorage.setItem(loginErrorKey, "Návrat z Google sa nepodarilo priradiť k prihláseniu v APK. Spusti prihlasovanie znova priamo v APK.");
      await closeBrowser();
      window.location.replace("/?auth=failed");
      return;
    }
    handlingLogin = true;
    try {
      const authError = url.searchParams.get("error");
      if (authError) {
        localStorage.removeItem(pendingLoginKey);
        sessionStorage.removeItem(loginErrorKey);
        await closeBrowser();
        window.location.replace(`/?auth=${encodeURIComponent(authError)}`);
        return;
      }

      const ticket = url.searchParams.get("ticket") || "";
      if (!ticket) {
        localStorage.removeItem(pendingLoginKey);
        sessionStorage.setItem(loginErrorKey, "Google návrat neobsahoval prihlasovací ticket. Skús prihlásenie v APK znova.");
        await closeBrowser();
        window.location.replace("/?auth=failed");
        return;
      }

      const response = await fetch("/api/auth/native/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ ticket, verifier: pending.verifier })
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || `Prihlásenie zlyhalo (${response.status}).`);
      }
      localStorage.removeItem(pendingLoginKey);
      sessionStorage.setItem(
        loginErrorKey,
        "Prihlasovací server prijal návrat, ale aplikácia ešte neoverila reláciu. Ak sa táto správa zobrazí, relácia sa neuložila do APK."
      );
      await closeBrowser();
      window.location.replace("/");
    } catch (error) {
      console.error("Android prihlásenie sa nepodarilo dokončiť:", error);
      sessionStorage.setItem(
        loginErrorKey,
        error instanceof Error ? error.message.slice(0, 300) : "Prihlásenie v APK sa nepodarilo dokončiť."
      );
      localStorage.removeItem(pendingLoginKey);
      await closeBrowser();
      window.location.replace("/?auth=failed");
    } finally {
      handlingLogin = false;
    }
  }

  // Odkaz na zdieľanú poličku (https://<server>/s/<id>) otvorený v appke: ponuka na pridanie poličky.
  function shareIdFromUrl(rawUrl) {
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== "https:" || url.host !== window.location.host) return "";
      // /s/<nazov>-<kód>, /s/<kód> alebo starý /s/<dlhé ID>/<nazov>; kód z odkazu vyhľadá server.
      const match = url.pathname.match(/^\/s\/([A-Za-z0-9_-]{6,120})(?:\/|$)/);
      return match ? match[1] : "";
    } catch {
      return "";
    }
  }

  function openShareLink(rawUrl) {
    const id = shareIdFromUrl(rawUrl);
    if (!id) return false;
    window.location.replace(`/?share=${encodeURIComponent(id)}`);
    return true;
  }

  // Tlačidlá v notifikácii stopiek: tycitaj://timer/pause a tycitaj://timer/stop. Stránka ich vykoná, keď je pripravená.
  function timerActionFromUrl(rawUrl) {
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== "tycitaj:" || url.hostname !== "timer") return "";
      const action = url.pathname.replace(/^\/+/, "");
      return action === "pause" || action === "stop" ? action : "";
    } catch {
      return "";
    }
  }

  function runTimerAction(rawUrl) {
    const action = timerActionFromUrl(rawUrl);
    if (!action) return false;
    sessionStorage.setItem("tycitaj-timer-action", action);
    window.dispatchEvent(new Event("tycitaj-timer-action"));
    return true;
  }

  async function handleAppUrlEvent(event) {
    if (!event || !event.url) return;
    if (openShareLink(event.url) || runTimerAction(event.url)) return;
    await handleAppUrl(event.url);
  }

  // Android returns the same launch URL after every page reload, so each login return is processed only once.
  async function handleLaunchUrl(launch) {
    if (!launch || !launch.url) return;
    // Spustenie odkazom na poličku: spracuje sa raz za beh appky (po presmerovaní sa launch URL vracia znova).
    if (timerActionFromUrl(launch.url)) {
      if (sessionStorage.getItem("tycitaj-native-timer-launch") === launch.url) return;
      sessionStorage.setItem("tycitaj-native-timer-launch", launch.url);
      runTimerAction(launch.url);
      return;
    }
    if (shareIdFromUrl(launch.url)) {
      if (sessionStorage.getItem("tycitaj-native-share-launch") === launch.url) return;
      sessionStorage.setItem("tycitaj-native-share-launch", launch.url);
      openShareLink(launch.url);
      return;
    }
    let state;
    try {
      state = new URL(launch.url).searchParams.get("state") || "";
    } catch {
      return;
    }
    if (localStorage.getItem(handledLaunchKey) === state) return;
    localStorage.setItem(handledLaunchKey, state);
    await handleAppUrl(launch.url);
  }

  const appUrlListener = App.addListener("appUrlOpen", handleAppUrlEvent);
  if (appUrlListener && typeof appUrlListener.catch === "function") {
    appUrlListener.catch((error) => console.error("Android prihlasovací odkaz sa nepodarilo zachytiť:", error));
  }
  const appStateListener = App.addListener("appStateChange", (state) => {
    if (state && state.isActive) checkPendingLoginAfterResume();
  });
  if (appStateListener && typeof appStateListener.catch === "function") {
    appStateListener.catch((error) => console.error("Android návrat do aplikácie sa nepodarilo zachytiť:", error));
  }
  // Systémové späť: kým má appka vlastný záznam v histórii (otvorené okno, iná záložka, prvé späť
  // na Čítaní), spracuje ho index.html cez popstate. Inak appku pošle na plochu. Predvolené
  // správanie WebView sa nepoužije, lebo staršie záznamy (prihlásenie, odkazy) appku nepustili von.
  const backListener = App.addListener("backButton", (event) => {
    const armed = Boolean(history.state && history.state.tycitajOverlay);
    const appRoot = location.pathname === "/" || location.pathname === "/index.html";
    if (armed || (!appRoot && event && event.canGoBack)) {
      history.back();
      return;
    }
    Promise.resolve(App.minimizeApp()).catch(() => App.exitApp());
  });
  if (backListener && typeof backListener.catch === "function") {
    backListener.catch((error) => console.error("Android tlačidlo späť sa nepodarilo zachytiť:", error));
  }
  const launchUrl = App.getLaunchUrl();
  if (launchUrl && typeof launchUrl.then === "function") {
    launchUrl.then(handleLaunchUrl)
      .catch((error) => console.error("Android štartovací odkaz sa nepodarilo načítať:", error));
  }

  const androidAppOffer = document.getElementById("android-app-offer");
  if (androidAppOffer) androidAppOffer.hidden = true;

  window.TycitajAndroid = {
    isNative: true,
    beginLogin,
    requestNotificationPermission: () => Timer.requestNotificationPermission(),
    syncTimer: (state) => Timer.syncTimer(state),
    // Pozastaviť / Pokračovať z notifikácie: Android ich vykoná sám, stránka si udalosti vyzdvihne.
    takeTimerEvents: () => Timer.takeTimerEvents(),
    onTimerAction: (callback) => Timer.addListener("timerAction", callback),
    syncLoanReminders: (reminders) => Timer.syncLoanReminders({ reminders }),
    openAppSettings: () => Timer.openAppSettings(),
    // Farba pásu pod systémovou lištou a svetlé alebo tmavé ikony v nej.
    setSystemBars: (options) => Timer.setSystemBars(options),
    // Widget na ploche: práve čítaná kniha a pokrok.
    syncWidget: (data) => Timer.syncWidget(data),
    saveFile: (options) => Timer.saveFile(options),
    recognizeText: (options) => Timer.recognizeText(options),
    getAppInfo: () => App.getInfo(),
    openExternal: (url) => Browser.open({ url })
  };
})();
