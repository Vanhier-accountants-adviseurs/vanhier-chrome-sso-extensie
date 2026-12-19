// Omgevingen en hun app-registraties, plus hulpfuncties voor tokens en invoer.
const { controleerToken } = require("./token");
const { base32Decode } = require("./totp");

const SCOPE = "access_as_user";

const OMGEVINGEN = {
  vanhier: { naam: "Vanhier BV", clientId: () => process.env.TWINFIELD_VANHIER_CLIENT_ID },
  kaaphoorn: { naam: "Kaap Hoorn", clientId: () => process.env.TWINFIELD_KAAPHOORN_CLIENT_ID }
};

const HEADERS = { "Cache-Control": "no-store" };

function antwoord(status, body) {
  return { status, headers: HEADERS, jsonBody: body };
}

// Claims als het Bearer-token geldig is voor deze app-registratie, anders null.
async function claimsVoor(request, clientId) {
  const match = (request.headers.get("authorization") || "").match(/^Bearer\s+(\S+)$/i);
  if (!match || !clientId) return null;

  return controleerToken(match[1], {
    tenantId: process.env.TENANT_ID,
    audience: clientId,
    scope: SCOPE
  });
}

function wieIs(claims) {
  return claims.preferred_username || claims.upn || claims.name || claims.oid;
}

// Controleert de invoer van gebruikersnaam, wachtwoord en sleutel.
// Met verplicht=false mogen velden leeg zijn (dan blijft de oude waarde).
function controleerGegevens({ username, password, sleutel }, verplicht = true) {
  const uit = {
    username: typeof username === "string" ? username.trim() : "",
    password: typeof password === "string" ? password : "",
    sleutel: typeof sleutel === "string" ? sleutel.replace(/[\s-]+/g, "").toUpperCase() : ""
  };

  // De authenticator-sleutel is optioneel: zonder sleutel vult de gebruiker
  // de code zelf in op het codescherm.
  if (verplicht && (!uit.username || !uit.password)) {
    return { fout: "Vul gebruikersnaam en wachtwoord in." };
  }
  if (uit.username.length > 200 || uit.password.length > 200) {
    return { fout: "Gebruikersnaam of wachtwoord is te lang." };
  }
  if (uit.sleutel) {
    if (!/^[A-Z2-7]+=*$/.test(uit.sleutel) || base32Decode(uit.sleutel).length < 10) {
      return { fout: "De sleutel is ongeldig. Gebruik de geheime sleutel (letters A-Z en cijfers 2-7) uit de authenticator-instelling." };
    }
  }

  return { gegevens: uit };
}

module.exports = { OMGEVINGEN, antwoord, claimsVoor, wieIs, controleerGegevens };
