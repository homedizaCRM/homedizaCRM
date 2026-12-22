"use server";
import { z } from "zod";
import {
  coverListingPhoto,
  createFeed,
  createFeedInput,
  listingPhotoInput,
  listingStatusInput,
  removeListingPhoto,
  revokeFeed,
  saveListing,
  saveListingInput,
  setListingStatus,
  uploadListingPhoto,
} from "@/server/domain/portal-listings";
import { env } from "@/server/env";
import { defineAction } from "@/server/ops/define";

const jpeg = () =>
  new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])], "p.jpg", {
    type: "image/jpeg",
  });

// ---- Listings (M30) --------------------------------------------------------------------------------

export const saveListingAction = defineAction({
  name: "portalListings.save",
  auth: "tenant",
  permission: "owner.manage",
  input: saveListingInput,
  probe: (b) => ({ unitId: b.rentalUnitId, headline: "Probe home" }),
  handler: ({ tx, ctx, input, actor }) => saveListing(tx, ctx, actor, input),
});

export const listingStatusAction = defineAction({
  name: "portalListings.status",
  auth: "tenant",
  permission: "owner.manage",
  input: listingStatusInput,
  probe: (b) => ({ unitId: b.rentalUnitId, status: "paused" }),
  handler: ({ tx, ctx, input, actor }) => setListingStatus(tx, ctx, actor, input),
});

export const uploadListingPhotoAction = defineAction({
  name: "portalListings.photo.upload",
  auth: "tenant",
  permission: "owner.manage",
  input: listingPhotoInput,
  probe: (b) => ({ unitId: b.rentalUnitId, file: jpeg() }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => uploadListingPhoto(tx, ctx, actor, input),
});

export const removeListingPhotoAction = defineAction({
  name: "portalListings.photo.remove",
  auth: "tenant",
  permission: "owner.manage",
  input: z.object({ photoId: z.uuid() }),
  probe: (b) => ({ photoId: b.listingPhotoId }),
  handler: ({ tx, ctx, input, actor }) => removeListingPhoto(tx, ctx, actor, input.photoId),
});

export const coverListingPhotoAction = defineAction({
  name: "portalListings.photo.cover",
  auth: "tenant",
  permission: "owner.manage",
  input: z.object({ photoId: z.uuid() }),
  probe: (b) => ({ photoId: b.listingPhotoId }),
  handler: ({ tx, ctx, input, actor }) => coverListingPhoto(tx, ctx, actor, input.photoId),
});

// ---- Feeds -----------------------------------------------------------------------------------------

export const createFeedAction = defineAction({
  name: "listingFeeds.create",
  auth: "tenant",
  permission: "settings.manage",
  input: createFeedInput,
  rateLimit: { limit: 20, windowSeconds: 600 },
  probe: () => ({
    portal: "other",
    name: "Probe feed",
    kinds: ["resale"],
    contactName: "Probe",
    contactPhone: "9800000001",
  }),
  handler: ({ tx, ctx, input, actor }) => createFeed(tx, ctx, actor, input, env().APP_URL),
});

export const revokeFeedAction = defineAction({
  name: "listingFeeds.revoke",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.listingFeedId }),
  handler: ({ tx, input, actor }) => revokeFeed(tx, actor, input.id),
});
