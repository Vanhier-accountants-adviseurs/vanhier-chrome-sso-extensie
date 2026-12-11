// Windows App (windows.cloud.microsoft): geeft het tijdstip tot wanneer
// volledig scherm is toegestaan door aan fullscreen-block.js, via een
// attribuut op <html>. Werkt live, zonder de pagina te herladen.
(() => {
  const ATTR = "data-vanhier-fs-tot";
  const KEY = "windowsAppFullscreenTot";

  const zet = (tot) => {
    const el = document.documentElement;
    if (!el) return;
    if (tot && tot > Date.now()) el.setAttribute(ATTR, String(tot));
    else el.removeAttribute(ATTR);
  };

  chrome.storage.local.get({ [KEY]: 0 }, (result) => zet(result[KEY]));

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[KEY]) zet(changes[KEY].newValue);
  });
})();
