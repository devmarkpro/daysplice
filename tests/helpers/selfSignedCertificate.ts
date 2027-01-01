import { Buffer } from "node:buffer";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";

/**
 * Builds a throwaway self-signed certificate for 127.0.0.1 in memory, so TLS tests can stand in
 * for a root that only the operating system trusts without committing a private key.
 */
export interface SelfSignedCertificate {
  readonly certificatePem: string;
  readonly privateKeyPem: string;
}

const OID_COMMON_NAME = "2.5.4.3";
const OID_ECDSA_WITH_SHA384 = "1.2.840.10045.4.3.3";
const OID_BASIC_CONSTRAINTS = "2.5.29.19";
const OID_SUBJECT_ALT_NAME = "2.5.29.17";
const LOOPBACK_IPV4 = [127, 0, 0, 1];

function encodeLength(length: number): Buffer {
  if (length < 0x80) {
    return Buffer.from([length]);
  }
  const bytes: number[] = [];
  for (let remaining = length; remaining > 0; remaining = Math.floor(remaining / 256)) {
    bytes.unshift(remaining % 256);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function encode(tag: number, ...contents: Buffer[]): Buffer {
  const body = Buffer.concat(contents);
  return Buffer.concat([Buffer.from([tag]), encodeLength(body.length), body]);
}

const sequence = (...contents: Buffer[]): Buffer => encode(0x30, ...contents);
const set = (...contents: Buffer[]): Buffer => encode(0x31, ...contents);
const explicitTag = (tagNumber: number, content: Buffer): Buffer => encode(0xa0 | tagNumber, content);
const octetString = (content: Buffer): Buffer => encode(0x04, content);
const booleanTrue = (): Buffer => encode(0x01, Buffer.from([0xff]));

function objectIdentifier(dotted: string): Buffer {
  const [first = 0, second = 0, ...rest] = dotted.split(".").map(Number);
  const bytes = [40 * first + second];
  for (const arc of rest) {
    const encoded = [arc % 128];
    for (let remaining = Math.floor(arc / 128); remaining > 0; remaining = Math.floor(remaining / 128)) {
      encoded.unshift((remaining % 128) | 0x80);
    }
    bytes.push(...encoded);
  }
  return encode(0x06, Buffer.from(bytes));
}

function utcTime(date: Date): Buffer {
  const iso = date.toISOString();
  const compact = `${iso.slice(2, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
  return encode(0x17, Buffer.from(compact, "ascii"));
}

function distinguishedName(commonName: string): Buffer {
  return sequence(set(sequence(objectIdentifier(OID_COMMON_NAME), encode(0x0c, Buffer.from(commonName, "utf8")))));
}

function positiveSerialNumber(): Buffer {
  const serial = randomBytes(8);
  serial[0] = ((serial[0] ?? 0) & 0x7f) | 0x01;
  return encode(0x02, serial);
}

function toPem(label: string, der: Buffer): string {
  const lines = der.toString("base64").match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

export function createSelfSignedLoopbackCertificate(commonName = "Daysplice test root"): SelfSignedCertificate {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "secp384r1" });
  const signatureAlgorithm = sequence(objectIdentifier(OID_ECDSA_WITH_SHA384));
  const name = distinguishedName(commonName);
  const nowMs = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  const extensions = sequence(
    sequence(objectIdentifier(OID_BASIC_CONSTRAINTS), booleanTrue(), octetString(sequence(booleanTrue()))),
    sequence(
      objectIdentifier(OID_SUBJECT_ALT_NAME),
      octetString(sequence(encode(0x87, Buffer.from(LOOPBACK_IPV4)))),
    ),
  );

  const toBeSigned = sequence(
    explicitTag(0, encode(0x02, Buffer.from([0x02]))),
    positiveSerialNumber(),
    signatureAlgorithm,
    name,
    sequence(utcTime(new Date(nowMs - dayMs)), utcTime(new Date(nowMs + dayMs))),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    explicitTag(3, extensions),
  );
  const signature = sign("sha384", toBeSigned, privateKey);
  const certificate = sequence(toBeSigned, signatureAlgorithm, encode(0x03, Buffer.from([0x00]), signature));

  return {
    certificatePem: toPem("CERTIFICATE", certificate),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}
