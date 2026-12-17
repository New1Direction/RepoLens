import { describe, it, expect } from 'vitest';
import {
  repoFromGitHubPath,
  isRepoName,
  parseWaitingPage,
  feesFor,
  isFresh,
  formatUsd,
  formatSol,
  WAITING_TTL_MS,
} from '../src/repoing.js';

// Shaped like a row on https://repo.ing/waiting: rank, market link, symbol, GitHub
// link, "$X waiting", "≈ N SOL", claim link. Amounts here are made up for the test.
const MINT_A = 'HbtGZge2NcfrrmBGx2Pqf9qgrNvMa63hQHVqcWSPuNub';
const MINT_B = 'C1HJq5FFY9o63Evhz6V5nPkBQwFpaDvyykBFS32Lkt8C';
const row = (rank, mint, repo, usd, sol, claimId, { abs = false } = {}) => `
  <li class="row">
    <span class="rank">${rank}</span>
    <a href="${abs ? 'https://repo.ing' : ''}/token/${mint}"><strong>${repo}</strong></a>
    <a href="/token/${mint}" class="sym">$SYM<span>1,234</span></a>
    <a href="https://github.com/${repo}" rel="noopener">GitHub</a>
    <span class="amt">$${usd} waiting</span><small>&#8776; ${sol} SOL</small>
    <a href="/claim/${claimId}">I&rsquo;m the maintainer of ${repo} &rarr; Claim</a>
  </li>`;

const PAGE = `<!doctype html><html><head><title>Waiting</title>
  <script>window.__x = '<a href="https://github.com/evil/inject">$9 waiting</a>'</script></head>
  <body><nav><a href="https://github.com/New1Direction/repo.ing">GitHub</a></nav>
  <ol>
    ${row(1, MINT_A, 'KingKongRobotics/jumper', '1,985.01', '18.07', '1391948723', { abs: true })}
    ${row(2, MINT_B, 'dhh/omarchy-giants-theme', '298.50', '2.72', '1332056763')}
  </ol>
  <section><h2>Recently claimed</h2><a href="https://github.com/someone/claimed">someone/claimed</a> claimed 1.2 SOL · Oct 10</section>
  <footer><a href="https://github.com/repo-ing">repo.ing on GitHub</a></footer>
  </body></html>`;

describe('repoFromGitHubPath', () => {
  it('reads owner/repo from repo pages and sub-pages', () => {
    expect(repoFromGitHubPath('/honojs/hono')).toBe('honojs/hono');
    expect(repoFromGitHubPath('/honojs/hono/tree/main/src')).toBe('honojs/hono');
    expect(repoFromGitHubPath('/New1Direction/repo.ing.git')).toBe('New1Direction/repo.ing');
  });

  it('rejects GitHub app pages and malformed paths', () => {
    for (const p of [
      '/',
      '/honojs',
      '/settings/profile',
      '/orgs/x/people',
      '/marketplace/actions',
      '/a/..',
      '',
    ])
      expect(repoFromGitHubPath(p)).toBeNull();
  });
});

describe('isRepoName', () => {
  it('accepts owner/repo only', () => {
    expect(isRepoName('dhh/omarchy-giants-theme')).toBe(true);
    for (const v of ['dhh', 'a/b/c', '../x', 'a/..', 'a b/c', null, 42]) expect(isRepoName(v)).toBe(false);
  });
});

describe('parseWaitingPage', () => {
  const table = parseWaitingPage(PAGE);

  it('reads each row: amount, SOL, market and claim links', () => {
    expect(feesFor(table, 'KingKongRobotics/jumper')).toEqual({
      repo: 'KingKongRobotics/jumper',
      usd: 1985.01,
      sol: 18.07,
      tokenUrl: `https://repo.ing/token/${MINT_A}`,
      claimUrl: 'https://repo.ing/claim/1391948723',
    });
    expect(feesFor(table, 'dhh/omarchy-giants-theme')).toMatchObject({
      usd: 298.5,
      sol: 2.72,
      tokenUrl: `https://repo.ing/token/${MINT_B}`,
      claimUrl: 'https://repo.ing/claim/1332056763',
    });
  });

  it('matches case-insensitively', () => {
    expect(feesFor(table, 'kingkongrobotics/JUMPER')?.usd).toBe(1985.01);
  });

  it('ignores nav, footer, recently-claimed and script content', () => {
    expect(Object.keys(table).sort()).toEqual(['dhh/omarchy-giants-theme', 'kingkongrobotics/jumper']);
    expect(feesFor(table, 'evil/inject')).toBeNull();
    expect(feesFor(table, 'someone/claimed')).toBeNull();
  });

  it('returns nothing for empty or non-string input', () => {
    expect(parseWaitingPage('')).toEqual({});
    expect(parseWaitingPage(undefined)).toEqual({});
    expect(parseWaitingPage('<html>no rows</html>')).toEqual({});
  });

  it('never emits a link off repo.ing', () => {
    const tricky = row(1, MINT_A, 'a/b', '1.00', '0.01', '7').replace(
      `href="https://repo.ing/token`,
      'href="https://evil.example/token'
    );
    const entry = feesFor(parseWaitingPage(tricky), 'a/b');
    expect(entry.usd).toBe(1);
    for (const url of [entry.tokenUrl, entry.claimUrl].filter(Boolean))
      expect(url.startsWith('https://repo.ing/')).toBe(true);
  });
});

describe('isFresh', () => {
  it('honours the TTL', () => {
    const now = 1_000_000;
    expect(isFresh({ fetchedAt: now - 1000 }, now)).toBe(true);
    expect(isFresh({ fetchedAt: now - WAITING_TTL_MS }, now)).toBe(false);
    expect(isFresh({ fetchedAt: now + 5000 }, now)).toBe(false);
    expect(isFresh(null, now)).toBe(false);
  });
});

describe('formatting', () => {
  it('formats USD and SOL', () => {
    expect(formatUsd(1985.01)).toBe('$1,985.01');
    expect(formatUsd(0.5)).toBe('$0.50');
    expect(formatSol(18.07)).toBe('≈ 18.07 SOL');
    expect(formatSol(0.6986)).toBe('≈ 0.6986 SOL');
    expect(formatSol(null)).toBe('');
    expect(formatUsd(undefined)).toBe('');
  });
});
