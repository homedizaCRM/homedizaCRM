import "server-only";
import { z } from "zod";
import { normalizePem } from "@/lib/pg-connection";

const base64Key = z
  .string()
  .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64-encoded");

const EnvSchema = z
  .object({
    /** Where this deployment runs. Required (no default) so a production deploy cannot fall back to dev keys. */
    /**
     * demo: a public deployment with fictional seed data only. https and a verified database TLS
     * certificate are required, but local keys and console OTPs are allowed. Never load real data.
     */
    APP_ENV: z.enum(["development", "test", "demo", "staging", "production"]),
    APP_URL: z.url(),
    DATABASE_URL: z.string().min(1),
    AUTH_DATABASE_URL: z.string().min(1),
    /** PEM of the database server's CA. When set, TLS is required and verified. */
    DATABASE_CA_CERT: z.string().optional(),
    /** Connections per pool. Keep low on serverless (Vercel) behind a pooler. */
    DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
    /** Shared secret Vercel Cron sends as `Authorization: Bearer <secret>`. */
    CRON_SECRET: z.string().min(32).optional(),
    BETTER_AUTH_SECRET: z.string().min(32),
    /**
     * Two-step sign-in (TOTP). Parked for now (ADR 0015): "off" means nobody is asked for a code and
     * the 2FA screens are hidden. Set "on" to bring back required 2FA for Owner and Admin.
     */
    MFA_MODE: z.enum(["off", "on"]).default("off"),
    KEY_PROVIDER: z.enum(["local", "kms"]).default("local"),
    LOCAL_MASTER_KEY: base64Key.optional(),
    KMS_KEY_ID: z.string().optional(),
    AWS_REGION: z.string().default("ap-south-1"),
    BLIND_INDEX_SECRET: base64Key,
    EMAIL_PROVIDER: z.enum(["console", "outbox", "ses"]).default("console"),
    EMAIL_FROM: z.string().default("HomedizaCRM <no-reply@example.com>"),
    SMS_PROVIDER: z.enum(["console", "outbox", "msg91"]).default("console"),
    MSG91_AUTH_KEY: z.string().optional(),
    MSG91_TEMPLATE_ID: z.string().optional(),
    /**
     * Where documents and voice notes are kept. none: uploads are switched off. disk: a local
     * folder, development and test only. s3: a private bucket (AWS S3, MinIO, or any S3 API).
     */
    STORAGE_PROVIDER: z.enum(["none", "disk", "s3"]).default("none"),
    STORAGE_DISK_DIR: z.string().default(".data/files"),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_ENDPOINT: z.url().optional(),
    S3_FORCE_PATH_STYLE: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    /** Server-side encryption. aws:kms (with S3_KMS_KEY_ID) is required in staging and production. */
    S3_SSE: z.enum(["aws:kms", "AES256", "none"]).default("aws:kms"),
    S3_KMS_KEY_ID: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.KEY_PROVIDER === "local" && !env.LOCAL_MASTER_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["LOCAL_MASTER_KEY"],
        message: "required when KEY_PROVIDER=local",
      });
    }
    if (env.KEY_PROVIDER === "kms" && !env.KMS_KEY_ID) {
      ctx.addIssue({
        code: "custom",
        path: ["KMS_KEY_ID"],
        message: "required when KEY_PROVIDER=kms",
      });
    }
    if (env.STORAGE_PROVIDER === "s3" && !env.S3_BUCKET) {
      ctx.addIssue({
        code: "custom",
        path: ["S3_BUCKET"],
        message: "required when STORAGE_PROVIDER=s3",
      });
    }
    if (
      env.STORAGE_PROVIDER === "disk" &&
      env.APP_ENV !== "development" &&
      env.APP_ENV !== "test"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["STORAGE_PROVIDER"],
        message: "disk storage is for development and test only",
      });
    }
    const deployed =
      env.APP_ENV === "demo" || env.APP_ENV === "staging" || env.APP_ENV === "production";
    if (deployed) {
      if (!env.APP_URL.startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          path: ["APP_URL"],
          message: "deployed environments must use https",
        });
      }
      if (!normalizePem(env.DATABASE_CA_CERT)) {
        ctx.addIssue({
          code: "custom",
          path: ["DATABASE_CA_CERT"],
          message:
            "deployed environments need the database CA certificate (paste the whole .crt file)",
        });
      }
    }
    if (env.APP_ENV === "production" || env.APP_ENV === "staging") {
      if (env.KEY_PROVIDER !== "kms") {
        ctx.addIssue({
          code: "custom",
          path: ["KEY_PROVIDER"],
          message: "staging and production must use kms",
        });
      }
      if (env.STORAGE_PROVIDER === "s3" && (env.S3_SSE !== "aws:kms" || !env.S3_KMS_KEY_ID)) {
        ctx.addIssue({
          code: "custom",
          path: ["S3_SSE"],
          message: "staging and production must use SSE-KMS (S3_SSE=aws:kms and S3_KMS_KEY_ID)",
        });
      }
      if (env.EMAIL_PROVIDER !== "ses" || env.SMS_PROVIDER !== "msg91") {
        ctx.addIssue({
          code: "custom",
          path: ["EMAIL_PROVIDER"],
          message: "staging and production must use real OTP providers",
        });
      }
      if (!env.APP_URL.startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          path: ["APP_URL"],
          message: "staging and production must use https",
        });
      }
    }
  });

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;

/** Parsed, validated environment. Throws on first use if anything is missing or malformed. */
export function env(): Env {
  if (!cached) {
    // On Vercel, default APP_URL to the project's production domain so it needn't be typed in.
    const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
    const source =
      !process.env.APP_URL && vercelHost
        ? { ...process.env, APP_URL: `https://${vercelHost}` }
        : process.env;
    const parsed = EnvSchema.safeParse(source);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      throw new Error(`Invalid environment: ${issues}`);
    }
    cached = parsed.data;
  }
  return cached;
}

export const isSecureContext = () => env().APP_URL.startsWith("https://");
