import { argon2id } from "hash-wasm";

// Match EncryptedVault.kt exactly: UTF-8 password bytes, raw 16-byte salt,
// Argon2id v1.3, m=65536 KiB, t=3, p=1, 32-byte output.
globalThis.SmartPasswordArgon2id = async (password, salt) => {
  const passwordBytes = new TextEncoder().encode(password);
  try {
    return await argon2id({
      password: passwordBytes,
      salt,
      parallelism: 1,
      iterations: 3,
      memorySize: 65536,
      hashLength: 32,
      outputType: "binary"
    });
  } finally {
    passwordBytes.fill(0);
  }
};
