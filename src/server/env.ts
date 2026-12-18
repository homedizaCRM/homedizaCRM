import "server-only";
import { z } from "zod";

const base64Key = z
  .string()
  .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64-encoded");

const EnvSchema = z
  .object({
    /** Where this deployment runs. Required (no default) so a production deploy cannot fall back to dev keys. */
    APP_ENV: z.enum(["development", "test", "staging", "production"]),
    APP_URL: z.url(),
    DATABASE_URL: z.string().min(1),
    AUTH_DATABASE_URL: z.string().min(1),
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
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      throw new Error(`Invalid environment: ${issues}`);
    }
    cached = parsed.data;
  }
  return cached;
}

export const isSecureContext = () => env().APP_URL.startsWith("https://");
