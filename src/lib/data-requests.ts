/** DPDP data requests (M9): kinds, channels and statuses, shared by the server and the forms. */
export const DATA_REQUEST_KINDS = ["access", "correction", "erasure"] as const;
export type DataRequestKind = (typeof DATA_REQUEST_KINDS)[number];
export const DATA_REQUEST_CHANNELS = ["email", "phone", "in_person", "letter", "other"] as const;
export type DataRequestChannel = (typeof DATA_REQUEST_CHANNELS)[number];
export const DATA_REQUEST_STATUSES = ["open", "done", "rejected"] as const;
export type DataRequestStatus = (typeof DATA_REQUEST_STATUSES)[number];
/** Days the firm gives itself to answer (its own target; shown as the due date). */
export const DATA_REQUEST_DAYS = 30;
/** Closed requests are kept this long as the firm's record, then deleted by retention. */
export const DATA_REQUEST_KEEP_MONTHS = 36;
/** The name an erased contact keeps, so bookings and invoices still read. */
export const ERASED_NAME = "Erased contact";
