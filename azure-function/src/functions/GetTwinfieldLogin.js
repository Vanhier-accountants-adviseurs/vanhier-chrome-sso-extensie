// GET /api/GetTwinfieldLogin?omgeving=vanhier|kaaphoorn&onderdeel=login|otp
// Authorization: Bearer <token van de app-registratie van die omgeving>
//
// Elke omgeving heeft een eigen app-registratie ("Twinfield - Vanhier",
// "Twinfield - Kaap Hoorn") met "Toewijzing vereist", zodat het aanmeldlogboek
// in Entra per omgeving laat zien wie er inlogt.
//
// Per gebruiker en omgeving staat een modus:
//   persoonlijk (standaard): eigen gegevens. Nog niet ingevuld -> 409, en de
//                            startpagina vraagt de gebruiker om ze in te vullen.
//   algemeen:                het gedeelde account (in te stellen in het beheerscherm;
//                            anders de app settings).

const { app } = require("@azure/functions");
const { verseCode } = require("../lib/totp");
const { OMGEVINGEN, antwoord, claimsVoor } = require("../lib/omgevingen");
const opslag = require("../lib/opslag");

async function handler(request, context) {
  const omgeving = request.query.get("omgeving");
  const instellingen = OMGEVINGEN[omgeving];

  if (!instellingen) {
    return antwoord(400, { error: "Onbekende omgeving" });
  }

  if (!request.headers.get("authorization")) {
    return antwoord(401, { error: "Niet aangemeld" });
  }

  const claims = await claimsVoor(request, instellingen.clientId());

  if (!claims) {
    context.warn(`Twinfield ${omgeving}: ongeldig token of verkeerde omgeving`);
    return antwoord(403, { error: "Geen toegang tot deze omgeving" });
  }

  const gebruiker = claims.preferred_username || claims.oid;
  const onderdeel = ["otp", "status"].includes(request.query.get("onderdeel"))
    ? request.query.get("onderdeel")
    : "login";

  if (onderdeel === "login") {
    await opslag.zetGezien(omgeving, claims.oid, claims.name, claims.preferred_username);
  }

  const rec = await opslag.haalGebruiker(omgeving, claims.oid);

  context.log(`Twinfield ${omgeving}/${onderdeel} voor ${gebruiker} (${rec.modus})`);

  if (onderdeel === "status") {
    return antwoord(200, { modus: rec.modus, ingesteld: rec.ingesteld, username: rec.username });
  }

  // Geen sleutel ingesteld: geen code; de gebruiker vult hem zelf in.
  const code = async (sleutel) => antwoord(200, sleutel
    ? { totpCode: await verseCode(sleutel) }
    : { totpCode: null, handmatig: true });

  if (rec.modus === "algemeen") {
    const algemeen = await opslag.haalAlgemeen();
    if (onderdeel === "otp") return code(algemeen.sleutel());
    return antwoord(200, {
      username: algemeen.username,
      password: algemeen.password(),
      heeftSleutel: algemeen.heeftSleutel
    });
  }

  if (!rec.ingesteld) {
    return antwoord(409, {
      error: "Je persoonlijke Twinfield-gegevens zijn nog niet ingevuld.",
      instellen: true,
      username: rec.username
    });
  }

  if (onderdeel === "otp") return code(rec.sleutel());

  return antwoord(200, { username: rec.username, password: rec.password(), heeftSleutel: rec.heeftSleutel });
}

app.http("GetTwinfieldLogin", {
  methods: ["GET"],
  authLevel: "anonymous",
  handler
});

module.exports = { handler };
