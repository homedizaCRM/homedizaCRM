/** Every pg-boss queue. Queues are created by `pnpm db:migrate` (DDL runs as the owner, never the app). */
export const QUEUES = {
  retentionSweep: "retention.sweep",
  auditChainVerify: "audit.chain-verify",
  leadImport: "lead.import",
  inboundProcess: "inbound.process",
  slaSweep: "sla.sweep",
  messageSend: "message.send",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];
export const ALL_QUEUES: QueueName[] = Object.values(QUEUES);
export const JOB_SCHEMA = "pgboss";
