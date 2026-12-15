// ================================
// Twinfield Auto Login (service worker)
//
// De gebruiker blijft op de startpagina (/start-twinfield-vanhier/ of
// /start-twinfield-kaaphoorn/) en ziet daar de voortgang. Het inloggen gebeurt
// in een tabblad op de achtergrond ("worker"). Zodra Twinfield geopend is,
// gaat de startpagina naar Twinfield en wordt het achtergrondtabblad gesloten.
//
// Alleen het worker-tabblad krijgt gegevens, en elke stap wordt per login maar
// één keer uitgevoerd (via twinfieldClaim).
// ================================

const TWINFIELD_KEY = "twinfieldLogin";
const TWINFIELD_MAX_DUUR_MS = 4 * 60 * 1000;
const TWINFIELD_LOGOFF_URL = "https://accounting2.twinfield.com/logoff/";
const TWINFIELD_LOGIN_URL = "https://login.twinfield.com";
const TWINFIELD_KLAAR_URL = /^https:\/\/accounting\d*\.twinfield\.com\/(?!logoff)/i;

// Stap in de loginflow -> stap op de voortgangsbalk van de startpagina.
const TWINFIELD_VOORTGANG = {
  wkKnop: "gegevens",
  gebruikersnaam: "gegevens",
  wachtwoord: "gegevens",
  omgeving: "omgeving",
  code: "verifieren"
};

// ---------- State ----------
async function twinfieldState() {
  const result = await chrome.storage.session.get(TWINFIELD_KEY);
  const state = result[TWINFIELD_KEY] || null;

  if (state && Date.now() - state.gestartOp > TWINFIELD_MAX_DUUR_MS) {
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

function twinfieldStatus(startTabId, status) {
  if (!startTabId) return;

  chrome.tabs.sendMessage(startTabId, { type: "twinfield-status", ...status })
    .catch(() => {});
}

async function twinfieldTabSluiten(tabId) {
  if (!tabId) return;
  await chrome.tabs.remove(tabId).catch(() => {});
}

// Een eventuele vorige login stoppen (bijv. na "Opnieuw proberen").
async function twinfieldAfbreken() {
  const result = await chrome.storage.session.get(TWINFIELD_KEY);
  const oud = result[TWINFIELD_KEY];

  await twinfieldWissen();

  if (oud && !oud.handmatig) {
    await twinfieldTabSluiten(oud.workerTabId);
  }
}

// ---------- Starten ----------
async function startTwinfieldLogin(startTabId, omgeving) {
  const instellingen = CONFIG.twinfieldOmgevingen[omgeving];

  if (!instellingen) {
    throw new Error(`Onbekende Twinfield-omgeving: ${omgeving}`);
  }

  await twinfieldAfbreken();

  twinfieldStatus(startTabId, { stap: "toegang" });

  // Eerst de gegevens ophalen: zonder toegang wordt er niets geopend.
  const data = await callTwinfieldFunction(omgeving, "login");

  if (!data.username || !data.password) {
    throw new Error("De server gaf geen inloggegevens terug.");
  }

  twinfieldStatus(startTabId, { stap: "uitloggen" });

  const startTab = await chrome.tabs.get(startTabId);
  const worker = await chrome.tabs.create({
    url: "about:blank",
    active: false,
    windowId: startTab.windowId,
    index: startTab.index + 1,
    openerTabId: startTabId
  });

  await twinfieldOpslaan({
    omgeving,
    kaart: instellingen.kaart,
    username: data.username,
    password: data.password,
    gestartOp: Date.now(),
    startTabId,
    workerTabId: worker.id,
    gedaan: {}
  });

  await navigateAndWait(worker.id, TWINFIELD_LOGOFF_URL, 15000);

  twinfieldStatus(startTabId, { stap: "gegevens" });

  await chrome.tabs.update(worker.id, { url: TWINFIELD_LOGIN_URL });
}

// ---------- Stappen (vanuit het worker-tabblad) ----------
async function twinfieldClaim(sender, stap) {
  const state = await twinfieldState();

  if (!state || state.handmatig || sender.tab?.id !== state.workerTabId) {
    return { ok: false };
  }

  if (state.gedaan[stap]) {
    return { ok: false };
  }

  state.gedaan[stap] = true;
  await twinfieldOpslaan(state);

  const voortgang = TWINFIELD_VOORTGANG[stap];
  if (voortgang) {
    twinfieldStatus(state.startTabId, { stap: voortgang });
  }

  if (stap === "gebruikersnaam") return { ok: true, waarde: state.username };
  if (stap === "wachtwoord") return { ok: true, waarde: state.password };

  if (stap === "code") {
    // De code wordt pas op het laatste moment opgehaald, zodat hij nog geldig is.
    const otp = await callTwinfieldFunction(state.omgeving, "otp");

    if (!otp.totpCode) {
      throw new Error("De server gaf geen verificatiecode terug.");
    }

    return { ok: true, waarde: otp.totpCode };
  }

  return { ok: true };
}

// Laat het worker-tabblad weten of het iets moet doen, en welke omgeving.
async function twinfieldActief(sender) {
  const state = await twinfieldState();

  if (!state || state.handmatig || sender.tab?.id !== state.workerTabId) {
    return { actief: false };
  }

  return { actief: true, kaart: state.kaart };
}

// ---------- Afronden ----------
async function twinfieldAfronden(state, url) {
  await twinfieldWissen();

  twinfieldStatus(state.startTabId, { stap: "openen" });

  await chrome.tabs.update(state.startTabId, { url }).catch(() => {});
  await twinfieldTabSluiten(state.workerTabId);
}

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete") return;

  const state = await twinfieldState();
  if (!state || tabId !== state.workerTabId || state.handmatig) return;

  if (TWINFIELD_KLAAR_URL.test(tab.url || "") && state.gedaan.wachtwoord) {
    await twinfieldAfronden(state, tab.url);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const result = await chrome.storage.session.get(TWINFIELD_KEY);
  const state = result[TWINFIELD_KEY];
  if (!state) return;

  if (tabId === state.startTabId) {
    // Startpagina gesloten: achtergrondlogin stoppen.
    await twinfieldWissen();
    if (!state.handmatig) await twinfieldTabSluiten(state.workerTabId);
    return;
  }

  if (tabId === state.workerTabId && !state.handmatig) {
    await twinfieldWissen();
    twinfieldStatus(state.startTabId, {
      fout: "Het inlogtabblad is gesloten voordat het inloggen klaar was."
    });
  }
});

// ---------- Acties vanaf de startpagina ----------
async function twinfieldActie(sender, actie) {
  const state = await twinfieldState();
  if (!state || sender.tab?.id !== state.startTabId) return;

  if (actie === "tonen") {
    // Gebruiker neemt het over: automatisch invullen stoppen en het tabblad tonen.
    await twinfieldOpslaan({
      ...state,
      username: null,
      password: null,
      handmatig: true
    });

    await chrome.tabs.update(state.workerTabId, { active: true }).catch(() => {});
    twinfieldStatus(state.startTabId, { handmatig: true });
  }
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

// ---------- Berichten ----------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message?.type) {
    case "start-twinfield-login": {
      const startTabId = sender.tab?.id;
      if (!startTabId) return;

      startTwinfieldLogin(startTabId, message.omgeving).catch(async error => {
        console.error("Twinfield Auto Login fout:", error);
        await twinfieldAfbreken();
        twinfieldStatus(startTabId, { fout: error.message });
      });
      return;
    }

    case "twinfield-actief":
      twinfieldActief(sender).then(sendResponse);
      return true;

    case "twinfield-claim":
      twinfieldClaim(sender, message.stap)
        .then(sendResponse)
        .catch(async error => {
          console.error("Twinfield stap fout:", error);
          const state = await twinfieldState();
          if (state) twinfieldStatus(state.startTabId, { fout: error.message, kanTonen: true });
          sendResponse({ ok: false });
        });
      return true;

    case "twinfield-actie":
      twinfieldActie(sender, message.actie);
      return;
  }
});
