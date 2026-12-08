import type {Env} from '../env';
export async function pruneIntegrationState(env:Env):Promise<void>{
  await env.DB.batch([
    env.DB.prepare("DELETE FROM integration_activity WHERE timestamp < strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days')"),
    env.DB.prepare('DELETE FROM integration_rate_limits WHERE minute<?').bind(Math.floor(Date.now()/60000)-60),
  ]);
}
