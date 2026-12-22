import { deflateSync, crc32 } from "node:zlib";
import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

/** A tiny valid PNG (4 x 4, brand green) to upload as a listing photo. */
function png(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4, 0);
  ihdr.writeUInt32BE(4, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.from([0, ...Array.from({ length: 4 }, () => [31, 122, 99]).flat()]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat([row, row, row, row]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("portal listings: an agent writes a listing for an owner's home, adds a photo and publishes it", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "agent2@sabarmati.example.com");
  await page.goto("/inventory?tab=portals");
  await expect(page.getByTestId("portal-listings")).toContainText("Well-kept 2 BHK resale");
  // Feeds are for admins only.
  await expect(page.getByTestId("feeds")).toHaveCount(0);

  await page
    .getByTestId("unlisted")
    .getByRole("listitem")
    .filter({ hasText: "Shivalik Greens" })
    .getByRole("link", { name: "Write listing" })
    .click();
  const card = page.getByTestId("portal-listing");
  await card.getByLabel("Headline").fill("Call 98250 12345 for this flat");
  await card.getByRole("button", { name: "Write listing" }).click();
  await expect(card.getByText(/Leave out phone numbers and emails/).first()).toBeVisible();
  await card.getByLabel("Headline").fill("East-facing 3 BHK in Shivalik Greens");
  await card.getByLabel("Description").fill("Fourth floor, one parking, six years old.");
  await card.getByRole("button", { name: "Write listing" }).click();
  await expect(card.getByText("Saved.")).toBeVisible();
  await expect(card).toContainText("Draft");

  // Publishing needs a photo.
  await card.getByRole("button", { name: "Publish" }).click();
  await expect(card.getByText("Add at least one photo first.")).toBeVisible();
  await card.locator('input[type="file"]').setInputFiles({
    name: "flat.png",
    mimeType: "image/png",
    buffer: png(),
  });
  await expect(card.getByTestId("photos").getByRole("img")).toHaveCount(1);
  await card.getByRole("button", { name: "Publish" }).click();
  await expect(card).toContainText("On portals");
  await expect(card.getByTestId("listing-why")).toContainText("On 1 portal feed");

  await page.goto("/inventory?tab=portals");
  await expect(
    page.getByTestId("listing-row").filter({ hasText: "East-facing 3 BHK in Shivalik Greens" }),
  ).toContainText("On portals");
  expect(problems).toEqual([]);
});
