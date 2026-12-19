// Twinfield-beheer: per omgeving zien wie toegang heeft, kiezen tussen
// persoonlijke en algemene inlog, en persoonlijke gegevens bekijken of instellen.
//
// Aanmelden met Microsoft (authorization code + PKCE) via de app-registratie
// "Twinfield - Beheer". Alleen leden van de toegewezen groep krijgen een token.
(() => {
  const CFG = window.TWINFIELD_BEHEER;
  const REDIRECT = `${location.origin}${location.pathname}`;
  const SCOPE = `api://${CFG.clientId}/access_as_user openid profile`;
  const AUTH = `https://login.microsoftonline.com/${CFG.tenantId}/oauth2/v2.0`;
  const TOKEN_KEY = "twinfieldBeheerToken";
  const OMGEVINGEN = { vanhier: "Vanhier BV", kaaphoorn: "Kaap Hoorn" };

  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...kinderen) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v);
    }
    for (const kind of kinderen.flat()) if (kind != null) e.append(kind);
    return e;
  };

  let tab = "vanhier";
  let gebruikers = [];
  const namen = new Map(); // oid -> naam, voor het logboek

  // ---------- Aanmelden ----------
  const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  async function aanmelden() {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
    sessionStorage.setItem("pkce", JSON.stringify({ verifier, state }));

    const url = new URL(`${AUTH}/authorize`);
    url.search = new URLSearchParams({
      client_id: CFG.clientId,
      response_type: "code",
      redirect_uri: REDIRECT,
      response_mode: "query",
      scope: SCOPE,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "select_account"
    });
    location.assign(url);
  }

  async function verwerkTerugkeer() {
    const p = new URLSearchParams(location.search);
    if (!p.has("code") && !p.has("error")) return;

    history.replaceState(null, "", REDIRECT);
    const pkce = JSON.parse(sessionStorage.getItem("pkce") || "null");
    sessionStorage.removeItem("pkce");

    if (p.has("error")) {
      throw new Error(p.get("error_description")?.split("\n")[0] || p.get("error"));
    }
    if (!pkce || p.get("state") !== pkce.state) throw new Error("Aanmelden mislukt (ongeldige status). Probeer opnieuw.");

    const response = await fetch(`${AUTH}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: CFG.clientId,
        grant_type: "authorization_code",
        code: p.get("code"),
        redirect_uri: REDIRECT,
        code_verifier: pkce.verifier,
        scope: SCOPE
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error_description?.split("\n")[0] || "Aanmelden mislukt.");

    sessionStorage.setItem(TOKEN_KEY, JSON.stringify({
      token: data.access_token,
      verlooptOp: Date.now() + (data.expires_in - 60) * 1000
    }));
  }

  function token() {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || "null");
    return t && t.verlooptOp > Date.now() ? t.token : null;
  }

  function claims() {
    try {
      return JSON.parse(atob(token().split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    } catch {
      return {};
    }
  }

  function afmelden() {
    sessionStorage.removeItem(TOKEN_KEY);
    location.assign(`${AUTH}/logout?post_logout_redirect_uri=${encodeURIComponent(REDIRECT)}`);
  }

  // ---------- API ----------
  async function api(pad, { method = "GET", body } = {}) {
    const t = token();
    if (!t) return toonAanmelden();

    const response = await fetch(`${CFG.apiBasis}/beheer/${pad}`, {
      method,
      headers: {
        Authorization: `Bearer ${t}`,
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });

    const data = await response.json().catch(() => ({}));

    if (response.status === 401 || response.status === 403) {
      sessionStorage.removeItem(TOKEN_KEY);
      toonAanmelden("Je hebt geen toegang tot het beheer, of je sessie is verlopen.");
      throw new Error("geen toegang");
    }
    if (!response.ok) throw new Error(data.error || `Fout ${response.status}`);
    return data;
  }

  // ---------- Weergave ----------
  let toastTimer;
  function toast(tekst, fout = false) {
    const t = $("toast");
    t.textContent = tekst;
    t.className = fout ? "toast fout" : "toast";
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  function toonAanmelden(fout) {
    $("beheer").hidden = true;
    $("laden").hidden = true;
    $("aanmelden").hidden = false;
    $("ingelogd-als").hidden = true;
    $("afmelden").hidden = true;
    $("aanmeld-fout").hidden = !fout;
    $("aanmeld-fout").textContent = fout || "";
  }

  const datum = (iso) => iso
    ? new Date(iso).toLocaleString("nl-NL", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : null;

  function verborgen(heeft) {
    return heeft ? el("span", { class: "mono", text: "••••••••" }) : el("span", { class: "gedempt", text: "Niet ingevuld" });
  }

  // Geen sleutel maar wel ingelogd: de gebruiker vult de code zelf in.
  function sleutelCel(g) {
    if (g.heeftSleutel) return verborgen(true);
    if (g.username && g.heeftWachtwoord) return el("span", { class: "gedempt", text: "Code handmatig" });
    return verborgen(false);
  }

  function rij(g) {
    const tr = el("tr");
    const wwCel = el("td", {}, verborgen(g.heeftWachtwoord));
    const slCel = el("td", {}, sleutelCel(g));
    const persoonlijk = g.modus !== "algemeen";
    const ingesteld = g.username && g.heeftWachtwoord;

    const modusKnop = (modus, tekst) => el("button", {
      type: "button",
      "aria-pressed": String(g.modus === modus || (modus === "persoonlijk" && persoonlijk)),
      text: tekst,
      onclick: () => zetModus(g, modus)
    });

    tr.append(
      el("td", {},
        el("div", { class: "naam" }, g.naam || g.email || g.oid,
          g.heeftToegang ? null : el("span", { class: "label grijs", text: "Geen toegang meer" })),
        el("div", { class: "email", text: g.email || "" })),
      el("td", {},
        el("div", { class: "keuze", role: "group", "aria-label": "Inlog" },
          modusKnop("persoonlijk", "Persoonlijk"),
          modusKnop("algemeen", "Algemeen")),
        persoonlijk && !ingesteld
          ? el("div", { class: "email status-nee", text: "Vult zelf in bij eerste keer" })
          : null),
      el("td", {}, g.username ? el("span", { class: "mono", text: g.username }) : el("span", { class: "gedempt", text: "Niet ingevuld" })),
      wwCel,
      slCel,
      el("td", { class: "email", text: datum(g.laatstGezien) || "Nog nooit" }),
      el("td", {},
        el("div", { class: "acties" },
          el("button", {
            class: "klein-knop", type: "button", text: "Tonen",
            disabled: !(g.heeftWachtwoord || g.heeftSleutel),
            onclick: (e) => tonen(g, wwCel, slCel, e.currentTarget)
          }),
          el("button", { class: "klein-knop", type: "button", text: "Bewerken", onclick: () => bewerken(g) }),
          el("button", {
            class: "klein-knop gevaar-tekst", type: "button", text: "Wissen",
            disabled: !(g.username || g.heeftWachtwoord || g.heeftSleutel),
            onclick: () => wissen(g)
          })))
    );
    return tr;
  }

  function tekenGebruikers() {
    const zoek = $("zoek").value.trim().toLowerCase();
    const lijst = gebruikers.filter(g => !zoek ||
      `${g.naam} ${g.email} ${g.username}`.toLowerCase().includes(zoek));

    $("gebruikers").replaceChildren(...lijst.map(rij));
    $("leeg").hidden = lijst.length > 0;

    const metToegang = gebruikers.filter(g => g.heeftToegang).length;
    const persoonlijk = gebruikers.filter(g => g.modus !== "algemeen");
    const ingesteld = persoonlijk.filter(g => g.username && g.heeftWachtwoord).length;
    $("samenvatting").replaceChildren(
      el("span", {}, el("strong", { text: String(metToegang) }), " met toegang"),
      el("span", {}, el("strong", { text: String(persoonlijk.length) }), " persoonlijk, waarvan ",
        el("strong", { text: String(ingesteld) }), " ingevuld"),
      el("span", {}, el("strong", { text: String(gebruikers.length - persoonlijk.length) }), " algemeen")
    );
  }

  async function laadGebruikers() {
    $("laden").hidden = false;
    try {
      const data = await api(`gebruikers?omgeving=${tab}`);
      gebruikers = data.gebruikers || [];
      gebruikers.forEach(g => namen.set(g.oid, g.naam || g.email));
      $("waarschuwing").hidden = !data.waarschuwing;
      $("waarschuwing").textContent = data.waarschuwing || "";
      tekenGebruikers();
    } catch (error) {
      if (error.message !== "geen toegang") toast(error.message, true);
    } finally {
      $("laden").hidden = true;
    }
  }

  const ACTIES = {
    modus: "Inlog gewijzigd", gegevens: "Gegevens ingesteld", getoond: "Gegevens getoond",
    gewist: "Gegevens gewist", algemeen: "Algemene inlog ingesteld"
  };

  let logregels = [];

  function tekenLogboek() {
    const zoek = $("zoek").value.trim().toLowerCase();
    const rijen = logregels
      .filter(r => !zoek || `${namen.get(r.oid) || ""} ${r.door}`.toLowerCase().includes(zoek))
      .map(r => el("tr", {},
        el("td", { class: "email", text: datum(r.tijd) }),
        el("td", { text: ACTIES[r.actie] || r.actie }),
        el("td", { text: r.omgeving === "alle" ? "Alle omgevingen" : OMGEVINGEN[r.omgeving] || r.omgeving || "" }),
        el("td", { text: r.oid ? namen.get(r.oid) || r.oid : "Algemene inlog" }),
        el("td", { class: "email", text: r.door || "" }),
        el("td", { class: "email", text: r.details || "" })));
    $("logboek").replaceChildren(...rijen);
  }

  async function laadLogboek() {
    $("laden").hidden = false;
    try {
      // Namen van beide omgevingen, zodat het logboek leesbaar is.
      const lijsten = await Promise.all(Object.keys(OMGEVINGEN).map(o =>
        api(`gebruikers?omgeving=${o}`).catch(() => ({ gebruikers: [] }))));
      lijsten.forEach(d => (d.gebruikers || []).forEach(g => namen.set(g.oid, g.naam || g.email)));

      logregels = (await api("logboek")).regels || [];
      tekenLogboek();
    } catch (error) {
      if (error.message !== "geen toegang") toast(error.message, true);
    } finally {
      $("laden").hidden = true;
    }
  }

  // ---------- Algemene inlog ----------
  let algemeen = null;

  function tekenAlgemeen() {
    const a = algemeen;
    $("algemeen-username").replaceChildren(a.username ? el("span", { class: "mono", text: a.username }) : el("span", { class: "gedempt", text: "Niet ingevuld" }));
    $("algemeen-password").replaceChildren(verborgen(a.heeftWachtwoord));
    $("algemeen-sleutel").replaceChildren(a.heeftSleutel ? verborgen(true) : el("span", { class: "gedempt", text: "Code handmatig" }));
    $("algemeen-bijgewerkt").textContent = a.bron === "beheer"
      ? `${datum(a.bijgewerktOp)} door ${a.bijgewerktDoor}`
      : "Uit de Azure-instellingen (nog niet hier ingesteld)";
    $("algemeen-tonen").textContent = "Tonen";
    delete $("algemeen-tonen").dataset.zichtbaar;
    $("algemeen-tonen").disabled = !(a.heeftWachtwoord || a.heeftSleutel);
  }

  async function laadAlgemeen() {
    try {
      algemeen = await api("algemeen");
      tekenAlgemeen();
    } catch (error) {
      if (error.message !== "geen toegang") toast(error.message, true);
    }
  }

  $("algemeen-tonen").addEventListener("click", async () => {
    const knop = $("algemeen-tonen");
    if (knop.dataset.zichtbaar) return tekenAlgemeen();

    knop.disabled = true;
    try {
      const { password, sleutel } = await api("algemeen-tonen", { method: "POST", body: {} });
      $("algemeen-password").replaceChildren(el("span", { class: "mono", text: password }));
      $("algemeen-sleutel").replaceChildren(el("span", { class: "mono", text: sleutel }));
      knop.textContent = "Verbergen";
      knop.dataset.zichtbaar = "1";
      setTimeout(() => { if (knop.dataset.zichtbaar) tekenAlgemeen(); }, 30000);
    } catch (error) {
      if (error.message !== "geen toegang") toast(error.message, true);
    } finally {
      knop.disabled = false;
    }
  });

  $("algemeen-bewerken").addEventListener("click", () => {
    bewerkt = { algemeen: true, username: algemeen.username };
    $("bewerk-titel").textContent = "Algemene inlog bewerken";
    $("bewerk-sub").textContent = "Geldt voor iedereen op Algemeen, in Vanhier BV en Kaap Hoorn";
    $("bewerk-username").value = algemeen.username || "";
    $("bewerk-password").value = "";
    $("bewerk-sleutel").value = "";
    $("bewerk-password").placeholder = "Leeg laten om niet te wijzigen";
    $("bewerk-sleutel").placeholder = "Leeg laten om niet te wijzigen";
    $("bewerk-fout").hidden = true;
    $("bewerk-dialoog").showModal();
    $("bewerk-username").focus();
  });

  function kiesTab(nieuw) {
    tab = nieuw;
    document.querySelectorAll("[data-tab]").forEach(b =>
      b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    const logboek = tab === "logboek";
    $("gebruikers-kaart").hidden = logboek;
    $("algemeen-kaart").hidden = logboek || !algemeen;
    $("logboek-kaart").hidden = !logboek;
    $("waarschuwing").hidden = true;
    $("zoek").placeholder = logboek ? "Zoek op gebruiker of beheerder" : "Zoek op naam of e-mail";
    if (logboek) laadLogboek(); else laadGebruikers();
  }

  // ---------- Acties ----------
  const basis = (g) => ({ omgeving: tab, oid: g.oid, naam: g.naam, email: g.email });

  async function zetModus(g, modus) {
    if (g.modus === modus) return;
    try {
      await api("modus", { method: "POST", body: { ...basis(g), modus } });
      g.modus = modus;
      tekenGebruikers();
      toast(`${g.naam || g.email} gebruikt nu de ${modus === "algemeen" ? "algemene" : "persoonlijke"} inlog.`);
    } catch (error) {
      if (error.message !== "geen toegang") toast(error.message, true);
    }
  }

  // Tonen haalt wachtwoord en sleutel op (en wordt gelogd); na 30 seconden,
  // of bij nogmaals klikken, worden ze weer verborgen.
  async function tonen(g, wwCel, slCel, knop) {
    const verberg = () => {
      clearTimeout(Number(knop.dataset.timer));
      delete knop.dataset.zichtbaar;
      wwCel.replaceChildren(verborgen(g.heeftWachtwoord));
      slCel.replaceChildren(sleutelCel(g));
      knop.textContent = "Tonen";
    };

    if (knop.dataset.zichtbaar) return verberg();

    knop.disabled = true;
    try {
      const { password, sleutel } = await api("tonen", { method: "POST", body: basis(g) });
      wwCel.replaceChildren(password ? el("span", { class: "mono", text: password }) : verborgen(false));
      slCel.replaceChildren(sleutel ? el("span", { class: "mono", text: sleutel }) : verborgen(false));
      knop.textContent = "Verbergen";
      knop.disabled = false;
      knop.dataset.zichtbaar = "1";
      knop.dataset.timer = String(setTimeout(verberg, 30000));
    } catch (error) {
      knop.disabled = false;
      if (error.message !== "geen toegang") toast(error.message, true);
    }
  }

  let bewerkt = null;

  function bewerken(g) {
    bewerkt = g;
    $("bewerk-titel").textContent = g.username || g.heeftWachtwoord ? "Gegevens bewerken" : "Gegevens instellen";
    $("bewerk-sub").textContent = `${g.naam || g.email} · ${OMGEVINGEN[tab]}`;
    $("bewerk-username").value = g.username || "";
    $("bewerk-password").value = "";
    $("bewerk-sleutel").value = "";
    $("bewerk-password").placeholder = g.heeftWachtwoord ? "Leeg laten om niet te wijzigen" : "";
    $("bewerk-sleutel").placeholder = g.heeftSleutel ? "Leeg laten om niet te wijzigen" : "";
    $("bewerk-fout").hidden = true;
    $("bewerk-dialoog").showModal();
    $("bewerk-username").focus();
  }

  $("bewerk-formulier").addEventListener("submit", async (event) => {
    event.preventDefault();
    const g = bewerkt;
    const invoer = {
      username: $("bewerk-username").value.trim(),
      password: $("bewerk-password").value,
      sleutel: $("bewerk-sleutel").value.replace(/[\s-]+/g, "").toUpperCase()
    };
    if (invoer.username === (g.username || "")) delete invoer.username;
    if (!invoer.password) delete invoer.password;
    if (!invoer.sleutel) delete invoer.sleutel;

    if (!Object.keys(invoer).length) {
      $("bewerk-fout").textContent = "Er is niets gewijzigd.";
      $("bewerk-fout").hidden = false;
      return;
    }

    $("bewerk-opslaan").disabled = true;
    try {
      if (g.algemeen) {
        await api("algemeen", { method: "POST", body: invoer });
        $("bewerk-dialoog").close();
        toast("Algemene inlog opgeslagen.");
        await laadAlgemeen();
        return;
      }
      await api("gegevens", { method: "POST", body: { ...basis(g), ...invoer } });
      $("bewerk-dialoog").close();
      toast("Gegevens opgeslagen.");
      await laadGebruikers();
    } catch (error) {
      $("bewerk-fout").textContent = error.message;
      $("bewerk-fout").hidden = false;
    } finally {
      $("bewerk-opslaan").disabled = false;
    }
  });

  function wissen(g) {
    $("bevestig-titel").textContent = "Gegevens wissen?";
    $("bevestig-tekst").textContent =
      `De persoonlijke Twinfield-gegevens van ${g.naam || g.email} voor ${OMGEVINGEN[tab]} worden gewist. ` +
      (g.modus === "algemeen" ? "Deze gebruiker gebruikt nu de algemene inlog." : "Bij de volgende keer inloggen moet hij ze opnieuw invullen.");
    const dialoog = $("bevestig-dialoog");
    dialoog.returnValue = "";
    dialoog.showModal();
    dialoog.addEventListener("close", async () => {
      if (dialoog.returnValue !== "ja") return;
      try {
        await api("wissen", { method: "POST", body: basis(g) });
        toast("Gegevens gewist.");
        await laadGebruikers();
      } catch (error) {
        if (error.message !== "geen toegang") toast(error.message, true);
      }
    }, { once: true });
  }

  // ---------- Start ----------
  document.querySelectorAll("[data-sluit]").forEach(b =>
    b.addEventListener("click", () => b.closest("dialog").close()));
  document.querySelectorAll("[data-tab]").forEach(b =>
    b.addEventListener("click", () => kiesTab(b.dataset.tab)));
  $("zoek").addEventListener("input", () => (tab === "logboek" ? tekenLogboek() : tekenGebruikers()));
  $("aanmeld-knop").addEventListener("click", aanmelden);
  $("afmelden").addEventListener("click", afmelden);

  (async () => {
    try {
      await verwerkTerugkeer();
    } catch (error) {
      return toonAanmelden(error.message);
    }

    if (!token()) return toonAanmelden();

    $("aanmelden").hidden = true;
    $("beheer").hidden = false;
    $("ingelogd-als").textContent = claims().name || claims().preferred_username || "";
    $("ingelogd-als").hidden = false;
    $("afmelden").hidden = false;
    kiesTab("vanhier");
    await laadAlgemeen();
    $("algemeen-kaart").hidden = tab === "logboek";
  })();
})();
