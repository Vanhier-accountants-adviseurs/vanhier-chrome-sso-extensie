// ================================
// Twinfield Auto Login (service worker)
//
// Gestart vanaf /start-twinfield-vanhier/ of /start-twinfield-kaaphoorn/.
// De startpagina toont alleen "Toegang controleren". Daarna gaat hetzelfde
// tabblad naar Twinfield (uitloggen, inloggen) en vult twinfield.js de
// loginschermen in.
//
// Alleen dit tabblad krijgt gegevens, en elke stap wordt per login maar één
// keer uitgevoerd (via twinfieldClaim).
// ================================

const TWINFIELD_KEY = "twinfieldLogin";
const TWINFIELD_MAX_DUUR_MS = 4 * 60 * 1000;
const TWINFIELD_LOGOFF_URL = "https://accounting2.twinfield.com/logoff/";
const TWINFIELD_LOGIN_URL = "https://login.twinfield.com";
const TWINFIELD_KLAAR_URL = /^https:\/\/accounting\d*\.twinfield\.com\/(?!logoff)/i;

// ---------- State ----------
async function twinfieldState() {
  const result = await chrome.storage.session.get(TWINFIELD_KEY);
  const state = result[TWINFIELD_KEY] || null;

  if (state && Date.now() - state.gestartOp > TWINFIELD_MAX_DUUR_MS) {
    await twinfieldWissen();
    return null;
  }

  return state;
}

async function twinfieldOpslaan(state) {
  await chrome.storage.session.set({ [TWINFIELD_KEY]: state });
}

async function twinfieldWissen() {
  await chrome.storage.session.remove(TWINFIELD_KEY);
}

// Starttijd van de huidige login, voor de tijdmeting per stap.
let twinfieldStartTijd = Date.now();

function twinfieldLog(tekst) {
  console.log(`Twinfield: ${tekst} na ${((Date.now() - twinfieldStartTijd) / 1000).toFixed(1)} s`);
}

function twinfieldStatus(tabId, status) {
  twinfieldLog(JSON.stringify(status));

  chrome.tabs.sendMessage(tabId, {
    type: "twinfield-status",
    ms: Date.now() - twinfieldStartTijd,
    ...status
  }).catch(() => {});
}

// ---------- Starten ----------
async function startTwinfieldLogin(tabId, omgeving) {
  const instellingen = CONFIG.twinfieldOmgevingen[omgeving];

  if (!instellingen) {
    throw new Error(`Onbekende Twinfield-omgeving: ${omgeving}`);
  }

  await twinfieldWissen();

  twinfieldStartTijd = Date.now();
  twinfieldOtpVooraf = null;
  twinfieldStatus(tabId, { stap: "toegang" });

  // Gegevens ophalen: zonder toegang blijft de gebruiker op de startpagina.
  const data = await callTwinfieldFunction(omgeving, "login");

  if (!data.username || !data.password) {
    throw new Error("De server gaf geen inloggegevens terug.");
  }

  await twinfieldOpslaan({
    omgeving,
    kaart: instellingen.kaart,
    username: data.username,
    password: data.password,
    // Zonder authenticator-sleutel vult de gebruiker de code zelf in.
    heeftSleutel: data.heeftSleutel !== false,
    gestartOp: Date.now(),
    tabId,
    gedaan: {}
  });

  twinfieldStatus(tabId, { stap: "doorsturen" });

  await navigateAndWait(tabId, TWINFIELD_LOGOFF_URL, 15000);
  twinfieldLog("uitgelogd");

  await chrome.tabs.update(tabId, { url: TWINFIELD_LOGIN_URL });
}

// ---------- Verificatiecode ----------
// De code wordt al opgehaald zodra de omgeving gekozen wordt, zodat hij klaar
// ligt als het codeveld verschijnt. Alleen gebruiken als hij nog minstens
// 3 seconden geldig is; anders een nieuwe ophalen.
let twinfieldOtpVooraf = null;

function twinfieldOtpOphalen(omgeving) {
  const promise = callTwinfieldFunction(omgeving, "otp").then(otp => {
    if (otp.handmatig) return { code: null, opgehaaldOp: Date.now() };
    if (!otp.totpCode) throw new Error("De server gaf geen verificatiecode terug.");
    return { code: otp.totpCode, opgehaaldOp: Date.now() };
  });
  promise.catch(() => {});
  return promise;
}

function twinfieldOtpNogGeldig({ opgehaaldOp }) {
  const nu = Date.now();
  return Math.floor(nu / 30000) === Math.floor(opgehaaldOp / 30000) &&
    30000 - (nu % 30000) > 3000;
}

async function twinfieldOtp(omgeving) {
  if (twinfieldOtpVooraf) {
    try {
      const vooraf = await twinfieldOtpVooraf;
      twinfieldOtpVooraf = null;
      if (vooraf.code === null || twinfieldOtpNogGeldig(vooraf)) return vooraf.code;
    } catch {
      twinfieldOtpVooraf = null;
    }
  }

  return (await twinfieldOtpOphalen(omgeving)).code;
}

// ---------- Stappen (vanuit het tabblad) ----------
async function twinfieldClaim(sender, stap) {
  const state = await twinfieldState();

  if (!state || sender.tab?.id !== state.tabId || state.gedaan[stap]) {
    return { ok: false };
  }

  state.gedaan[stap] = true;
  await twinfieldOpslaan(state);
  twinfieldLog(stap);

  if (stap === "gebruikersnaam") return { ok: true, waarde: state.username };
  if (stap === "wachtwoord") return { ok: true, waarde: state.password };

  if (stap === "omgeving" && state.heeftSleutel) {
    twinfieldOtpVooraf = twinfieldOtpOphalen(state.omgeving);
  }

  if (stap === "code") {
    const code = state.heeftSleutel ? await twinfieldOtp(state.omgeving) : null;
    // Geen sleutel: de gebruiker vult de code zelf in.
    return code ? { ok: true, waarde: code } : { ok: true, handmatig: true };
  }

  return { ok: true };
}

async function twinfieldActief(sender) {
  const state = await twinfieldState();

  if (!state || sender.tab?.id !== state.tabId) {
    return { actief: false };
  }

  return { actief: true, kaart: state.kaart };
}

// ---------- Afronden ----------
// Zodra Twinfield geladen is, de gegevens direct wissen.
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete") return;

  const result = await chrome.storage.session.get(TWINFIELD_KEY);
  const state = result[TWINFIELD_KEY];
  if (!state || tabId !== state.tabId) return;

  if (TWINFIELD_KLAAR_URL.test(tab.url || "") && state.gedaan.wachtwoord) {
    twinfieldLog("Twinfield geopend");
    await twinfieldWissen();
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const result = await chrome.storage.session.get(TWINFIELD_KEY);
  if (result[TWINFIELD_KEY]?.tabId === tabId) {
    await twinfieldWissen();
  }
});

// ---------- Persoonlijke gegevens ----------
// De server antwoordt 409 als de gebruiker op "persoonlijk" staat en nog niets
// heeft ingevuld. De startpagina toont dan een formulier.
class TwinfieldInstellen extends Error {
  constructor(username) {
    super("Persoonlijke gegevens nog niet ingevuld");
    this.username = username || "";
  }
}

// Formulier tonen om de gegevens aan te passen (startpagina met ?wijzigen=1).
async function wijzigTwinfieldGegevens(tabId, omgeving) {
  twinfieldStartTijd = Date.now();
  twinfieldStatus(tabId, { stap: "toegang" });

  const status = await callTwinfieldFunction(omgeving, "status");
  twinfieldStatus(tabId, {
    instellen: true,
    wijzigen: true,
    modus: status.modus,
    username: status.username || ""
  });
}

async function slaTwinfieldGegevensOp(tabId, omgeving, invoer) {
  const clientId = CONFIG.twinfieldOmgevingen[omgeving]?.clientId;
  if (!clientId) throw new Error(`Onbekende Twinfield-omgeving: ${omgeving}`);

  const token = await getAccessTokenCached(`api://${clientId}/access_as_user`, clientId);
  const url = new URL(CONFIG.twinfieldFunctionUrl.replace(/GetTwinfieldLogin$/, "TwinfieldGegevens"));
  url.searchParams.set("omgeving", omgeving);

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        username: invoer.username,
        password: invoer.password,
        sleutel: invoer.sleutel
      })
    });
  } catch {
    throw new Error("De inlogserver is niet bereikbaar.");
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    twinfieldStatus(tabId, { formulierFout: data.error || `Opslaan mislukt (${response.status}).` });
    return;
  }

  twinfieldLog("gegevens opgeslagen");
  await startTwinfieldLogin(tabId, omgeving);
}

// ---------- Function ----------
async function callTwinfieldFunction(omgeving, onderdeel) {
  const clientId = CONFIG.twinfieldOmgevingen[omgeving]?.clientId;

  if (!clientId || clientId.startsWith("NOG-")) {
    throw new Error(`Geen app-registratie ingesteld voor Twinfield ${omgeving}.`);
  }

  // Token van de app-registratie van deze omgeving ("Twinfield - Vanhier" of
  // "Twinfield - Kaap Hoorn"), zodat de aanmelding per omgeving in Entra staat.
  const token = await getAccessTokenCached(`api://${clientId}/access_as_user`, clientId);

  const url = new URL(CONFIG.twinfieldFunctionUrl);
  url.searchParams.set("omgeving", omgeving);
  url.searchParams.set("onderdeel", onderdeel);

  let response;

  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/json"
      }
    });
  } catch {
    throw new Error("De inlogserver is niet bereikbaar.");
  }

  const text = await response.text();

  if (response.status === 409) {
    let data = {};
    try { data = JSON.parse(text); } catch {}
    throw new TwinfieldInstellen(data.username);
  }

  if (response.status === 401 || response.status === 403) {
    throw new Error("Je hebt geen toegang tot deze Twinfield-omgeving.");
  }

  if (!response.ok) {
    throw new Error(`De inlogserver gaf een fout (${response.status}).`);
  }

  return JSON.parse(text);
}

// Navigeert de tab en wacht tot de nieuwe pagina (inclusief redirects) geladen is.
function navigateAndWait(tabId, url, timeout) {
  return new Promise((resolve, reject) => {
    let gestart = false;
    let klaar = false;

    const stop = () => {
      if (klaar) return;
      klaar = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };

    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status === "loading") gestart = true;
      if (changeInfo.status === "complete" && gestart) stop();
    };

    const timer = setTimeout(stop, timeout);

    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.update(tabId, { url }).catch(error => {
      stop();
      reject(error);
    });
  });
}

async function twinfieldStartFout(tabId, error) {
  await twinfieldWissen();

  if (error instanceof TwinfieldInstellen) {
    twinfieldStatus(tabId, { instellen: true, username: error.username });
    return;
  }

  console.error("Twinfield Auto Login fout:", error);
  twinfieldStatus(tabId, { fout: error.message });
}

// ---------- Berichten ----------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message?.type) {
    case "start-twinfield-login": {
      const tabId = sender.tab?.id;
      if (!tabId) return;

      startTwinfieldLogin(tabId, message.omgeving).catch(error => twinfieldStartFout(tabId, error));
      return;
    }

    case "twinfield-wijzigen": {
      const tabId = sender.tab?.id;
      if (!tabId) return;

      wijzigTwinfieldGegevens(tabId, message.omgeving).catch(error => twinfieldStartFout(tabId, error));
      return;
    }

    case "twinfield-gegevens-opslaan": {
      const tabId = sender.tab?.id;
      if (!tabId) return;

      slaTwinfieldGegevensOp(tabId, message.omgeving, message.gegevens || {})
        .catch(error => twinfieldStartFout(tabId, error));
      return;
    }

    case "twinfield-actief":
      twinfieldActief(sender).then(sendResponse);
      return true;

    case "twinfield-claim":
      twinfieldClaim(sender, message.stap)
        .then(sendResponse)
        .catch(error => {
          console.error("Twinfield stap fout:", error);
          sendResponse({ ok: false });
        });
      return true;
  }
});
