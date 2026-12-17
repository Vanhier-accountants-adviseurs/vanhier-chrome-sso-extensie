// POST /api/TwinfieldGegevens?omgeving=vanhier|kaaphoorn
// Authorization: Bearer <token van de app-registratie van die omgeving>
// Body: { "username": "...", "password": "...", "sleutel": "..." }
//
// Een gebruiker slaat hier zijn eigen persoonlijke Twinfield-gegevens op
// (bij de eerste keer, of later via ?wijzigen=1 op de startpagina).

const { app } = require("@azure/functions");
const { OMGEVINGEN, antwoord, claimsVoor, wieIs, controleerGegevens } = require("../lib/omgevingen");
const opslag = require("../lib/opslag");

async function handler(request, context) {
  const omgeving = request.query.get("omgeving");
  const instellingen = OMGEVINGEN[omgeving];

  if (!instellingen) return antwoord(400, { error: "Onbekende omgeving" });

  const claims = await claimsVoor(request, instellingen.clientId());
  if (!claims) return antwoord(403, { error: "Geen toegang tot deze omgeving" });

  let body;
  try {
    body = await request.json();
  } catch {
    return antwoord(400, { error: "Ongeldige invoer" });
  }

  const { fout, gegevens } = controleerGegevens(body || {}, true);
  if (fout) return antwoord(400, { error: fout });

  await opslag.zetGegevens(omgeving, claims.oid, gegevens, wieIs(claims), {
    naam: claims.name,
    email: claims.preferred_username
  });

  context.log(`Twinfield ${omgeving}: gegevens ingesteld door ${wieIs(claims)}`);

  return antwoord(200, { ok: true });
}

app.http("TwinfieldGegevens", {
  methods: ["POST"],
  authLevel: "anonymous",
  handler
});

module.exports = { handler };
