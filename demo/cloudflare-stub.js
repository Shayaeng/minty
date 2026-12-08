// Browser demo only. The OAuth SDK exports a WorkerEntrypoint, but the demo never
// configures integration origins, Access credentials or OAuth KV and cannot authorize clients.
export class WorkerEntrypoint {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
}
