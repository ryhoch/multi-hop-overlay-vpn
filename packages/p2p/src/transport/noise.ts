import { x25519 } from '@noble/curves/ed25519';
import { chacha20poly1305 } from '@noble/ciphers/chacha';
import { sha256 } from '@noble/hashes/sha256';
import { hmac } from '@noble/hashes/hmac';

// Noise_XX_25519_ChaChaPoly_SHA256

export interface NoiseSession {
  encrypt(plaintext: Uint8Array): Uint8Array;
  decrypt(ciphertext: Uint8Array): Uint8Array;
  remotePubkey: Uint8Array;
}

// ── Primitives ────────────────────────────────────────────────────────────────

function concat(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

// Noise HKDF: 2 outputs (no RFC-5869 info field, just chaining key as salt)
function noiseHkdf2(ck: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] {
  const tempKey = hmac(sha256, ck, ikm);
  const out1 = hmac(sha256, tempKey, new Uint8Array([0x01]));
  const out2 = hmac(sha256, tempKey, concat(out1, new Uint8Array([0x02])));
  return [out1, out2];
}

// 64-bit counter → 12-byte IETF ChaCha20-Poly1305 nonce (little-endian in bytes 4-11)
function makeNonce(n: bigint): Uint8Array {
  const nonce = new Uint8Array(12);
  const view = new DataView(nonce.buffer);
  view.setBigUint64(4, n, true);
  return nonce;
}

// ── HandshakeState ────────────────────────────────────────────────────────────

class HandshakeState {
  private ck: Uint8Array;
  private h: Uint8Array;
  private k: Uint8Array | null = null;
  private n: bigint = 0n;

  constructor() {
    const protocolName = new TextEncoder().encode('Noise_XX_25519_ChaChaPoly_SHA256');
    // Protocol name is > 32 bytes, so h = HASH(protocol_name)
    this.h = sha256(protocolName);
    this.ck = this.h.slice();
  }

  mixHash(data: Uint8Array): void {
    this.h = sha256(concat(this.h, data));
  }

  mixKey(ikm: Uint8Array): void {
    const [newCk, tempK] = noiseHkdf2(this.ck, ikm);
    this.ck = newCk;
    this.k = tempK;
    this.n = 0n;
  }

  encryptAndHash(plaintext: Uint8Array): Uint8Array {
    if (this.k === null) {
      this.mixHash(plaintext);
      return plaintext;
    }
    const nonce = makeNonce(this.n++);
    const cipher = chacha20poly1305(this.k, nonce, this.h);
    const ciphertext = cipher.encrypt(plaintext);
    this.mixHash(ciphertext);
    return ciphertext;
  }

  decryptAndHash(ciphertext: Uint8Array): Uint8Array {
    if (this.k === null) {
      this.mixHash(ciphertext);
      return ciphertext;
    }
    const nonce = makeNonce(this.n++);
    const cipher = chacha20poly1305(this.k, nonce, this.h);
    const plaintext = cipher.decrypt(ciphertext);
    this.mixHash(ciphertext);
    return plaintext;
  }

  split(): [CipherState, CipherState] {
    const [k1, k2] = noiseHkdf2(this.ck, new Uint8Array(0));
    return [new CipherState(k1), new CipherState(k2)];
  }

  get handshakeHash(): Uint8Array {
    return this.h.slice();
  }
}

// ── CipherState (post-handshake) ──────────────────────────────────────────────

class CipherState {
  private n: bigint = 0n;

  constructor(private readonly k: Uint8Array) {}

  encrypt(plaintext: Uint8Array, ad: Uint8Array = new Uint8Array(0)): Uint8Array {
    const nonce = makeNonce(this.n++);
    return chacha20poly1305(this.k, nonce, ad).encrypt(plaintext);
  }

  decrypt(ciphertext: Uint8Array, ad: Uint8Array = new Uint8Array(0)): Uint8Array {
    const nonce = makeNonce(this.n++);
    return chacha20poly1305(this.k, nonce, ad).decrypt(ciphertext);
  }
}

// ── Session implementation ────────────────────────────────────────────────────

function makeSession(
  sendCipher: CipherState,
  recvCipher: CipherState,
  remotePub: Uint8Array,
): NoiseSession {
  return {
    remotePubkey: remotePub,
    encrypt(plaintext: Uint8Array): Uint8Array {
      return sendCipher.encrypt(plaintext);
    },
    decrypt(ciphertext: Uint8Array): Uint8Array {
      return recvCipher.decrypt(ciphertext);
    },
  };
}

// ── Noise XX: Initiator ───────────────────────────────────────────────────────

// Pattern: -> e  /  <- e, ee, s, es  /  -> s, se
export async function noiseHandshakeInitiator(
  localKeypair: { privateKey: Uint8Array; publicKey: Uint8Array },
  _remotePubkey: Uint8Array, // included for API symmetry; learned during handshake
  send: (msg: Uint8Array) => Promise<void>,
  receive: () => Promise<Uint8Array>,
): Promise<NoiseSession> {
  const hs = new HandshakeState();

  // -> e
  const ePriv = x25519.utils.randomPrivateKey();
  const ePub = x25519.getPublicKey(ePriv);
  hs.mixHash(ePub);
  await send(ePub);

  // <- e, ee, s, es
  const msg2 = await receive();
  // msg2 = re_pub (32) || enc_rs (32+16=48) || enc_payload (0+16=16)
  const rePub = msg2.slice(0, 32);
  const encRs = msg2.slice(32, 80);
  const encPayload2 = msg2.slice(80);

  hs.mixHash(rePub);
  hs.mixKey(x25519.getSharedSecret(ePriv, rePub)); // ee
  const rsPub = hs.decryptAndHash(encRs);
  hs.mixKey(x25519.getSharedSecret(ePriv, rsPub)); // es
  hs.decryptAndHash(encPayload2); // verify empty payload

  // -> s, se
  const encS = hs.encryptAndHash(localKeypair.publicKey);
  hs.mixKey(x25519.getSharedSecret(localKeypair.privateKey, rePub)); // se
  const encPayload3 = hs.encryptAndHash(new Uint8Array(0));
  await send(concat(encS, encPayload3));

  const [sendCipher, recvCipher] = hs.split();
  return makeSession(sendCipher, recvCipher, rsPub);
}

// ── Noise XX: Responder ───────────────────────────────────────────────────────

export async function noiseHandshakeResponder(
  localKeypair: { privateKey: Uint8Array; publicKey: Uint8Array },
  send: (msg: Uint8Array) => Promise<void>,
  receive: () => Promise<Uint8Array>,
): Promise<NoiseSession> {
  const hs = new HandshakeState();

  // <- e  (receive initiator's ephemeral)
  const iePub = await receive();
  hs.mixHash(iePub);

  // -> e, ee, s, es
  const ePriv = x25519.utils.randomPrivateKey();
  const ePub = x25519.getPublicKey(ePriv);
  hs.mixHash(ePub);
  hs.mixKey(x25519.getSharedSecret(ePriv, iePub)); // ee
  const encS = hs.encryptAndHash(localKeypair.publicKey);
  hs.mixKey(x25519.getSharedSecret(localKeypair.privateKey, iePub)); // es
  const encPayload2 = hs.encryptAndHash(new Uint8Array(0));
  await send(concat(ePub, encS, encPayload2));

  // <- s, se
  const msg3 = await receive();
  // msg3 = enc_is (32+16=48) || enc_payload (0+16=16)
  const encIs = msg3.slice(0, 48);
  const encPayload3 = msg3.slice(48);
  const isPub = hs.decryptAndHash(encIs);
  hs.mixKey(x25519.getSharedSecret(ePriv, isPub)); // se: DH(resp.ephemeral, init.static)
  hs.decryptAndHash(encPayload3);

  const [recvCipher, sendCipher] = hs.split();
  return makeSession(sendCipher, recvCipher, isPub);
}
