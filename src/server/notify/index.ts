import "server-only";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { env } from "@/server/env";

export type EmailMessage = { to: string; subject: string; text: string; html?: string };
export type SmsMessage = { to: string; text: string; templateVars?: Record<string, string> };

const OUTBOX = path.join(process.cwd(), ".tmp", "outbox.jsonl");

/** Test-only sink: Playwright reads OTPs and invite links from this file. Never used in production. */
async function writeOutbox(kind: "email" | "sms", payload: object) {
  await mkdir(path.dirname(OUTBOX), { recursive: true });
  await appendFile(
    OUTBOX,
    `${JSON.stringify({ kind, at: new Date().toISOString(), ...payload })}\n`,
  );
}

let ses: SESv2Client | undefined;

export async function sendEmail(msg: EmailMessage) {
  const e = env();
  switch (e.EMAIL_PROVIDER) {
    case "console":
      console.info(`[email] to=${msg.to} subject="${msg.subject}"\n${msg.text}`);
      return;
    case "outbox":
      await writeOutbox("email", msg);
      return;
    case "ses":
      ses ??= new SESv2Client({ region: e.AWS_REGION });
      await ses.send(
        new SendEmailCommand({
          FromEmailAddress: e.EMAIL_FROM,
          Destination: { ToAddresses: [msg.to] },
          Content: {
            Simple: {
              Subject: { Data: msg.subject, Charset: "UTF-8" },
              Body: {
                Text: { Data: msg.text, Charset: "UTF-8" },
                ...(msg.html ? { Html: { Data: msg.html, Charset: "UTF-8" } } : {}),
              },
            },
          },
        }),
      );
      return;
  }
}

export async function sendSms(msg: SmsMessage) {
  const e = env();
  switch (e.SMS_PROVIDER) {
    case "console":
      console.info(`[sms] to=${msg.to}\n${msg.text}`);
      return;
    case "outbox":
      await writeOutbox("sms", msg);
      return;
    case "msg91": {
      // MSG91 OTP API with a DLT-approved template. The template id carries the approved text.
      const res = await fetch("https://control.msg91.com/api/v5/flow", {
        method: "POST",
        headers: { "content-type": "application/json", authkey: e.MSG91_AUTH_KEY ?? "" },
        body: JSON.stringify({
          template_id: e.MSG91_TEMPLATE_ID,
          recipients: [{ mobiles: msg.to.replace(/^\+/, ""), ...msg.templateVars }],
        }),
      });
      if (!res.ok) throw new Error(`SMS provider returned ${res.status}`);
      return;
    }
  }
}
