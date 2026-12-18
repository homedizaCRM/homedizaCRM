import "server-only";
import type { BetterAuthOptions, DBAdapter, DBTransactionAdapter, Where } from "better-auth/types";
import { blindIndex, decryptPlatform, encryptPlatform } from "@/server/crypto";
import { normalizeEmail, normalizePhone } from "@/lib/phone";

/**
 * Wraps Better Auth's database adapter so identity PII never reaches the database in plaintext.
 *
 *   user.email        -> blind index (HMAC) in `email`, AES-GCM ciphertext in `emailEnc`
 *   user.phoneNumber  -> blind index in `phone_number`, ciphertext in `phoneNumberEnc`
 *   verification.identifier (contains the email or phone) -> HMAC
 *
 * Lookups by these fields are equality-only, so hashing the WHERE value finds the row. Rows coming
 * back are decrypted, so Better Auth sees normal values.
 */
type Row = Record<string, unknown>;

const EMAIL_FIELD = { table: "users", column: "email" };
const PHONE_FIELD = { table: "users", column: "phone_number" };

const hashEmail = (v: string) => blindIndex("platform", "email", normalizeEmail(v));
const hashPhone = (v: string) => blindIndex("platform", "phone", normalizePhone(v) ?? v.trim());
const hashIdentifier = (v: string) => blindIndex("platform", "identifier", v);

function hasherFor(model: string, field: string): ((v: string) => string) | null {
  if (model === "user" && field === "email") return hashEmail;
  if (model === "user" && field === "phoneNumber") return hashPhone;
  if (model === "verification" && field === "identifier") return hashIdentifier;
  return null;
}

function encodeWhere(model: string, where: Where[] | undefined): Where[] | undefined {
  if (!where) return where;
  return where.map((w) => {
    const h = hasherFor(model, w.field);
    if (!h || w.value === null) return w;
    const op = w.operator ?? "eq";
    if (op === "eq" || op === "ne") {
      if (typeof w.value !== "string") return w;
      return { ...w, value: h(w.value) };
    }
    if (op === "in" || op === "not_in") {
      if (!Array.isArray(w.value)) return w;
      return { ...w, value: (w.value as string[]).map((v) => h(String(v))) };
    }
    throw new Error(`Unsupported operator "${op}" on encrypted field ${model}.${w.field}`);
  });
}

async function encodeData(model: string, data: Row): Promise<Row> {
  const out: Row = { ...data };
  if (model === "user") {
    if (typeof data.email === "string" && data.email) {
      const email = normalizeEmail(data.email);
      out.email = hashEmail(email);
      out.emailEnc = await encryptPlatform(EMAIL_FIELD, email);
    }
    if (typeof data.phoneNumber === "string" && data.phoneNumber) {
      const phone = normalizePhone(data.phoneNumber) ?? data.phoneNumber.trim();
      out.phoneNumber = hashPhone(phone);
      out.phoneNumberEnc = await encryptPlatform(PHONE_FIELD, phone);
    }
  }
  if (model === "verification" && typeof data.identifier === "string") {
    out.identifier = hashIdentifier(data.identifier);
  }
  return out;
}

async function decodeUser(row: Row): Promise<Row> {
  const out: Row = { ...row };
  if (typeof row.emailEnc === "string")
    out.email = await decryptPlatform(EMAIL_FIELD, row.emailEnc);
  if (typeof row.phoneNumberEnc === "string")
    out.phoneNumber = await decryptPlatform(PHONE_FIELD, row.phoneNumberEnc);
  else if (row.phoneNumber) out.phoneNumber = null;
  delete out.emailEnc;
  delete out.phoneNumberEnc;
  return out;
}

async function decode<T>(model: string, row: T): Promise<T> {
  if (!row || typeof row !== "object") return row;
  let out = row as Row;
  if (model === "user") out = await decodeUser(out);
  // Joined user (e.g. session + user)
  if (out.user && typeof out.user === "object")
    out = { ...out, user: await decodeUser(out.user as Row) };
  return out as T;
}

/** Make sure ciphertext columns are fetched whenever their plaintext field is selected. */
function withEncSelect(model: string, select: string[] | undefined) {
  if (!select || model !== "user") return select;
  const s = new Set(select);
  if (s.has("email")) s.add("emailEnc");
  if (s.has("phoneNumber")) s.add("phoneNumberEnc");
  return [...s];
}

function wrap<A extends DBTransactionAdapter>(a: A): A {
  return {
    ...a,
    create: async (args) =>
      decode(
        args.model,
        await a.create({
          ...args,
          data: (await encodeData(args.model, args.data as Row)) as typeof args.data,
          select: withEncSelect(args.model, args.select),
        }),
      ),
    findOne: async (args) =>
      decode(
        args.model,
        await a.findOne({
          ...args,
          where: encodeWhere(args.model, args.where)!,
          select: withEncSelect(args.model, args.select),
        }),
      ),
    findMany: async (args) => {
      const rows = await a.findMany({
        ...args,
        where: encodeWhere(args.model, args.where),
        select: withEncSelect(args.model, args.select),
      });
      return Promise.all(rows.map((r) => decode(args.model, r)));
    },
    count: (args) => a.count({ ...args, where: encodeWhere(args.model, args.where) }),
    update: async (args) =>
      decode(
        args.model,
        await a.update({
          ...args,
          where: encodeWhere(args.model, args.where)!,
          update: await encodeData(args.model, args.update),
        }),
      ),
    updateMany: async (args) =>
      a.updateMany({
        ...args,
        where: encodeWhere(args.model, args.where)!,
        update: await encodeData(args.model, args.update),
      }),
    delete: (args) => a.delete({ ...args, where: encodeWhere(args.model, args.where)! }),
    deleteMany: (args) => a.deleteMany({ ...args, where: encodeWhere(args.model, args.where)! }),
    consumeOne: async (args) =>
      decode(
        args.model,
        await a.consumeOne({ ...args, where: encodeWhere(args.model, args.where)! }),
      ),
  };
}

export function piiAdapter(inner: (options: BetterAuthOptions) => DBAdapter<BetterAuthOptions>) {
  return (options: BetterAuthOptions): DBAdapter<BetterAuthOptions> => {
    const a = inner(options);
    const wrapped = wrap(a) as DBAdapter<BetterAuthOptions>;
    return {
      ...wrapped,
      transaction: (cb) => a.transaction((trx) => cb(wrap(trx))),
    };
  };
}
