// GET /api/GetTwinfieldLogin?omgeving=vanhier|kaaphoorn&onderdeel=login|otp
// Authorization: Bearer <access token van de app-registratie van die omgeving>
//
// Elke omgeving heeft een eigen app-registratie in Entra ("Twinfield - Vanhier",
// "Twinfield - Kaap Hoorn"), met "Toewijzing vereist" aan. Entra geeft alleen een
// token aan toegewezen gebruikers, en de aanmelding staat per omgeving in het
// aanmeldlogboek. Deze functie accepteert per omgeving alleen het token van
// die registratie.

const { app } = require("@azure/functions");
const { controleerToken } = require("../lib/token");
const { verseCode } = require("../lib/totp");

const SCOPE = "access_as_user";

const OMGEVINGEN = {
  vanhier: () => process.env.TWINFIELD_VANHIER_CLIENT_ID,
  kaaphoorn: () => process.env.TWINFIELD_KAAPHOORN_CLIENT_ID
};

const HEADERS = { "Cache-Control": "no-store" };

function antwoord(status, body) {
  return { status, headers: HEADERS, jsonBody: body };
}

async function handler(request, context) {
  const omgeving = request.query.get("omgeving");
  const clientIdFn = OMGEVINGEN[omgeving];

  if (!clientIdFn) {
    return antwoord(400, { error: "Onbekende omgeving" });
  }

  const match = (request.headers.get("authorization") || "").match(/^Bearer\s+(\S+)$/i);

  if (!match) {
    return antwoord(401, { error: "Niet aangemeld" });
  }

  const claims = await controleerToken(match[1], {
    tenantId: process.env.TENANT_ID,
    audience: clientIdFn(),
    scope: SCOPE
  });

  if (!claims) {
    context.warn(`Twinfield ${omgeving}: ongeldig token of verkeerde omgeving`);
    return antwoord(403, { error: "Geen toegang tot deze omgeving" });
  }

  const gebruiker = claims.preferred_username || claims.oid;
  const onderdeel = request.query.get("onderdeel") === "otp" ? "otp" : "login";

  context.log(`Twinfield ${omgeving}/${onderdeel} voor ${gebruiker}`);

  if (onderdeel === "otp") {
    return antwoord(200, { totpCode: await verseCode(process.env.TWINFIELD_TOTP_SECRET) });
  }

  return antwoord(200, {
    username: process.env.TWINFIELD_USERNAME,
    password: process.env.TWINFIELD_PASSWORD
  });
}

app.http("GetTwinfieldLogin", {
  methods: ["GET"],
  authLevel: "anonymous",
  handler
});

module.exports = { handler };
