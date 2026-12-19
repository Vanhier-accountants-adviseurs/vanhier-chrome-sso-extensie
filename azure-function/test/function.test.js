// Tests: npm test (Node 20+). Zelfgemaakte RSA-sleutel in plaats van Entra,
// opslag in het geheugen in plaats van Table Storage, nep-Graph.
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");

const TENANT = "790e3646-e472-40af-b3ee-1ce89d1472c3";
const VANHIER = "11111111-1111-1111-1111-111111111111";
const KAAPHOORN = "22222222-2222-2222-2222-222222222222";
const BEHEER = "33333333-3333-3333-3333-333333333333";
const ANNA = "aaaaaaaa-0000-0000-0000-00000000000a";
const BOB = "bbbbbbbb-0000-0000-0000-00000000000b";
const SLEUTEL_ANNA = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";

Object.assign(process.env, {
  TENANT_ID: TENANT,
  TWINFIELD_VANHIER_CLIENT_ID: VANHIER,
  TWINFIELD_KAAPHOORN_CLIENT_ID: KAAPHOORN,
  TWINFIELD_BEHEER_CLIENT_ID: BEHEER,
  TWINFIELD_USERNAME: "algemeen@vanhier.nl",
  TWINFIELD_PASSWORD: "algemeen-geheim",
  TWINFIELD_TOTP_SECRET: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
  TWINFIELD_VERSLEUTELING: crypto.randomBytes(32).toString("base64")
});

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-kid", use: "sig" };
global.fetch = async () => ({ ok: true, json: async () => ({ keys: [jwk] }) });

// ---------- Opslag in het geheugen ----------
const tabel = new Map();
const logregels = [];
const opslag = require("../src/lib/opslag");
opslag.zetOpslag({
  async lees(o, oid) { return tabel.get(`${o}/${oid}`) || null; },
  async schrijf(o, oid, v) { tabel.set(`${o}/${oid}`, { ...(tabel.get(`${o}/${oid}`) || {}), rowKey: oid, ...v }); },
  async lijst(o) { return [...tabel.entries()].filter(([k]) => k.startsWith(`${o}/`)).map(([, v]) => v); },
  async log(r) { logregels.unshift(r); },
  async logboek(n) { return logregels.slice(0, n); }
});

// ---------- Nep-Graph ----------
const graph = require("../src/lib/graph");
let graphFaalt = false;
graph.gebruikersMetToegang = async (clientId) => {
  if (graphFaalt) throw new Error("geen rechten");
  return new Map(clientId === VANHIER
    ? [[ANNA, { naam: "Anna de Vries", email: "anna@vanhier.nl" }], [BOB, { naam: "Bob Jansen", email: "bob@vanhier.nl" }]]
    : []);
};

const login = require("../src/functions/GetTwinfieldLogin").handler;
const gegevens = require("../src/functions/TwinfieldGegevens").handler;
const beheer = require("../src/functions/TwinfieldBeheer").handler;
const { totp } = require("../src/lib/totp");

function maakToken(overschrijf = {}, sleutel = privateKey) {
  const nu = Math.floor(Date.now() / 1000);
  const claims = {
    aud: VANHIER, iss: `https://login.microsoftonline.com/${TENANT}/v2.0`, tid: TENANT,
    scp: "access_as_user", oid: ANNA, name: "Anna de Vries", preferred_username: "anna@vanhier.nl",
    nbf: nu - 10, exp: nu + 3600, ...overschrijf
  };
  const deel = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const data = `${deel({ alg: "RS256", typ: "JWT", kid: "test-kid" })}.${deel(claims)}`;
  return `${data}.${crypto.sign("RSA-SHA256", Buffer.from(data), sleutel).toString("base64url")}`;
}

function verzoek({ token, query = {}, body, method = "GET", params = {} }) {
  return {
    method, params,
    query: new URLSearchParams(query),
    headers: new Headers(token ? { authorization: `Bearer ${token}` } : {}),
    json: async () => { if (body === undefined) throw new Error("geen body"); return body; }
  };
}

const ctx = { log() {}, warn() {} };
const beheerToken = maakToken({ aud: BEHEER, oid: "cccccccc-0000-0000-0000-00000000000c", preferred_username: "beheer@vanhier.nl" });
const B = (actie, body, method = "POST", query = {}) =>
  beheer(verzoek({ token: beheerToken, method, params: { actie }, body, query }), ctx);

// ---------- TOTP ----------
test("TOTP klopt met RFC 6238", () => {
  const s = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(totp(s, 59_000), "287082");
  assert.equal(totp(s, 1111111109_000), "081804");
});

// ---------- Inloggen ----------
test("nieuwe gebruiker: standaard persoonlijk, nog niet ingesteld -> 409", async () => {
  const r = await login(verzoek({ token: maakToken(), query: { omgeving: "vanhier" } }), ctx);
  assert.equal(r.status, 409);
  assert.equal(r.jsonBody.instellen, true);
  assert.ok(tabel.get(`vanhier/${ANNA}`).laatstGezien, "gebruiker als gezien opgeslagen");
});

test("gebruiker vult eigen gegevens in en logt daarmee in", async () => {
  const r = await gegevens(verzoek({
    token: maakToken(), method: "POST", query: { omgeving: "vanhier" },
    body: { username: "anna@twinfield.nl", password: "Anna-wachtwoord!", sleutel: "jbsw y3dp ehpk 3pxp jbsw y3dp ehpk 3pxp" }
  }), ctx);
  assert.equal(r.status, 200);

  const opgeslagen = tabel.get(`vanhier/${ANNA}`);
  assert.ok(!JSON.stringify(opgeslagen).includes("Anna-wachtwoord!"), "wachtwoord versleuteld");
  assert.ok(!JSON.stringify(opgeslagen).includes(SLEUTEL_ANNA), "sleutel versleuteld");

  const l = await login(verzoek({ token: maakToken(), query: { omgeving: "vanhier" } }), ctx);
  assert.deepEqual(l.jsonBody, { username: "anna@twinfield.nl", password: "Anna-wachtwoord!", heeftSleutel: true });

  const o = await login(verzoek({ token: maakToken(), query: { omgeving: "vanhier", onderdeel: "otp" } }), ctx);
  const mogelijk = [totp(SLEUTEL_ANNA, Date.now()), totp(SLEUTEL_ANNA, Date.now() - 30_000), totp(SLEUTEL_ANNA, Date.now() + 30_000)];
  assert.ok(mogelijk.includes(o.jsonBody.totpCode), "code uit persoonlijke sleutel");
});

test("gegevens per omgeving gescheiden", async () => {
  const r = await login(verzoek({ token: maakToken({ aud: KAAPHOORN }), query: { omgeving: "kaaphoorn" } }), ctx);
  assert.equal(r.status, 409, "Kaap Hoorn nog niet ingesteld");
});

test("ongeldige invoer wordt geweigerd", async () => {
  const stuur = (body) => gegevens(verzoek({ token: maakToken(), method: "POST", query: { omgeving: "vanhier" }, body }), ctx);
  assert.equal((await stuur({ username: "a", password: "", sleutel: "" })).status, 400, "wachtwoord verplicht");
  assert.equal((await stuur({ username: "", password: "b" })).status, 400, "gebruikersnaam verplicht");
  assert.equal((await stuur({ username: "a", password: "b", sleutel: "niet-base32-189!" })).status, 400);
  assert.equal((await stuur({ username: "a", password: "b", sleutel: "ABCD" })).status, 400, "te korte sleutel");
});

test("geweigerd: geen token, verkeerde omgeving, valse handtekening", async () => {
  const ander = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  assert.equal((await login(verzoek({ query: { omgeving: "vanhier" } }), ctx)).status, 401);
  assert.equal((await login(verzoek({ token: maakToken(), query: { omgeving: "kaaphoorn" } }), ctx)).status, 403);
  assert.equal((await login(verzoek({ token: maakToken({}, ander), query: { omgeving: "vanhier" } }), ctx)).status, 403);
  assert.equal((await login(verzoek({ token: maakToken(), query: { omgeving: "andere" } }), ctx)).status, 400);
});

// ---------- Beheer ----------
test("beheer: gebruikerstoken van een omgeving werkt niet voor beheer", async () => {
  const r = await beheer(verzoek({ token: maakToken(), params: { actie: "logboek" } }), ctx);
  assert.equal(r.status, 403);
});

test("beheer: lijst combineert toegewezen en opgeslagen gebruikers", async () => {
  const r = await B("gebruikers", undefined, "GET", { omgeving: "vanhier" });
  assert.equal(r.status, 200);
  const anna = r.jsonBody.gebruikers.find(g => g.oid === ANNA);
  const bob = r.jsonBody.gebruikers.find(g => g.oid === BOB);
  assert.equal(anna.heeftWachtwoord, true);
  assert.equal(anna.username, "anna@twinfield.nl");
  assert.equal(anna.heeftToegang, true);
  assert.ok(!("password" in anna), "geen wachtwoord in de lijst");
  assert.equal(bob.modus, "persoonlijk", "standaard persoonlijk");
  assert.equal(bob.heeftWachtwoord, false);
});

test("beheer: modus algemeen -> gedeeld account", async () => {
  assert.equal((await B("modus", { omgeving: "vanhier", oid: BOB, modus: "algemeen", naam: "Bob Jansen" })).status, 200);
  const bobToken = maakToken({ oid: BOB, preferred_username: "bob@vanhier.nl" });
  const r = await login(verzoek({ token: bobToken, query: { omgeving: "vanhier" } }), ctx);
  assert.deepEqual(r.jsonBody, { username: "algemeen@vanhier.nl", password: "algemeen-geheim", heeftSleutel: true });
  assert.equal((await B("modus", { omgeving: "vanhier", oid: BOB, modus: "baas" })).status, 400);
});

test("beheer: gegevens deels wijzigen laat de rest staan", async () => {
  assert.equal((await B("gegevens", { omgeving: "vanhier", oid: ANNA, password: "Nieuw-wachtwoord" })).status, 200);
  const l = await login(verzoek({ token: maakToken(), query: { omgeving: "vanhier" } }), ctx);
  assert.deepEqual(l.jsonBody, { username: "anna@twinfield.nl", password: "Nieuw-wachtwoord", heeftSleutel: true });
  assert.equal((await B("gegevens", { omgeving: "vanhier", oid: ANNA })).status, 400, "niets ingevuld");
});

test("beheer: tonen geeft wachtwoord en sleutel en wordt gelogd", async () => {
  const r = await B("tonen", { omgeving: "vanhier", oid: ANNA });
  assert.deepEqual(r.jsonBody, { password: "Nieuw-wachtwoord", sleutel: SLEUTEL_ANNA });
  assert.equal(logregels[0].actie, "getoond");
  assert.equal(logregels[0].door, "beheer@vanhier.nl");
});

test("beheer: wissen -> gebruiker moet opnieuw invullen", async () => {
  assert.equal((await B("wissen", { omgeving: "vanhier", oid: ANNA })).status, 200);
  const r = await login(verzoek({ token: maakToken(), query: { omgeving: "vanhier" } }), ctx);
  assert.equal(r.status, 409);
});

test("beheer: logboek, nieuwste eerst", async () => {
  const r = await B("logboek", undefined, "GET");
  const acties = r.jsonBody.regels.map(x => x.actie);
  assert.deepEqual(acties.slice(0, 4), ["gewist", "getoond", "gegevens", "modus"]);
});

test("beheer: ongeldige gebruiker en Graph zonder rechten", async () => {
  assert.equal((await B("tonen", { omgeving: "vanhier", oid: "abc" })).status, 400);
  graphFaalt = true;
  const r = await B("gebruikers", undefined, "GET", { omgeving: "vanhier" });
  graphFaalt = false;
  assert.equal(r.status, 200);
  assert.ok(r.jsonBody.waarschuwing);
  assert.ok(r.jsonBody.gebruikers.length >= 1, "opgeslagen gebruikers blijven zichtbaar");
});

// ---------- Algemene inlog ----------
test("algemeen: zonder instelling in beheer gelden de app settings", async () => {
  const r = await B("algemeen", undefined, "GET");
  assert.equal(r.jsonBody.bron, "appsettings");
  assert.equal(r.jsonBody.username, "algemeen@vanhier.nl");
  assert.ok(!("password" in r.jsonBody));
});

test("algemeen: alleen wachtwoord wijzigen, rest uit app settings overgenomen", async () => {
  assert.equal((await B("algemeen", { password: "Nieuw-algemeen" })).status, 200);
  const r = await B("algemeen", undefined, "GET");
  assert.equal(r.jsonBody.bron, "beheer");
  assert.equal(r.jsonBody.username, "algemeen@vanhier.nl");
  assert.ok(!JSON.stringify(tabel.get("_algemeen/algemeen")).includes("Nieuw-algemeen"), "versleuteld");

  // Bob staat op algemeen (zie eerdere test) en krijgt het nieuwe wachtwoord
  const bobToken = maakToken({ oid: BOB, preferred_username: "bob@vanhier.nl" });
  const l = await login(verzoek({ token: bobToken, query: { omgeving: "vanhier" } }), ctx);
  assert.deepEqual(l.jsonBody, { username: "algemeen@vanhier.nl", password: "Nieuw-algemeen", heeftSleutel: true });

  const o = await login(verzoek({ token: bobToken, query: { omgeving: "vanhier", onderdeel: "otp" } }), ctx);
  const s = process.env.TWINFIELD_TOTP_SECRET;
  assert.ok([totp(s, Date.now()), totp(s, Date.now() - 30_000), totp(s, Date.now() + 30_000)].includes(o.jsonBody.totpCode),
    "sleutel uit app settings overgenomen");
});

test("algemeen: nieuwe sleutel en tonen (gelogd); niet zichtbaar in gebruikerslijst", async () => {
  assert.equal((await B("algemeen", { sleutel: "jbsw y3dp ehpk 3pxp" })).status, 200);
  const t = await B("algemeen-tonen", {});
  assert.deepEqual(t.jsonBody, { password: "Nieuw-algemeen", sleutel: "JBSWY3DPEHPK3PXP" });
  assert.equal(logregels[0].actie, "getoond");
  assert.equal(logregels[0].details, "algemene inlog");
  assert.equal(logregels[1].actie, "algemeen");

  const lijst = await B("gebruikers", undefined, "GET", { omgeving: "vanhier" });
  assert.ok(!lijst.jsonBody.gebruikers.some(g => g.oid === "algemeen"));
  assert.equal((await B("algemeen", {})).status, 400, "niets ingevuld");
  assert.equal((await B("algemeen", { sleutel: "ABC" })).status, 400, "ongeldige sleutel");
});

// ---------- Zonder sleutel ----------
test("zonder sleutel: inloggen werkt, code vult gebruiker zelf in", async () => {
  const carla = "cccccccc-1111-0000-0000-00000000000c";
  const t = maakToken({ aud: KAAPHOORN, oid: carla, preferred_username: "carla@vanhier.nl" });
  const r = await gegevens(verzoek({ token: t, method: "POST", query: { omgeving: "kaaphoorn" },
    body: { username: "carla@twinfield.nl", password: "Carla!" } }), ctx);
  assert.equal(r.status, 200, "sleutel niet verplicht");

  const l = await login(verzoek({ token: t, query: { omgeving: "kaaphoorn" } }), ctx);
  assert.deepEqual(l.jsonBody, { username: "carla@twinfield.nl", password: "Carla!", heeftSleutel: false });

  const o = await login(verzoek({ token: t, query: { omgeving: "kaaphoorn", onderdeel: "otp" } }), ctx);
  assert.deepEqual(o.jsonBody, { totpCode: null, handmatig: true });

  const lijst = await B("gebruikers", undefined, "GET", { omgeving: "kaaphoorn" });
  const c = lijst.jsonBody.gebruikers.find(g => g.oid === carla);
  assert.equal(c.heeftSleutel, false);
  assert.equal(c.heeftWachtwoord, true);
});
