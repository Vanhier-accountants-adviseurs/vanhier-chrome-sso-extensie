// Tests: npm test (Node 20+). Gebruikt een zelfgemaakte RSA-sleutel in plaats van Entra.
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");

const TENANT = "790e3646-e472-40af-b3ee-1ce89d1472c3";
const VANHIER = "11111111-1111-1111-1111-111111111111";
const KAAPHOORN = "22222222-2222-2222-2222-222222222222";

process.env.TENANT_ID = TENANT;
process.env.TWINFIELD_VANHIER_CLIENT_ID = VANHIER;
process.env.TWINFIELD_KAAPHOORN_CLIENT_ID = KAAPHOORN;
process.env.TWINFIELD_USERNAME = "twinfield@vanhier.nl";
process.env.TWINFIELD_PASSWORD = "geheim";
process.env.TWINFIELD_TOTP_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-kid", use: "sig" };

global.fetch = async () => ({ ok: true, json: async () => ({ keys: [jwk] }) });

const { handler } = require("../src/functions/GetTwinfieldLogin");
const { totp } = require("../src/lib/totp");

function maakToken(overschrijf = {}, sleutel = privateKey) {
  const nu = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT", kid: "test-kid" };
  const claims = {
    aud: VANHIER,
    iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
    tid: TENANT,
    scp: "access_as_user",
    preferred_username: "test@vanhier.nl",
    nbf: nu - 10,
    exp: nu + 3600,
    ...overschrijf
  };
  const deel = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const data = `${deel(header)}.${deel(claims)}`;
  const handtekening = crypto.sign("RSA-SHA256", Buffer.from(data), sleutel).toString("base64url");
  return `${data}.${handtekening}`;
}

function verzoek(token, omgeving = "vanhier", onderdeel = "login") {
  return {
    query: new URLSearchParams({ omgeving, onderdeel }),
    headers: new Headers(token ? { authorization: `Bearer ${token}` } : {})
  };
}

const context = { log() {}, warn() {} };

test("TOTP klopt met RFC 6238", () => {
  const s = process.env.TWINFIELD_TOTP_SECRET;
  assert.equal(totp(s, 59_000), "287082");
  assert.equal(totp(s, 1111111109_000), "081804");
  assert.equal(totp(s, 1234567890_000), "005924");
});

test("geldig token voor Vanhier geeft gegevens", async () => {
  const r = await handler(verzoek(maakToken()), context);
  assert.equal(r.status, 200);
  assert.deepEqual(r.jsonBody, { username: "twinfield@vanhier.nl", password: "geheim" });
});

test("onderdeel=otp geeft alleen een code van 6 cijfers", async () => {
  const r = await handler(verzoek(maakToken(), "vanhier", "otp"), context);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.jsonBody), ["totpCode"]);
  assert.match(r.jsonBody.totpCode, /^\d{6}$/);
});

test("Vanhier-token werkt niet voor Kaap Hoorn", async () => {
  const r = await handler(verzoek(maakToken(), "kaaphoorn"), context);
  assert.equal(r.status, 403);
});

test("Kaap Hoorn-token werkt voor Kaap Hoorn", async () => {
  const r = await handler(verzoek(maakToken({ aud: KAAPHOORN }), "kaaphoorn"), context);
  assert.equal(r.status, 200);
});

test("geweigerd: geen token, verlopen, andere tenant, verkeerde scope, valse handtekening", async () => {
  const ander = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const nu = Math.floor(Date.now() / 1000);

  assert.equal((await handler(verzoek(null), context)).status, 401);
  assert.equal((await handler(verzoek(maakToken({ exp: nu - 600 })), context)).status, 403);
  assert.equal((await handler(verzoek(maakToken({ tid: "andere-tenant" })), context)).status, 403);
  assert.equal((await handler(verzoek(maakToken({ scp: "User.Read" })), context)).status, 403);
  assert.equal((await handler(verzoek(maakToken({}, ander)), context)).status, 403);
  assert.equal((await handler(verzoek("abc.def"), context)).status, 403);
});

test("onbekende omgeving geeft 400", async () => {
  const r = await handler(verzoek(maakToken(), "andere"), context);
  assert.equal(r.status, 400);
});
