// Startpagina Twinfield.
// - Toont "Toegang controleren" terwijl de Chrome-extensie toegang en gegevens ophaalt;
//   daarna stuurt de extensie dit tabblad door naar Twinfield.
// - Staat de gebruiker op "persoonlijk" en heeft hij nog niets ingevuld, of is de pagina
//   geopend met ?wijzigen=1, dan toont deze pagina een formulier.
// De extensie stuurt "vanhier-twinfield-status" (JSON-tekst); het formulier stuurt
// "vanhier-twinfield-gegevens" (JSON-tekst) naar de extensie.
(() => {
  const GEEN_EXTENSIE_MS = 4000;

  const $ = (id) => document.getElementById(id);
  const omgeving = document.body.dataset.omgevingNaam;
  const bezig = $("bezig");
  const status = $("status");
  const fout = $("fout");
  const foutTekst = $("fout-tekst");
  const geenExtensie = $("geen-extensie");
  const formulier = $("formulier");
  const formulierFout = $("formulier-fout");
  const formulierKnop = $("formulier-knop");
  const velden = {
    username: $("veld-username"),
    password: $("veld-password"),
    sleutel: $("veld-sleutel")
  };

  let extensieGezien = false;

  function zetStatus(tekst) {
    status.textContent = tekst;
    status.hidden = !tekst;
  }

  function toonFout(melding) {
    bezig.hidden = true;
    formulier.hidden = true;
    fout.hidden = false;
    foutTekst.textContent = melding;
    zetStatus("Het inloggen is niet gelukt.");
  }

  function toonFormulier({ wijzigen, modus, username }) {
    bezig.hidden = true;
    fout.hidden = true;
    zetStatus("");
    formulier.hidden = false;
    formulierFout.hidden = true;

    $("formulier-uitleg").textContent = wijzigen
      ? "Pas je persoonlijke Twinfield-gegevens aan. Laat je de sleutel leeg, dan blijft de huidige sleutel staan."
      : "Log de eerste keer in met je eigen Twinfield-account. Daarna gaat inloggen automatisch.";
    $("formulier-algemeen").hidden = modus !== "algemeen";

    if (username && !velden.username.value) velden.username.value = username;
    (velden.username.value ? velden.password : velden.username).focus();

    formulierKnop.disabled = false;
    formulierKnop.textContent = "Opslaan en inloggen";
  }

  function toonFormulierFout(melding) {
    formulierFout.textContent = melding;
    formulierFout.hidden = false;
    formulierKnop.disabled = false;
    formulierKnop.textContent = "Opslaan en inloggen";
  }

  // Sleutel uit een otpauth://-link halen, of spaties/streepjes weghalen.
  function schoneSleutel(invoer) {
    const tekst = invoer.trim();
    if (/^otpauth:\/\//i.test(tekst)) {
      try {
        return (new URL(tekst).searchParams.get("secret") || "").toUpperCase();
      } catch {
        return tekst;
      }
    }
    return tekst.replace(/[\s-]+/g, "").toUpperCase();
  }

  formulier.addEventListener("submit", (event) => {
    event.preventDefault();
    formulierFout.hidden = true;

    const gegevens = {
      username: velden.username.value.trim(),
      password: velden.password.value,
      sleutel: schoneSleutel(velden.sleutel.value)
    };

    // Gebruikersnaam en wachtwoord zijn verplicht; de sleutel is optioneel.
    let eersteLeeg = null;
    for (const naam of ["username", "password"]) {
      const leeg = !gegevens[naam];
      velden[naam].setAttribute("aria-invalid", leeg ? "true" : "false");
      if (leeg && !eersteLeeg) eersteLeeg = velden[naam];
    }
    velden.sleutel.setAttribute("aria-invalid", "false");
    if (eersteLeeg) {
      toonFormulierFout("Vul je gebruikersnaam en wachtwoord in.");
      eersteLeeg.focus();
      return;
    }

    if (gegevens.sleutel && !/^[A-Z2-7]{16,}=*$/.test(gegevens.sleutel)) {
      velden.sleutel.setAttribute("aria-invalid", "true");
      toonFormulierFout("De sleutel lijkt niet te kloppen. Hij bestaat uit letters A-Z en cijfers 2-7, meestal 16 tekens of meer.");
      velden.sleutel.focus();
      return;
    }

    formulierKnop.disabled = true;
    formulierKnop.textContent = "Bezig met opslaan…";

    document.dispatchEvent(new CustomEvent("vanhier-twinfield-gegevens", {
      detail: JSON.stringify(gegevens)
    }));
  });

  document.addEventListener("vanhier-twinfield-status", (event) => {
    let bericht;
    try { bericht = JSON.parse(event.detail); } catch { return; }

    if (typeof bericht.ms === "number") {
      const wat = bericht.stap || (bericht.fout ? "fout" : bericht.instellen ? "formulier" : "status");
      console.log(`[Twinfield] ${wat} na ${(bericht.ms / 1000).toFixed(1)} s`);
    }

    if (bericht.extensie) {
      extensieGezien = true;
      geenExtensie.hidden = true;
      return;
    }

    if (bericht.fout) return toonFout(bericht.fout);
    if (bericht.formulierFout) return toonFormulierFout(bericht.formulierFout);
    if (bericht.instellen) return toonFormulier(bericht);

    if (bericht.stap === "toegang" && formulier.hidden) {
      bezig.hidden = false;
      zetStatus("Je toegang wordt gecontroleerd. De eerste keer kan er een Microsoft-venster openen om je aan te melden.");
    }

    if (bericht.stap === "doorsturen") {
      formulier.hidden = true;
      bezig.hidden = false;
      zetStatus(`Toegang verleend. Twinfield (${omgeving}) wordt geopend…`);
    }
  });

  document.addEventListener("click", (event) => {
    const knop = event.target.closest("[data-actie]");
    if (!knop) return;

    if (knop.dataset.actie === "opnieuw") {
      location.href = location.pathname;
    } else if (knop.dataset.actie === "wijzigen") {
      location.href = `${location.pathname}?wijzigen=1`;
    }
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
