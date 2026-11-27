// stageroom-status-trigger: asks GitHub to run the probe workflow (workflow_dispatch). See ../wrangler.jsonc.
// No dependencies, no storage, no public address; the token never appears in a log.

/** The request that starts the workflow, or null when the configuration is incomplete. */
export function dispatchRequest(env) {
  const token = typeof env.GITHUB_TOKEN === 'string' ? env.GITHUB_TOKEN.trim() : '';
  const repo = typeof env.GITHUB_REPO === 'string' ? env.GITHUB_REPO.trim() : '';
  const file = typeof env.WORKFLOW_FILE === 'string' ? env.WORKFLOW_FILE.trim() : '';
  const ref = typeof env.WORKFLOW_REF === 'string' && env.WORKFLOW_REF.trim() ? env.WORKFLOW_REF.trim() : 'main';
  if (!token || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || !/^[A-Za-z0-9_.-]+\.ya?ml$/.test(file)) return null;
  return {
    url: `https://api.github.com/repos/${repo}/actions/workflows/${file}/dispatches`,
    init: {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'stageroom-status-trigger',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref }),
    },
  };
}

/** Starts the workflow once. Returns 'skipped' (no token), 'started' (GitHub answered 204) or 'failed:<status>'. */
export async function trigger(env, fetchImpl = fetch) {
  const req = dispatchRequest(env);
  if (!req) return 'skipped';
  try {
    const res = await fetchImpl(req.url, req.init);
    if (res.status === 204) return 'started';
    // 401/403: the token is wrong or lacks "Actions: read and write"; 404: repository or workflow name; 422: ref.
    console.error(`status trigger: GitHub answered ${res.status}`);
    return `failed:${res.status}`;
  } catch {
    console.error('status trigger: GitHub could not be reached');
    return 'failed:network';
  }
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(trigger(env));
  },
  // No public address is configured (workers_dev is off, no route); should one ever be added, it says nothing.
  async fetch() {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
  },
};
