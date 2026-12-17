// repo.ing builder fees for the repo you're looking at.
//
// repo.ing pays a share of every trade on a repo's market to that repo's builders,
// and holds it until a GitHub admin claims it. https://repo.ing/waiting is the public,
// server-rendered list of every repo with fees waiting. RepoLens fetches that one page
// (no repo name, cookies, or user data are sent), matches the current repo locally,
// and the content script draws a strip on the GitHub page.
//
// Pure helpers only: no chrome.* or fetch here, so the parser is unit-testable.

export const REPOING_ORIGIN = 'https://repo.ing';
export const WAITING_URL = `${REPOING_ORIGIN}/waiting`;
export const LAUNCH_URL = `${REPOING_ORIGIN}/launch`;
export const WAITING_TTL_MS = 10 * 60 * 1000;
const MAX_HTML = 2_000_000;

// GitHub first path segments that are never "owner" in /owner/repo.
const GITHUB_RESERVED = new Set(
  (
    'about account apps codespaces collections contact customer-stories dashboard enterprise ' +
    'events explore features github-copilot issues login logout marketplace new notifications ' +
    'orgs organizations pricing pulls readme search security settings signup site sponsors ' +
    'stars team topics trending users'
  ).split(' ')
);

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** `owner/repo` from a github.com pathname, or null for non-repo pages. */
export function repoFromGitHubPath(pathname) {
  const [owner, repo] = String(pathname || '')
    .split('/')
    .filter(Boolean);
  if (!owner || !repo) return null;
  if (GITHUB_RESERVED.has(owner.toLowerCase())) return null;
  const name = repo.replace(/\.git$/i, '');
  if (!NAME.test(owner) || !NAME.test(name) || name === '.' || name === '..') return null;
  return `${owner}/${name}`;
}

/** Validates an `owner/repo` string passed in a message. */
export function isRepoName(value) {
  if (typeof value !== 'string') return false;
  const parts = value.split('/');
  return parts.length === 2 && parts.every((p) => NAME.test(p) && p !== '.' && p !== '..');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const NON_CONTENT = /<script\b[\s\S]*?<\/script\s*>|<style\b[\s\S]*?<\/style\s*>|<!--[\s\S]*?-->/gi;

function textOf(html) {
  return decodeEntities(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

const num = (s) => {
  const n = Number(String(s).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

const GITHUB_HREF = /href\s*=\s*["']https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/?["']/gi;
const TOKEN_HREF = /href\s*=\s*["'](?:https:\/\/repo\.ing)?\/token\/([1-9A-HJ-NP-Za-km-z]{32,44})["']/gi;
const CLAIM_HREF = /href\s*=\s*["'](?:https:\/\/repo\.ing)?\/claim\/(\d{1,20})\/?["']/i;

/**
 * Parse https://repo.ing/waiting into a map keyed by lowercase `owner/repo`.
 * Each row on that page links the market (/token/<mint>), the GitHub repo, shows
 * "$X waiting" and "≈ N SOL", and links the claim page (/claim/<GitHub repo id>).
 * Links are rebuilt from the extracted ids, never copied, so only repo.ing URLs come out.
 * @returns {Record<string, {repo:string, usd:number, sol:number|null, tokenUrl:string|null, claimUrl:string|null}>}
 */
export function parseWaitingPage(html) {
  const out = {};
  if (typeof html !== 'string' || !html) return out;
  // Drop scripts, styles and comments first so links inside them can't pose as rows.
  const src = (html.length > MAX_HTML ? html.slice(0, MAX_HTML) : html).replace(NON_CONTENT, ' ');

  const links = [...src.matchAll(GITHUB_HREF)].map((m) => ({
    owner: m[1],
    repo: m[2].replace(/\.git$/i, ''),
    start: m.index,
    end: m.index + m[0].length,
  }));
  const tokens = [...src.matchAll(TOKEN_HREF)].map((m) => ({ mint: m[1], at: m.index }));

  links.forEach((link, i) => {
    if (!NAME.test(link.owner) || !NAME.test(link.repo)) return;
    const after = src.slice(link.end, i + 1 < links.length ? links[i + 1].start : undefined);
    const text = textOf(after);
    const usd = /\$\s*([\d,]+(?:\.\d+)?)\s*waiting/i.exec(text);
    if (!usd) return; // not a row (nav/footer link, or a "recently claimed" entry)
    const sol = /≈\s*([\d,]+(?:\.\d+)?)\s*SOL/i.exec(text);
    const claim = CLAIM_HREF.exec(after);
    const prevEnd = i > 0 ? links[i - 1].end : 0;
    const token = tokens.filter((t) => t.at >= prevEnd && t.at < link.start).at(-1);
    const repo = `${link.owner}/${link.repo}`;
    const key = repo.toLowerCase();
    if (out[key]) return; // first (highest-ranked) row wins
    out[key] = {
      repo,
      usd: num(usd[1]),
      sol: sol ? num(sol[1]) : null,
      tokenUrl: token && MINT.test(token.mint) ? `${REPOING_ORIGIN}/token/${token.mint}` : null,
      claimUrl: claim ? `${REPOING_ORIGIN}/claim/${claim[1]}` : null,
    };
  });
  return out;
}

/** The entry for `owner/repo`, case-insensitive, or null. */
export function feesFor(table, repo) {
  if (!table || !isRepoName(repo)) return null;
  return table[repo.toLowerCase()] ?? null;
}

/** True when a cached `{ fetchedAt }` reading is still fresh. */
export function isFresh(cached, now = Date.now(), ttl = WAITING_TTL_MS) {
  return Boolean(
    cached &&
    typeof cached.fetchedAt === 'number' &&
    now - cached.fetchedAt >= 0 &&
    now - cached.fetchedAt < ttl
  );
}

/** "$1,985.01" */
export function formatUsd(usd) {
  if (typeof usd !== 'number' || !Number.isFinite(usd)) return '';
  return '$' + usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** "≈ 18.07 SOL", or '' when unknown. */
export function formatSol(sol) {
  if (typeof sol !== 'number' || !Number.isFinite(sol)) return '';
  return `≈ ${sol.toLocaleString('en-US', { maximumFractionDigits: sol < 1 ? 4 : 2 })} SOL`;
}
