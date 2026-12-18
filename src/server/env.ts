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
