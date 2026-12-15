// Startpagina Twinfield: toont "Toegang controleren" terwijl de Chrome-extensie
// de toegang en gegevens ophaalt. Daarna stuurt de extensie dit tabblad door
// naar Twinfield. De extensie stuurt "vanhier-twinfield-status" (JSON-tekst).
(() => {
  const GEEN_EXTENSIE_MS = 4000;

  const omgeving = document.body.dataset.omgevingNaam;
  const bezig = document.getElementById("bezig");
  const status = document.getElementById("status");
  const fout = document.getElementById("fout");
  const foutTekst = document.getElementById("fout-tekst");
  const geenExtensie = document.getElementById("geen-extensie");

  let extensieGezien = false;

  function zetStatus(tekst) {
    status.textContent = tekst;
  }

  function toonFout(melding) {
    bezig.hidden = true;
    fout.hidden = false;
    foutTekst.textContent = melding;
    zetStatus("Het inloggen is niet gelukt.");
  }

  document.addEventListener("vanhier-twinfield-status", (event) => {
    let bericht;
    try { bericht = JSON.parse(event.detail); } catch { return; }

    if (typeof bericht.ms === "number") {
      console.log(`[Twinfield] ${bericht.stap || (bericht.fout ? "fout" : "status")} na ${(bericht.ms / 1000).toFixed(1)} s`);
    }

    if (bericht.extensie) {
      extensieGezien = true;
      geenExtensie.hidden = true;
      return;
    }

    if (bericht.fout) return toonFout(bericht.fout);

    if (bericht.stap === "toegang") {
      zetStatus("Je toegang wordt gecontroleerd. De eerste keer kan er een Microsoft-venster openen om je aan te melden.");
    }

    if (bericht.stap === "doorsturen") {
      zetStatus(`Toegang verleend. Twinfield (${omgeving}) wordt geopend…`);
    }
  });

  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-actie='opnieuw']")) location.reload();
  });

  zetStatus("Toegang controleren…");

  setTimeout(() => {
    if (!extensieGezien && document.documentElement.dataset.vanhierExtensie !== "1") {
      bezig.hidden = true;
      geenExtensie.hidden = false;
      zetStatus("De Chrome-extensie reageert niet.");
    }
  }, GEEN_EXTENSIE_MS);
})();
