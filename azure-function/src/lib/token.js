// Controle van Entra-accesstokens (v2) zonder externe libraries.
const crypto = require("node:crypto");

const SLEUTEL_CACHE_MS = 6 * 60 * 60 * 1000;
const KLOKMARGE_S = 300;

let sleutels = null;
let sleutelsOpgehaald = 0;

function base64url(tekst) {
  return Buffer.from(tekst, "base64url");
}

async function haalSleutels(tenantId, forceer = false) {
  if (!forceer && sleutels && Date.now() - sleutelsOpgehaald < SLEUTEL_CACHE_MS) {
    return sleutels;
  }

  const response = await fetch(
    `https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`
  );

  if (!response.ok) {
    throw new Error(`JWKS HTTP ${response.status}`);
  }

  sleutels = (await response.json()).keys;
  sleutelsOpgehaald = Date.now();
  return sleutels;
}

// Geeft de claims terug als het token geldig is voor deze tenant en audience, anders null.
async function controleerToken(token, { tenantId, audience, scope, haalSleutelsFn = haalSleutels }) {
  const delen = token.split(".");
  if (delen.length !== 3) return null;

  let header;
  let claims;

  try {
    header = JSON.parse(base64url(delen[0]).toString("utf8"));
    claims = JSON.parse(base64url(delen[1]).toString("utf8"));
  } catch {
    return null;
  }

  if (header.alg !== "RS256" || !header.kid) return null;

  let jwk = (await haalSleutelsFn(tenantId)).find(k => k.kid === header.kid);

  if (!jwk) {
    // Entra roteert sleutels: één keer opnieuw ophalen.
    jwk = (await haalSleutelsFn(tenantId, true)).find(k => k.kid === header.kid);
  }

  if (!jwk) return null;

  const publiekeSleutel = crypto.createPublicKey({
    key: { kty: jwk.kty, n: jwk.n, e: jwk.e },
    format: "jwk"
  });

  const geldigeHandtekening = crypto.verify(
    "RSA-SHA256",
    Buffer.from(`${delen[0]}.${delen[1]}`),
    publiekeSleutel,
    base64url(delen[2])
  );

  if (!geldigeHandtekening) return null;

  const nu = Math.floor(Date.now() / 1000);

  if (typeof claims.exp !== "number" || claims.exp + KLOKMARGE_S < nu) return null;
  if (typeof claims.nbf === "number" && claims.nbf - KLOKMARGE_S > nu) return null;
  if (claims.tid !== tenantId) return null;
  if (claims.iss !== `https://login.microsoftonline.com/${tenantId}/v2.0`) return null;
  if (claims.aud !== audience && claims.aud !== `api://${audience}`) return null;

  const scopes = typeof claims.scp === "string" ? claims.scp.split(" ") : [];
  if (!scopes.includes(scope)) return null;

  return claims;
}

module.exports = { controleerToken };
