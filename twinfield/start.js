// Startpagina Twinfield: toont de voortgang die de Chrome-extensie doorgeeft.
// De extensie stuurt "vanhier-twinfield-status" (JSON-tekst) en luistert naar
// "vanhier-twinfield-actie" ("tonen").
(() => {
  const STAPPEN = [
    { id: "toegang", label: "Toegang controleren", tekst: "Je toegang wordt gecontroleerd. De eerste keer kan er een Microsoft-venster openen om je aan te melden." },
    { id: "uitloggen", label: "Vorige sessie afsluiten", tekst: "Een eventuele vorige Twinfield-sessie wordt afgesloten." },
    { id: "gegevens", label: "Inloggegevens invoeren", tekst: "Je wordt aangemeld bij Wolters Kluwer." },
    { id: "omgeving", label: "Omgeving kiezen", tekst: "De omgeving {omgeving} wordt gekozen." },
    { id: "verifieren", label: "Verifiëren", tekst: "De verificatiecode wordt ingevuld." },
    { id: "openen", label: "Twinfield openen", tekst: "Gelukt. Twinfield wordt geopend." }
  ];

  const TRAAG_MS = 25000;
  const GEEN_EXTENSIE_MS = 4000;

  const omgeving = document.body.dataset.omgevingNaam;
  const lijst = document.getElementById("stappen");
  const status = document.getElementById("status");
  const fout = document.getElementById("fout");
  const foutTekst = document.getElementById("fout-tekst");
  const traag = document.getElementById("traag");
  const geenExtensie = document.getElementById("geen-extensie");
  const voet = document.getElementById("voet");
  const knopTonen = [...document.querySelectorAll("[data-actie='tonen']")];

  let huidig = -1;
  let extensieGezien = false;
  let traagTimer = null;
  let afgerond = false;

  // Lijst opbouwen
  for (const stap of STAPPEN) {
    const li = document.createElement("li");
    li.className = "stap";
    li.dataset.stap = stap.id;
    li.innerHTML = `<span class="bol" aria-hidden="true"></span><span></span>`;
    li.lastElementChild.textContent = stap.label;
    lijst.appendChild(li);
  }

  const items = [...lijst.children];

  function zetStatus(tekst) {
    status.textContent = tekst.replace("{omgeving}", omgeving);
  }

  function wachtOpVoortgang() {
    clearTimeout(traagTimer);
    traag.hidden = true;
    if (afgerond) return;
    traagTimer = setTimeout(() => {
      // Pas tonen als er een inlogtabblad is (vanaf "Vorige sessie afsluiten").
      if (huidig >= 1 && fout.hidden) traag.hidden = false;
    }, TRAAG_MS);
  }

  function naarStap(id) {
    const index = STAPPEN.findIndex(s => s.id === id);
    if (index < 0 || index < huidig) return;

    huidig = index;
    items.forEach((li, i) => {
      li.classList.toggle("klaar", i < index || (id === "openen" && i === index));
      li.classList.toggle("bezig", i === index && id !== "openen");
      li.classList.remove("fout");
      li.removeAttribute("aria-current");
    });
    items[index].setAttribute("aria-current", "step");

    zetStatus(STAPPEN[index].tekst);

    if (id === "openen") {
      afgerond = true;
      clearTimeout(traagTimer);
      traag.hidden = true;
    } else {
      wachtOpVoortgang();
    }
  }

  function toonFout(melding, kanTonen) {
    afgerond = true;
    clearTimeout(traagTimer);
    traag.hidden = true;

    const index = Math.max(huidig, 0);
    items.forEach((li, i) => li.classList.toggle("bezig", false));
    items[index].classList.add("fout");

    voet.hidden = true;
    zetStatus("Het inloggen is niet gelukt.");
    foutTekst.textContent = melding;
    fout.hidden = false;

    // "Inlogscherm tonen" heeft alleen zin als er al een inlogtabblad is.
    const tonen = kanTonen ?? index >= 2;
    knopTonen.forEach(k => { k.hidden = !tonen; });
  }

  function handmatig() {
    afgerond = true;
    clearTimeout(traagTimer);
    traag.hidden = true;
    fout.hidden = true;
    items.forEach(li => li.classList.remove("bezig"));
    voet.hidden = true;
    zetStatus("Het inlogscherm is geopend in een ander tabblad. Je kunt daar zelf verder inloggen.");
  }

  document.addEventListener("vanhier-twinfield-status", (event) => {
    let bericht;
    try { bericht = JSON.parse(event.detail); } catch { return; }

    if (bericht.extensie) {
      extensieGezien = true;
      geenExtensie.hidden = true;
      if (huidig < 0) naarStap("toegang");
      return;
    }

    if (typeof bericht.ms === "number") {
      console.log(`[Twinfield] ${bericht.stap || (bericht.fout ? "fout" : "status")} na ${(bericht.ms / 1000).toFixed(1)} s`);
    }

    if (bericht.fout) return toonFout(bericht.fout, bericht.kanTonen);
    if (bericht.handmatig) return handmatig();
    if (bericht.stap) naarStap(bericht.stap);
  });

  document.addEventListener("click", (event) => {
    const knop = event.target.closest("[data-actie]");
    if (!knop) return;

    const actie = knop.dataset.actie;

    if (actie === "opnieuw") {
      location.reload();
      return;
    }

    document.dispatchEvent(new CustomEvent("vanhier-twinfield-actie", { detail: actie }));
  });

  zetStatus("Een moment geduld…");

  setTimeout(() => {
    if (!extensieGezien && document.documentElement.dataset.vanhierExtensie !== "1") {
      geenExtensie.hidden = false;
      voet.hidden = true;
      zetStatus("De Chrome-extensie reageert niet.");
    }
  }, GEEN_EXTENSIE_MS);
})();
