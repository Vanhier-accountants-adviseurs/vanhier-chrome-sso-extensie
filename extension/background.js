importScripts("config.js");

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

chrome.storage.session.setAccessLevel({
  accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS"
}).catch(error => {
  console.error("ChatGPT Auto Login: storage access level fout:", error);
});

// ================================
// Windows App: volledig scherm tijdelijk toestaan
// Rechtsklik op het extensie-icoon (of ⋮ in het puzzelstukmenu).
// ================================
const FULLSCREEN_MENU_ID = "windows-app-fullscreen-toestaan";
const FULLSCREEN_KEY = "windowsAppFullscreenTot";
const FULLSCREEN_DUUR_MS = 60 * 1000;

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.remove(FULLSCREEN_MENU_ID, () => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({
      id: FULLSCREEN_MENU_ID,
      title: "Windows App: volledig scherm 1 minuut toestaan",
      contexts: ["action"]
    });
  });
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId !== FULLSCREEN_MENU_ID) return;

  chrome.storage.local.set({
    [FULLSCREEN_KEY]: Date.now() + FULLSCREEN_DUUR_MS
  });
});

chrome.action.onClicked.addListener(async (tab) => {
  try {
    await startChatGPTLogin(tab.id);
  } catch (error) {
    console.error("ChatGPT Auto Login fout:", error);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "start-chatgpt-login") {
    const tabId = sender.tab?.id;
    if (!tabId) return;

    startChatGPTLogin(tabId).catch(error => {
      console.error("ChatGPT Auto Login fout:", error);
    });
    return;
  }

  if (message?.type === "start-twinfield-login") {
    const tabId = sender.tab?.id;
    if (!tabId) return;

    startTwinfieldLogin(tabId, message.omgeving).catch(async error => {
      console.error("Twinfield Auto Login fout:", error);
      await chrome.storage.session.remove(TWINFIELD_KEY);
      chrome.tabs.sendMessage(tabId, {
        type: "twinfield-fout",
        melding: error.message
      }).catch(() => {});
    });
    return;
  }

  if (message?.type === "get-twinfield-otp") {
    getTwinfieldOtp()
      .then(totpCode => sendResponse({ totpCode }))
      .catch(error => {
        console.error("Twinfield OTP ophalen fout:", error);
        sendResponse({ totpCode: null });
      });

    return true;
  }

  if (message?.type === "get-mochadocs-email") {
    getMochaDocsEmail()
      .then(email => sendResponse({ email }))
      .catch(error => {
        console.error("MochaDocs e-mail ophalen fout:", error);
        sendResponse({ email: null });
      });

    return true;
  }
});

async function startChatGPTLogin(tabId) {
  const loginData = await getLoginData();

  await chrome.storage.session.set({
    chatgptLoginData: loginData
  });

  await chrome.tabs.update(tabId, {
    url: "https://chatgpt.com/auth/logout"
  });

  await sleep(2000);

  await chrome.tabs.update(tabId, {
    url: "https://chatgpt.com/auth/login"
  });
}

// ================================
// Twinfield Auto Login
// Gestart vanaf /start-twinfield-vanhier/ of /start-twinfield-kaaphoorn/
// ================================
const TWINFIELD_KEY = "twinfieldLogin";

async function startTwinfieldLogin(tabId, omgeving) {
  const instellingen = CONFIG.twinfieldOmgevingen[omgeving];

  if (!instellingen) {
    throw new Error(`Onbekende Twinfield-omgeving: ${omgeving}`);
  }

  // Eerst de gegevens ophalen: zonder toegang blijft de gebruiker op de startpagina.
  const data = await callTwinfieldFunction(omgeving, "login");

  if (!data.username || !data.password) {
    throw new Error("Function response mist username/password");
  }

  await chrome.storage.session.set({
    [TWINFIELD_KEY]: {
      omgeving,
      kaart: instellingen.kaart,
      username: data.username,
      password: data.password,
      gestartOp: Date.now()
    }
  });

  await navigateAndWait(tabId, "https://accounting2.twinfield.com/logoff/", 15000);

  await chrome.tabs.update(tabId, {
    url: "https://login.twinfield.com"
  });
}

async function getTwinfieldOtp() {
  const { [TWINFIELD_KEY]: state } = await chrome.storage.session.get(TWINFIELD_KEY);

  if (!state) {
    throw new Error("Geen lopende Twinfield-login");
  }

  // De code wordt pas op het laatste moment opgehaald, zodat hij nog geldig is.
  const data = await callTwinfieldFunction(state.omgeving, "otp");

  if (!data.totpCode) {
    throw new Error("Function response mist totpCode");
  }

  return data.totpCode;
}

async function callTwinfieldFunction(omgeving, onderdeel) {
  const clientId = CONFIG.twinfieldOmgevingen[omgeving]?.clientId;

  if (!clientId || clientId.startsWith("NOG-")) {
    throw new Error(`Geen app-registratie ingesteld voor Twinfield ${omgeving}`);
  }

  // Token van de app-registratie van deze omgeving ("Twinfield - Vanhier" of
  // "Twinfield - Kaap Hoorn"), zodat de aanmelding per omgeving in Entra staat.
  const token = await getAccessTokenCached(`api://${clientId}/access_as_user`, clientId);

  const url = new URL(CONFIG.twinfieldFunctionUrl);
  url.searchParams.set("omgeving", omgeving);
  url.searchParams.set("onderdeel", onderdeel);

  const response = await fetch(url, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json"
    }
  });

  const text = await response.text();

  if (response.status === 403) {
    throw new Error("Je hebt geen toegang tot deze Twinfield-omgeving.");
  }

  if (!response.ok) {
    throw new Error(`Function HTTP ${response.status}: ${text}`);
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

// Tokens hergebruiken binnen hun geldigheid, zodat de tweede aanroep
// (de OTP-code) geen nieuw Microsoft-loginvenster opent.
const tokenCache = {};

async function getAccessTokenCached(scope, clientId = CONFIG.clientId) {
  const cacheKey = `${clientId} ${scope}`;
  const cached = tokenCache[cacheKey];

  if (cached && cached.verlooptOp > Date.now()) {
    return cached.token;
  }

  const token =
    (await getAccessToken(scope, false, clientId)) ||
    (await getAccessToken(scope, true, clientId));

  tokenCache[cacheKey] = {
    token,
    verlooptOp: Date.now() + 5 * 60 * 1000
  };

  return token;
}

async function getLoginData() {
  const token = await getAccessToken(CONFIG.apiScope);

  const response = await fetch(CONFIG.functionUrl, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json"
    }
  });

  const text = await response.text();

  if (!response.ok) {
    throw new Error(`Function HTTP ${response.status}: ${text}`);
  }

  const data = JSON.parse(text);

  if (!data.email || !data.password || !data.totpCode) {
    throw new Error("Function response mist email/password/totpCode");
  }

  return data;
}

async function getAccessToken(scope, interactive = true, clientId = CONFIG.clientId) {
  const redirectUri = chrome.identity.getRedirectURL("entra");
  const state = crypto.randomUUID();
  const verifier = randomString(64);
  const challenge = await pkceChallenge(verifier);

  const authorizeUrl = new URL(
    `https://login.microsoftonline.com/${CONFIG.tenantId}/oauth2/v2.0/authorize`
  );

  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("response_mode", "query");
  authorizeUrl.searchParams.set("scope", `openid profile ${scope}`);
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("code_challenge", challenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");

  let resultUrl;

  try {
    resultUrl = await chrome.identity.launchWebAuthFlow({
      url: authorizeUrl.toString(),
      interactive
    });
  } catch (error) {
    if (!interactive) return null;
    throw error;
  }

  if (!resultUrl) {
    if (!interactive) return null;
    throw new Error("Geen redirect ontvangen van login.microsoftonline.com");
  }

  const result = new URL(resultUrl);

  if (result.searchParams.get("state") !== state) {
    if (!interactive) return null;
    throw new Error("OAuth state mismatch");
  }

  const error = result.searchParams.get("error");
  if (error) {
    if (!interactive) return null;
    throw new Error(result.searchParams.get("error_description") || error);
  }

  const code = result.searchParams.get("code");
  if (!code) {
    if (!interactive) return null;
    throw new Error("Geen authorization code ontvangen");
  }

  const tokenResponse = await fetch(
    `https://login.microsoftonline.com/${CONFIG.tenantId}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        client_id: clientId,
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        scope
      })
    }
  );

  const tokenText = await tokenResponse.text();

  if (!tokenResponse.ok) {
    if (!interactive) return null;
    throw new Error(`Token HTTP ${tokenResponse.status}: ${tokenText}`);
  }

  const tokenData = JSON.parse(tokenText);

  if (!tokenData.access_token) {
    if (!interactive) return null;
    throw new Error("Geen access token ontvangen");
  }

  return tokenData.access_token;
}

const MOCHADOCS_EMAIL_CACHE_TTL = 60 * 60 * 1000;

async function getMochaDocsEmail() {
  const cached = await chrome.storage.session.get("mochadocsEmail");
  const entry = cached.mochadocsEmail;

  if (entry && Date.now() - entry.fetchedAt < MOCHADOCS_EMAIL_CACHE_TTL) {
    return entry.email;
  }

  const email = await fetchGraphEmail();

  await chrome.storage.session.set({
    mochadocsEmail: { email, fetchedAt: Date.now() }
  });

  return email;
}

async function fetchGraphEmail() {
  let token = await getAccessToken(CONFIG.graphScope, false);

  if (!token) {
    console.log("MochaDocs: geen stille Microsoft-sessie gevonden, interactief inloggen");
    token = await getAccessToken(CONFIG.graphScope, true);
  }

  if (!token) {
    return null;
  }

  const response = await fetch(
    "https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName",
    {
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/json"
      }
    }
  );

  if (!response.ok) {
    console.error(`Graph /me HTTP ${response.status}`);
    return null;
  }

  const data = await response.json();
  return data.mail || data.userPrincipalName || null;
}

function randomString(length) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);

  return [...bytes]
    .map(b => chars[b % chars.length])
    .join("");
}

async function pkceChallenge(verifier) {
  const bytes = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  let binary = "";
  for (const byte of new Uint8Array(digest)) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
