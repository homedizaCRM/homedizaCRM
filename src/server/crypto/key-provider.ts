import "server-only";
import { DecryptCommand, EncryptCommand, KMSClient } from "@aws-sdk/client-kms";
import { env } from "@/server/env";
import { unwrapBytes, wrapBytes } from "./aead";

export type EncryptionContext = Record<string, string>;

/** Wraps and unwraps data keys. KMS in production; a local KEK from env in dev and CI. */
export interface KeyProvider {
  readonly id: "local" | "kms";
  wrap(dek: Buffer, context: EncryptionContext): Promise<string>;
  unwrap(wrapped: string, context: EncryptionContext): Promise<Buffer>;
}

const canonical = (ctx: EncryptionContext) =>
  Object.keys(ctx)
    .sort()
    .map((k) => `${k}=${ctx[k]}`)
    .join("&");

export class LocalKeyProvider implements KeyProvider {
  readonly id = "local" as const;
  constructor(private readonly kek: Buffer) {
    if (kek.length !== 32) throw new Error("LOCAL_MASTER_KEY must be 32 bytes");
  }
  async wrap(dek: Buffer, context: EncryptionContext) {
    return `local:${wrapBytes(this.kek, dek, canonical(context))}`;
  }
  async unwrap(wrapped: string, context: EncryptionContext) {
    if (!wrapped.startsWith("local:")) throw new Error("Key was not wrapped by the local provider");
    return unwrapBytes(this.kek, wrapped.slice("local:".length), canonical(context));
  }
}

export class KmsKeyProvider implements KeyProvider {
  readonly id = "kms" as const;
  private readonly client: KMSClient;
  constructor(
    private readonly keyId: string,
    region: string,
  ) {
    this.client = new KMSClient({ region });
  }
  async wrap(dek: Buffer, context: EncryptionContext) {
    const out = await this.client.send(
      new EncryptCommand({ KeyId: this.keyId, Plaintext: dek, EncryptionContext: context }),
    );
    if (!out.CiphertextBlob) throw new Error("KMS returned no ciphertext");
    return `kms:${Buffer.from(out.CiphertextBlob).toString("base64")}`;
  }
  async unwrap(wrapped: string, context: EncryptionContext) {
    if (!wrapped.startsWith("kms:")) throw new Error("Key was not wrapped by KMS");
    const out = await this.client.send(
      new DecryptCommand({
        CiphertextBlob: Buffer.from(wrapped.slice(4), "base64"),
        EncryptionContext: context,
        KeyId: this.keyId,
      }),
    );
    if (!out.Plaintext) throw new Error("KMS returned no plaintext");
    return Buffer.from(out.Plaintext);
  }
}

let provider: KeyProvider | undefined;
export function keyProvider(): KeyProvider {
  if (!provider) {
    const e = env();
    provider =
      e.KEY_PROVIDER === "kms"
        ? new KmsKeyProvider(e.KMS_KEY_ID!, e.AWS_REGION)
        : new LocalKeyProvider(Buffer.from(e.LOCAL_MASTER_KEY!, "base64"));
  }
  return provider;
}
