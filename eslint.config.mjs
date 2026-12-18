import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import tseslint from "typescript-eslint";

const root = dirname(fileURLToPath(import.meta.url));
const ROLE_LITERAL =
  "/^(owner|admin|sales_manager|sales_agent|telecaller|accounts|channel_partner)$/";

export default tseslint.config(
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "drizzle/**",
      "public/**",
      "playwright-report/**",
      "test-results/**",
      ".tmp/**",
      "next-env.d.ts",
    ],
  },
  ...nextVitals,
  ...nextTs,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: root } },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-ignore": true, "ts-nocheck": true, "ts-expect-error": "allow-with-description" },
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  // Rule 2: permission decisions only in src/server/policy.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/server/policy/**", "src/server/db/schema/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: `BinaryExpression[operator=/^[!=]==?$/] > Literal[value=${ROLE_LITERAL}]`,
          message:
            "Role checks belong in src/server/policy (CLAUDE.md rule 2). Use can(), assert() or a policy helper.",
        },
      ],
    },
  },
  // Rule 1: identity/rate-limit pools only where they are needed; business data goes through withTenant().
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/server/auth/**",
      "src/server/crypto/**",
      "src/server/ratelimit/**",
      "src/server/db/**",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/server/db/client",
              importNames: ["authDb", "rateLimitDb"],
              message: "Business queries must use withTenant() (CLAUDE.md rule 1).",
            },
            { name: "pg", message: "Use @/server/db/client (withTenant/withUser)." },
          ],
        },
      ],
    },
  },
  // Client components must not import server code.
  {
    files: ["src/components/**/*.tsx", "src/lib/**/*.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/server/*", "!@/server/actions", "!@/server/actions/*"],
              allowTypeImports: true,
              message: "Client code may only import server actions (types are fine).",
            },
          ],
        },
      ],
    },
  },
  // The console email/SMS provider prints OTPs for local development; env.ts forbids it in production.
  {
    files: ["src/server/notify/**/*.ts"],
    rules: { "no-console": "off" },
  },
  {
    files: ["scripts/**/*.ts", "src/worker.ts", "test/**/*.ts", "e2e/**/*.ts"],
    rules: { "no-console": "off" },
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    extends: [tseslint.configs.disableTypeChecked],
    rules: { "@typescript-eslint/no-floating-promises": "off" },
  },
);
