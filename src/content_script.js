// Runs on supported pages. Tells background this tab is a repo page, and on GitHub
// repo pages shows a strip when the repo has repo.ing builder fees waiting.
chrome.runtime.sendMessage({ type: 'REPO_PAGE' }).catch(() => {});

(() => {
  if (location.origin !== 'https://github.com') return;

  const HOST_ID = 'repolens-repoing-strip';
  const DISMISS_KEY = 'repoingDismissed';
  const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
  let shownFor = null;

  // The page names its repo in a meta tag; only real repo pages have it.
  function currentRepo() {
    const nwo = document.querySelector('meta[name="octolytics-dimension-repository_nwo"]')?.content || '';
    const [owner, repo, extra] = nwo.split('/');
    if (extra !== undefined || !NAME.test(owner || '') || !NAME.test(repo || '')) return null;
    return `${owner}/${repo}`;
  }

  const safeUrl = (u) => (typeof u === 'string' && u.startsWith('https://repo.ing/') ? u : null);
  const usd = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sol = (n) =>
    typeof n === 'number' && Number.isFinite(n)
      ? `≈ ${n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 4 : 2 })} SOL`
      : '';

  const CSS = `
    :host { all: initial; display: block; margin: 0 0 16px; }
    .band { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 18px; padding: 9px 14px 9px 0;
      background: #0b0b0c; color: #d8d4cc; border-left: 3px solid #f2a93b;
      font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
    .mark { font: 600 11px/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .14em;
      text-transform: uppercase; color: #0b0b0c; background: #f2a93b; padding: 4px 7px; align-self: center; }
    .what { color: #a39e94; }
    .fig { font: 600 16px/1 ui-monospace, SFMono-Regular, Menlo, monospace; color: #f7f3ea; }
    .sol { font: 12px/1 ui-monospace, SFMono-Regular, Menlo, monospace; color: #a39e94; }
    .links { margin-left: auto; display: flex; gap: 14px; align-items: baseline; }
    a { color: #f2a93b; text-decoration: none; border-bottom: 1px solid transparent; }
    a:hover, a:focus-visible { border-bottom-color: currentColor; outline: none; }
    button { all: unset; cursor: pointer; color: #6f6a62; padding: 0 2px; font: 15px/1 ui-monospace, monospace; }
    button:hover, button:focus-visible { color: #f7f3ea; }
  `;

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function link(text, href, label) {
    const a = el('a', '', text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.setAttribute('aria-label', label);
    return a;
  }

  function remove() {
    document.getElementById(HOST_ID)?.remove();
  }

  function render(repo, fees) {
    remove();
    const anchor = document.getElementById('repository-container-header');
    const parent = anchor?.parentElement || document.querySelector('main');
    if (!parent) return;

    const host = el('div');
    host.id = HOST_ID;
    const root = host.attachShadow({ mode: 'closed' });
    const style = el('style');
    style.textContent = CSS;
    const band = el('div', 'band');
    band.setAttribute('role', 'note');
    band.append(el('span', 'mark', 'repo.ing'));

    const links = el('span', 'links');
    if (fees) {
      band.append(el('span', 'what', 'Builder fees waiting for this repo'), el('span', 'fig', usd(fees.usd)));
      if (sol(fees.sol)) band.append(el('span', 'sol', sol(fees.sol)));
      const market = safeUrl(fees.tokenUrl);
      const claim = safeUrl(fees.claimUrl);
      if (market) links.append(link('Market ↗', market, `${repo} market on repo.ing`));
      if (claim) links.append(link('Maintainer? Claim ↗', claim, `Claim ${repo} builder fees on repo.ing`));
    } else {
      band.append(el('span', 'what', 'No repo.ing market fees for this repo yet.'));
      links.append(link('Launch a market ↗', 'https://repo.ing/launch', 'Launch a market on repo.ing'));
    }
    const close = el('button', '', '×');
    close.title = 'Hide for this repo';
    close.setAttribute('aria-label', 'Hide the repo.ing strip for this repo');
    close.addEventListener('click', async () => {
      remove();
      const key = repo.toLowerCase();
      const { [DISMISS_KEY]: list = [] } = await chrome.storage.local.get(DISMISS_KEY);
      await chrome.storage.local.set({
        [DISMISS_KEY]: [key, ...list.filter((r) => r !== key)].slice(0, 500),
      });
    });
    links.append(close);
    band.append(links);
    root.append(style, band);

    if (anchor) anchor.after(host);
    else parent.prepend(host);
  }

  async function run() {
    const repo = currentRepo();
    if (!repo) {
      shownFor = null;
      return remove();
    }
    if (repo === shownFor && document.getElementById(HOST_ID)) return;
    shownFor = repo;
    try {
      const { [DISMISS_KEY]: list = [] } = await chrome.storage.local.get(DISMISS_KEY);
      if (list.includes(repo.toLowerCase())) return remove();
      const res = await chrome.runtime.sendMessage({ type: 'REPOING_FEES', repo });
      if (currentRepo() !== repo) return; // navigated away meanwhile
      if (!res?.ok || res.off || (!res.fees && !res.launchLink)) return remove();
      render(repo, res.fees);
    } catch {
      remove(); // extension reloaded or repo.ing unreachable: show nothing
    }
  }

  run();
  // GitHub navigates between pages without full loads.
  document.addEventListener('turbo:load', run);
  window.addEventListener('popstate', () => setTimeout(run, 300));
})();
