import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/server/auth";
import { defineExternalRoute } from "@/server/ops/route";

const handler = (req: Request) =>
  toNextJsHandler(auth())[req.method === "GET" ? "GET" : "POST"](req);

export const { GET, POST } = defineExternalRoute(
  "auth.library",
  "Better Auth runs as homediza_auth, which has no grants on any tenant table (catalogue test).",
  { GET: handler, POST: handler },
);
