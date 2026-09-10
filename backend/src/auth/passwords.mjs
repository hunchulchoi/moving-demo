import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const keyLength = 64;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, keyLength);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(password, encodedHash) {
  const [algorithm, encodedSalt, encodedExpected] = encodedHash.split("$");
  if (algorithm !== "scrypt" || !encodedSalt || !encodedExpected) return false;

  try {
    const expected = Buffer.from(encodedExpected, "base64url");
    const actual = await scrypt(password, Buffer.from(encodedSalt, "base64url"), expected.length);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
