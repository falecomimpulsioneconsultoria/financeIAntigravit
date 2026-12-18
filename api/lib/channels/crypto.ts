import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const HKDF_INFO = 'finances-ai:gemini-key:v2';

function getRawSecret(): string {
  const secret = process.env.AI_KEY_ENCRYPTION_SECRET?.trim();
  if (!secret || secret.length < 16) {
    throw new Error(
      'AI_KEY_ENCRYPTION_SECRET não configurada (mínimo 16 caracteres) nas variáveis de ambiente da Vercel.',
    );
  }
  if (secret.length < 32) {
    console.warn(
      '[channels/crypto] Recomenda-se AI_KEY_ENCRYPTION_SECRET com 32 ou mais caracteres.',
    );
  }
  return secret;
}

function deriveKeyV2(secret: string, salt: Buffer): Buffer {
  const derived = crypto.hkdfSync(
    'sha256',
    Buffer.from(secret, 'utf8'),
    salt,
    Buffer.from(HKDF_INFO, 'utf8'),
    32,
  );
  return Buffer.from(derived);
}

function deriveKeyV1(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptSecret(plaintext: string): string {
  const secret = getRawSecret();
  const salt = crypto.randomBytes(SALT_LENGTH);
  const key = deriveKeyV2(secret, salt);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });

  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    'v2',
    salt.toString('base64url'),
    iv.toString('base64url'),
    authTag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

export function decryptSecret(serialized: string): string {
  const parts = serialized.split('.');
  const secret = getRawSecret();

  let key: Buffer;
  let iv: Buffer;
  let authTag: Buffer;
  let ciphertext: Buffer;

  if (parts[0] === 'v2' && parts.length === 5) {
    const salt = Buffer.from(parts[1], 'base64url');
    iv = Buffer.from(parts[2], 'base64url');
    authTag = Buffer.from(parts[3], 'base64url');
    ciphertext = Buffer.from(parts[4], 'base64url');

    if (
      salt.length !== SALT_LENGTH ||
      iv.length !== IV_LENGTH ||
      authTag.length !== AUTH_TAG_LENGTH
    ) {
      throw new Error('Parâmetros criptográficos inválidos.');
    }

    key = deriveKeyV2(secret, salt);
  } else if (parts[0] === 'v1' && parts.length === 4) {
    iv = Buffer.from(parts[1], 'base64url');
    authTag = Buffer.from(parts[2], 'base64url');
    ciphertext = Buffer.from(parts[3], 'base64url');

    if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
      throw new Error('Parâmetros criptográficos inválidos.');
    }

    key = deriveKeyV1(secret);
  } else {
    throw new Error('Formato de chave criptografada inválido.');
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return decrypted.toString('utf8');
}
