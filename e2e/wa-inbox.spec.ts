import { expect, test } from "@playwright/test";
import { signInToToday, watchConsole } from "./helpers";

test("WhatsApp inbox: read a buyer's message, reply, get another, mark the chat done", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "agent2@sabarmati.example.com");
  const nav = page.getByRole("navigation", { name: "Main navigation" }).first();
  const inboxLink = nav.getByRole("link", { name: /Inbox/ });
  await expect(inboxLink).toHaveText(/Inbox\d+/);
  const before = Number((await inboxLink.innerText()).replace(/\D/g, ""));
  await inboxLink.click();
  await expect(page.getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();

  const list = page.getByTestId("inbox-list");
  await list.getByRole("link", { name: /Priya Soni/ }).click();
  const chat = page.getByTestId("chat");
  await expect(chat.getByRole("heading", { name: "Priya Soni" })).toBeVisible();
  const incoming = chat.getByTestId("bubble-in");
  await expect(incoming.last()).toContainText("Photo");
  await expect(incoming.last()).toContainText("Same price for the corner flat?");
  // Opening the chat reads it: the badge goes.
  await expect(inboxLink).toHaveText(before > 1 ? `Inbox${before - 1}` : "Inbox");

  // A free reply, inside the 24-hour window.
  await expect(chat.getByText(/Free replies allowed until/)).toBeVisible();
  await chat.getByLabel("Your reply").fill("Yes, the corner flat is at the same price.");
  await chat.getByRole("button", { name: "Send on WhatsApp" }).click();
  await expect(chat.getByTestId("bubble-out").last()).toContainText(
    "Yes, the corner flat is at the same price.",
  );
  await expect(chat.getByLabel("Your reply")).toHaveValue("");

  // Demo: the buyer writes back.
  await chat.getByRole("button", { name: "Try a test message from this buyer" }).click();
  await chat.getByTestId("test-lead").getByLabel("Message").fill("Great, I will come on Sunday.");
  await chat.getByRole("button", { name: "Pretend the buyer wrote this" }).click();
  await expect(incoming.last()).toContainText("Great, I will come on Sunday.");

  // Done takes it out of the open list until the buyer writes again.
  await chat.getByRole("button", { name: "Mark done" }).click();
  await expect(chat.getByRole("button", { name: "Reopen" })).toBeVisible();
  await page.goto("/inbox?filter=done");
  await expect(list.getByRole("link", { name: /Priya Soni/ })).toBeVisible();
  await page.goto("/inbox?filter=mine");
  await expect(list.getByRole("link", { name: /Priya Soni/ })).toHaveCount(0);

  // The lead page links to the chat.
  await page.goto("/inbox?filter=done");
  await list.getByRole("link", { name: /Priya Soni/ }).click();
  await chat.getByRole("link", { name: "Open lead" }).click();
  await expect(page.getByTestId("open-chat")).toBeVisible();

  expect(problems).toEqual([]);
});

test("WhatsApp inbox: a closed window asks for a template, and a new number makes a lead", async ({
  page,
}) => {
  const problems = watchConsole(page);
  await signInToToday(page, "manager@sabarmati.example.com");
  await page.goto("/inbox?filter=all");
  const list = page.getByTestId("inbox-list");
  await list.getByRole("link", { name: /Rohan Bhatt/ }).click();
  const chat = page.getByTestId("chat");
  await expect(chat.getByText(/more than 24 hours since the buyer's last message/)).toBeVisible();
  await expect(chat.getByLabel("Your reply")).toHaveCount(0);
  await expect(chat.getByRole("button", { name: "Send a template" })).toBeVisible();

  await list.getByRole("button", { name: "Try a message from a new number" }).click();
  await list.getByTestId("test-new").getByLabel("Message").fill("Hi, 2 BHK near Motera?");
  await list.getByRole("button", { name: "Pretend the buyer wrote this" }).click();
  await expect(list.getByRole("link", { name: /Test buyer \d+/ }).first()).toBeVisible();
  await list
    .getByRole("link", { name: /Test buyer \d+/ })
    .first()
    .click();
  await expect(chat.getByTestId("bubble-in").last()).toContainText("Hi, 2 BHK near Motera?");

  expect(problems).toEqual([]);
});
