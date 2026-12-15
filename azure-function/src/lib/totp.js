// TOTP volgens RFC 6238: SHA-1, 6 cijfers, 30 seconden.
const crypto = require("node:crypto");

function base32Decode(input) {
  const alfabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const schoon = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let waarde = 0;
  const bytes = [];

  for (const teken of schoon) {
    waarde = (waarde << 5) | alfabet.indexOf(teken);
    bits += 5;
    if (bits >= 8) {
      bytes.push((waarde >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

function totp(secret, tijdMs) {
  const teller = Math.floor(tijdMs / 1000 / 30);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(teller));

  const hmac = crypto.createHmac("sha1", base32Decode(secret)).update(buffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;

  return String(code).padStart(6, "0");
}

// Code die nog minstens 5 seconden geldig is.
async function verseCode(secret) {
  const resterend = 30_000 - (Date.now() % 30_000);

  if (resterend < 5_000) {
    await new Promise(resolve => setTimeout(resolve, resterend + 200));
  }

  return totp(secret, Date.now());
}

module.exports = { totp, verseCode, base32Decode };
