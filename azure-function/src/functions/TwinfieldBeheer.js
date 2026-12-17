// Beheer van persoonlijke Twinfield-gegevens.
// Authorization: Bearer <token van de app-registratie "Twinfield - Beheer">
// Alleen gebruikers of groepen die aan die registratie zijn toegewezen krijgen
// een token ("Toewijzing vereist").
//
// GET  /api/beheer/gebruikers?omgeving=...   iedereen met toegang + status
// POST /api/beheer/modus     { omgeving, oid, modus, naam, email }
// POST /api/beheer/gegevens  { omgeving, oid, username, password, sleutel, naam, email }
// POST /api/beheer/tonen     { omgeving, oid }  -> wachtwoord en sleutel (gelogd)
// POST /api/beheer/wissen    { omgeving, oid }
// GET  /api/beheer/logboek
// GET  /api/beheer/algemeen                  de algemene inlog (zonder wachtwoord/sleutel)
// POST /api/beheer/algemeen   { username, password, sleutel }   lege velden blijven
// POST /api/beheer/algemeen-tonen            -> wachtwoord en sleutel (gelogd)

const { app } = require("@azure/functions");
const { OMGEVINGEN, antwoord, claimsVoor, wieIs, controleerGegevens } = require("../lib/omgevingen");
const opslag = require("../lib/opslag");
const graph = require("../lib/graph");

const OID = /^[0-9a-f-]{36}$/i;

async function lijst(omgeving) {
  const opgeslagen = await opslag.lijstGebruikers(omgeving);
  const perOid = new Map(opgeslagen.map(g => [g.oid, { ...g, heeftToegang: false }]));
  let waarschuwing = null;

  try {
    const metToegang = await graph.gebruikersMetToegang(OMGEVINGEN[omgeving].clientId());

    for (const [oid, info] of metToegang) {
      const bestaand = perOid.get(oid);
      perOid.set(oid, {
        ...(bestaand || {
          oid, modus: opslag.STANDAARD_MODUS, username: "",
          heeftWachtwoord: false, heeftSleutel: false,
          bijgewerktOp: null, bijgewerktDoor: null, laatstGezien: null
        }),
        naam: info.naam || bestaand?.naam || "",
        email: info.email || bestaand?.email || "",
        heeftToegang: true
      });
    }
  } catch (error) {
    waarschuwing = "De lijst met toegewezen gebruikers kon niet worden opgehaald. Je ziet alleen gebruikers die al eens hebben ingelogd of zijn ingesteld. " +
      `Melding: ${error.message}`;
    console.warn("Graph:", error.message);
  }

  const gebruikers = [...perOid.values()].sort((a, b) =>
    (a.naam || a.email).localeCompare(b.naam || b.email, "nl"));

  return { gebruikers, waarschuwing };
}

async function handler(request, context) {
  const claims = await claimsVoor(request, process.env.TWINFIELD_BEHEER_CLIENT_ID);
  if (!claims) return antwoord(403, { error: "Geen toegang tot het beheer" });

  const door = wieIs(claims);
  const actie = request.params.actie;

  if (request.method === "GET" && actie === "logboek") {
    return antwoord(200, { regels: await opslag.logboek(200) });
  }

  if (request.method === "GET" && actie === "algemeen") {
    const a = await opslag.haalAlgemeen();
    return antwoord(200, {
      bron: a.bron, username: a.username,
      heeftWachtwoord: a.heeftWachtwoord, heeftSleutel: a.heeftSleutel,
      bijgewerktOp: a.bijgewerktOp, bijgewerktDoor: a.bijgewerktDoor
    });
  }

  if (request.method === "GET" && actie === "gebruikers") {
    const omgeving = request.query.get("omgeving");
    if (!OMGEVINGEN[omgeving]) return antwoord(400, { error: "Onbekende omgeving" });
    return antwoord(200, await lijst(omgeving));
  }

  if (request.method !== "POST") return antwoord(404, { error: "Onbekende actie" });

  let body;
  try {
    body = await request.json();
  } catch {
    return antwoord(400, { error: "Ongeldige invoer" });
  }

  if (actie === "algemeen") {
    const { fout, gegevens } = controleerGegevens(body || {}, false);
    if (fout) return antwoord(400, { error: fout });
    if (!gegevens.username && !gegevens.password && !gegevens.sleutel) {
      return antwoord(400, { error: "Er is niets ingevuld." });
    }
    await opslag.zetAlgemeen(gegevens, door);
    return antwoord(200, { ok: true });
  }

  if (actie === "algemeen-tonen") {
    const a = await opslag.haalAlgemeen();
    await opslag.log({ actie: "getoond", omgeving: "alle", oid: "", door, details: "algemene inlog" });
    context.log(`Twinfield beheer: ${door} toonde de algemene inlog`);
    return antwoord(200, { password: a.password(), sleutel: a.sleutel() });
  }

  const { omgeving, oid } = body || {};
  if (!OMGEVINGEN[omgeving]) return antwoord(400, { error: "Onbekende omgeving" });
  if (!OID.test(oid || "")) return antwoord(400, { error: "Ongeldige gebruiker" });

  const info = { naam: body.naam, email: body.email };

  switch (actie) {
    case "modus":
      try {
        await opslag.zetModus(omgeving, oid, body.modus, door, info);
      } catch {
        return antwoord(400, { error: "Ongeldige modus" });
      }
      return antwoord(200, { ok: true });

    case "gegevens": {
      const { fout, gegevens } = controleerGegevens(body, false);
      if (fout) return antwoord(400, { error: fout });
      if (!gegevens.username && !gegevens.password && !gegevens.sleutel) {
        return antwoord(400, { error: "Er is niets ingevuld." });
      }
      await opslag.zetGegevens(omgeving, oid, gegevens, door, info);
      return antwoord(200, { ok: true });
    }

    case "tonen": {
      const rec = await opslag.haalGebruiker(omgeving, oid);
      await opslag.log({ actie: "getoond", omgeving, oid, door, details: "wachtwoord en sleutel" });
      context.log(`Twinfield beheer: ${door} toonde gegevens van ${oid} (${omgeving})`);
      return antwoord(200, { password: rec.password(), sleutel: rec.sleutel() });
    }

    case "wissen":
      await opslag.wisGegevens(omgeving, oid, door);
      return antwoord(200, { ok: true });

    default:
      return antwoord(404, { error: "Onbekende actie" });
  }
}

app.http("TwinfieldBeheer", {
  route: "beheer/{actie}",
  methods: ["GET", "POST"],
  authLevel: "anonymous",
  handler
});

module.exports = { handler };
