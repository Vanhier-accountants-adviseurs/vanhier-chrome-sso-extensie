// Windows App (windows.cloud.microsoft): volledig scherm blokkeren.
// Draait in de pagina zelf (world MAIN). Volledig scherm is alleen toegestaan
// tot het tijdstip in data-vanhier-fs-tot op <html>, gezet door
// fullscreen-bridge.js.
(() => {
  const ATTR = "data-vanhier-fs-tot";

  const toegestaan = () => {
    const tot = Number(document.documentElement?.getAttribute(ATTR) || 0);
    return Date.now() < tot;
  };

  const wrap = (origineel) => function (...args) {
    if (toegestaan()) return origineel.apply(this, args);
    return Promise.reject(new TypeError("Volledig scherm geblokkeerd"));
  };

  const proto = Element.prototype;
  if (proto.requestFullscreen) proto.requestFullscreen = wrap(proto.requestFullscreen);
  if (proto.webkitRequestFullscreen) proto.webkitRequestFullscreen = wrap(proto.webkitRequestFullscreen);
})();
