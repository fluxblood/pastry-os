/**
 * Криптография приложения: PIN профиля, контрольные суммы бэкапов, шифрование.
 * Используется WebCrypto (браузер и Node ≥ 18).
 */

const PIN_ITERATIONS = 150_000;
const PIN_KEY_LEN = 32;

function webcrypto(): Crypto {
  const value = globalThis.crypto;
  if (!value?.subtle) throw new Error('WebCrypto недоступен в этом окружении');
  return value;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(value: string): Uint8Array {
  const clean = value.replace(/[^0-9a-f]/gi, '');
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  webcrypto().getRandomValues(bytes);
  return bytes;
}

async function pbkdf2(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const baseKey = await webcrypto().subtle.importKey('raw', encoder.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await webcrypto().subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' },
    baseKey,
    PIN_KEY_LEN * 8,
  );
  return new Uint8Array(bits);
}

/** Хеш PIN: PBKDF2-SHA256, 150 000 итераций, случайная соль 16 байт. */
export async function hashPin(pin: string, saltHex?: string): Promise<{ hash: string; salt: string }> {
  const salt = saltHex ? fromHex(saltHex) : randomBytes(16);
  const derived = await pbkdf2(pin, salt, PIN_ITERATIONS);
  return { hash: toHex(derived), salt: toHex(salt) };
}

export async function verifyPin(pin: string, hash: string, salt: string): Promise<boolean> {
  const derived = await pbkdf2(pin, fromHex(salt), PIN_ITERATIONS);
  const expected = fromHex(hash);
  if (expected.length !== derived.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= (expected[i] ?? 0) ^ (derived[i] ?? 0);
  return diff === 0;
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const digest = await webcrypto().subtle.digest('SHA-256', data as unknown as BufferSource);
  return toHex(new Uint8Array(digest));
}

async function deriveAesKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const baseKey = await webcrypto().subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return webcrypto().subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: 120_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface EncryptedPayload {
  v: 1;
  alg: 'AES-GCM';
  salt: string;
  iv: string;
  data: string;
}

/** Шифрование бэкапа паролем (опционально). */
export async function encryptText(plain: string, password: string): Promise<EncryptedPayload> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveAesKey(password, salt);
  const cipher = await webcrypto().subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    new TextEncoder().encode(plain),
  );
  return { v: 1, alg: 'AES-GCM', salt: toHex(salt), iv: toHex(iv), data: toBase64(new Uint8Array(cipher)) };
}

export async function decryptText(payload: EncryptedPayload, password: string): Promise<string> {
  const key = await deriveAesKey(password, fromHex(payload.salt));
  const plain = await webcrypto().subtle.decrypt(
    { name: 'AES-GCM', iv: fromHex(payload.iv) as unknown as BufferSource },
    key,
    fromBase64(payload.data) as unknown as BufferSource,
  );
  return new TextDecoder().decode(plain);
}
