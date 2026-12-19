import { describe, expect, it } from "vitest";
import {
  detectPortal,
  parseGoogle,
  parseMetaLead,
  parseMetaWebhook,
  parseMissedCall,
  parsePortalEmail,
  parseWebForm,
  parseWebhook,
  readInboundEmail,
} from "./parsers";

// Sample payloads are fictional. Portal email layouts are representative, not copies; tune the
// label lists in parsers.ts when real samples arrive.

describe("Google Ads lead form", () => {
  it("reads columns, key, id and test flag", () => {
    const { lead, googleKey } = parseGoogle({
      lead_id: "TeSter-123",
      api_version: "1.0",
      form_id: 40000,
      campaign_id: 12345,
      google_key: "secret-key",
      is_test: true,
      user_column_data: [
        { column_id: "FULL_NAME", string_value: "Meera  Shah", column_name: "Full Name" },
        { column_id: "PHONE_NUMBER", string_value: "+919825011111" },
        { column_id: "EMAIL", string_value: "meera@example.com" },
        { column_id: "CITY", string_value: "Ahmedabad" },
        { column_name: "Preferred BHK", string_value: "3 BHK" },
      ],
    });
    expect(googleKey).toBe("secret-key");
    expect(lead).toMatchObject({
      name: "Meera Shah",
      phone: "+919825011111",
      email: "meera@example.com",
      localities: ["Ahmedabad"],
      externalId: "TeSter-123",
      isTest: true,
      message: "Preferred BHK: 3 BHK",
    });
  });
  it("joins first and last names", () => {
    const { lead } = parseGoogle({
      user_column_data: [
        { column_id: "FIRST_NAME", string_value: "Raj" },
        { column_id: "LAST_NAME", string_value: "Patel" },
      ],
    });
    expect(lead.name).toBe("Raj Patel");
  });
  it("survives junk", () => {
    expect(parseGoogle("nope").lead.name).toBeNull();
    expect(parseGoogle({ user_column_data: "x" }).lead.phone).toBeNull();
  });
});

describe("Meta lead ads", () => {
  it("lists leadgen ids from the webhook", () => {
    expect(
      parseMetaWebhook({
        object: "page",
        entry: [
          {
            changes: [
              { field: "leadgen", value: { leadgen_id: "444", page_id: "1", form_id: "2" } },
              { field: "feed", value: { leadgen_id: "ignored" } },
            ],
          },
        ],
      }),
    ).toEqual([{ leadgenId: "444", pageId: "1", formId: "2" }]);
  });
  it("reads field_data", () => {
    const lead = parseMetaLead({
      id: "444",
      ad_name: "Motera 3BHK Diwali",
      field_data: [
        { name: "full_name", values: ["Kiran Joshi"] },
        { name: "phone_number", values: ["+917000011111"] },
        { name: "when_do_you_plan_to_buy?", values: ["Within 3 months"] },
      ],
    });
    expect(lead).toMatchObject({
      name: "Kiran Joshi",
      phone: "+917000011111",
      externalId: "444",
      subSource: "Motera 3BHK Diwali",
    });
    expect(lead.message).toContain("Within 3 months");
  });
});

describe("web form", () => {
  it("reads fields, consent and the honeypot", () => {
    const r = parseWebForm({
      name: "Asha",
      phone: "9825012345",
      consent_whatsapp: "on",
      website: "",
    });
    expect(r.bot).toBe(false);
    expect(r.lead.consent).toEqual({ marketing: false, whatsapp: true });
    expect(parseWebForm({ website: "http://spam" }).bot).toBe(true);
  });
});

describe("generic webhook", () => {
  it("understands common key spellings and nesting", () => {
    expect(
      parseWebhook({
        data: { "Full Name": "Vik Rao", Mobile_Number: 9825099999, Project: "Skyline", lead_id: 7 },
      }),
    ).toMatchObject({
      name: "Vik Rao",
      phone: "9825099999",
      projectHint: "Skyline",
      externalId: "7",
    });
  });
});

describe("missed call", () => {
  it("reads Exotel and Knowlarity fields", () => {
    expect(
      parseMissedCall({ CallFrom: "09825012345", CallSid: "abc", CallTo: "07940001234" }),
    ).toMatchObject({
      phone: "09825012345",
      externalId: "abc",
      subSource: "Number …1234",
    });
    expect(parseMissedCall({ caller_id: "+919825012345", uuid: "u1" }).externalId).toBe("u1");
  });
});

describe("portal emails", () => {
  it("parses a 99acres-style response email", () => {
    const e = readInboundEmail({
      from: "99acres <responses@99acres.example>",
      subject: "You have a new response on your property",
      text: [
        "Dear Partner,",
        "You have received a response from Neha Trivedi for your listing.",
        "",
        "Name : Neha Trivedi",
        "Mobile : +91-9825033333",
        "Email : neha.t@example.com",
        "Project : Sabarmati Skyline",
        "Locality : Motera",
        "Message : Interested in 3 BHK, please call after 6 pm",
      ].join("\n"),
      message_id: "<abc@99acres>",
    });
    const lead = parsePortalEmail(e);
    expect(lead).toMatchObject({
      portal: "99acres",
      name: "Neha Trivedi",
      phone: "+91-9825033333",
      email: "neha.t@example.com",
      projectHint: "Sabarmati Skyline",
      localities: ["Motera"],
      subSource: "99acres",
      externalId: "<abc@99acres>",
    });
  });
  it("parses a MagicBricks-style email with an HTML body", () => {
    const e = readInboundEmail({
      sender: "alerts@magicbricks.example",
      subject: "Magicbricks: Buyer enquiry",
      "body-html":
        "<p>Buyer Name: Arvind Mehta</p><p>Contact Number: 9825044444</p><p>Budget: 80 Lac - 1 Cr</p><p>Email ID: arvind@example.com</p>",
    });
    expect(parsePortalEmail(e)).toMatchObject({
      portal: "magicbricks",
      name: "Arvind Mehta",
      phone: "9825044444",
      email: "arvind@example.com",
      budget: "80 Lac - 1 Cr",
    });
  });
  it("falls back to patterns when there are no labels", () => {
    const e = readInboundEmail({
      from: "noreply@housing.example",
      subject: "New lead on Housing",
      text: "Good news! An enquiry from Pooja Iyer, call her on 98250 55555 or write to pooja@example.com.",
    });
    expect(detectPortal(e)).toBe("housing");
    expect(parsePortalEmail(e)).toMatchObject({
      name: "Pooja Iyer",
      phone: "98250 55555",
      email: "pooja@example.com",
    });
  });
});
