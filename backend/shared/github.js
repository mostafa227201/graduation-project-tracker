const { log } = require('./logger');

const REPO_PATTERN = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/;

function parseRepoUrl(url) {
  const match = REPO_PATTERN.exec(String(url || '').replace(/\/$/, '').replace(/\.git$/, ''));
  return match ? { owner: match[1], repo: match[2] } : null;
}

async function githubGet(path, token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'graduation-project-tracker',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(5000) });
}

async function fetchRepoActivity(repoUrl, token) {
  const parsed = parseRepoUrl(repoUrl);
  if (!parsed) return { status: 'error', lastCommitAt: null, commitsLast14Days: null };

  const repoPath = `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`;
  try {
    const repoResponse = await githubGet(repoPath, token);
    if (repoResponse.status === 404) {
      return { status: 'private_or_missing', lastCommitAt: null, commitsLast14Days: null };
    }
    if (!repoResponse.ok) {
      log('warn', 'github.repo_failed', { status: repoResponse.status });
      return { status: 'error', lastCommitAt: null, commitsLast14Days: null };
    }

    const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const commitsResponse = await githubGet(`${repoPath}/commits?since=${since}&per_page=100`, token);
    const commits = commitsResponse.ok ? await commitsResponse.json() : [];
    const list = Array.isArray(commits) ? commits : [];

    let lastCommitAt = list[0]?.commit?.committer?.date || null;
    if (!lastCommitAt && commitsResponse.status !== 409) {
      const latest = await githubGet(`${repoPath}/commits?per_page=1`, token);
      const latestList = latest.ok ? await latest.json() : [];
      lastCommitAt = Array.isArray(latestList) ? latestList[0]?.commit?.committer?.date || null : null;
    }
    return { status: 'ok', lastCommitAt, commitsLast14Days: list.length };
  } catch (error) {
    log('warn', 'github.unreachable', { reason: error.name });
    return { status: 'error', lastCommitAt: null, commitsLast14Days: null };
  }
}

module.exports = { parseRepoUrl, fetchRepoActivity };
