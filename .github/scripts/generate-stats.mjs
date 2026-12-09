import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "Akhdanre";
const TOKEN = process.env.GITHUB_TOKEN || "";
const OUT_PATH = resolve(process.cwd(), "assets/stats.svg");

const LANG_COLORS = {
  TypeScript: "#3178C6",
  JavaScript: "#F1E05A",
  Go: "#00ADD8",
  Python: "#3572A5",
  Dart: "#00B4AB",
  PHP: "#4F5D95",
  Java: "#B07219",
  Blade: "#F7523F",
  Svelte: "#FF3E00",
  HTML: "#E34C26",
  CSS: "#563D7C",
  Shell: "#89E051",
  Rust: "#DEA584",
  "C++": "#F34B7D",
  C: "#555555",
};

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatNumber(n) {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

async function fetchGraphQL() {
  const query = `
    query($login: String!) {
      user(login: $login) {
        followers { totalCount }
        contributionsCollection {
          totalCommitContributions
          restrictedContributionsCount
          totalPullRequestContributions
          totalIssueContributions
        }
        repositories(ownerAffiliations: OWNER, isFork: false, first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) {
          totalCount
          nodes {
            stargazerCount
            languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
              edges {
                size
                node { name color }
              }
            }
          }
        }
      }
    }
  `;

  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "Akhdanre-Profile-Stats",
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });

  if (!res.ok) {
    throw new Error(`GraphQL error: ${res.status} ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  const user = json.data.user;
  const contrib = user.contributionsCollection;
  const repos = user.repositories.nodes;

  const totalStars = repos.reduce((sum, r) => sum + r.stargazerCount, 0);
  const totalCommits =
    contrib.totalCommitContributions + contrib.restrictedContributionsCount;

  const langTotals = new Map();
  for (const repo of repos) {
    for (const edge of repo.languages.edges) {
      const name = edge.node.name;
      const prev = langTotals.get(name) || {
        name,
        size: 0,
        color: edge.node.color || LANG_COLORS[name] || "#5EEAD4",
      };
      prev.size += edge.size;
      langTotals.set(name, prev);
    }
  }

  const sortedLangs = [...langTotals.values()]
    .sort((a, b) => b.size - a.size)
    .slice(0, 6);

  const totalLangBytes = sortedLangs.reduce((s, l) => s + l.size, 0) || 1;
  const languages = sortedLangs.map((l) => ({
    name: l.name,
    color: l.color,
    pct: (l.size / totalLangBytes) * 100,
  }));

  return {
    repos: user.repositories.totalCount,
    stars: totalStars,
    commits: totalCommits,
    prs: contrib.totalPullRequestContributions,
    followers: user.followers.totalCount,
    languages,
    mode: "graphql",
  };
}

async function fetchRESTFallback() {
  const headers = { "User-Agent": "Akhdanre-Profile-Stats" };
  const [userRes, reposRes] = await Promise.all([
    fetch(`https://api.github.com/users/${USERNAME}`, { headers }),
    fetch(
      `https://api.github.com/users/${USERNAME}/repos?type=owner&per_page=100`,
      { headers }
    ),
  ]);

  if (!userRes.ok || !reposRes.ok) {
    throw new Error("Failed to fetch public GitHub REST API");
  }

  const user = await userRes.json();
  const repos = (await reposRes.json()).filter((r) => !r.fork);

  const totalStars = repos.reduce((s, r) => s + (r.stargazers_count || 0), 0);
  const langCounts = new Map();

  for (const r of repos) {
    if (!r.language) continue;
    const prev = langCounts.get(r.language) || {
      name: r.language,
      size: 0,
      color: LANG_COLORS[r.language] || "#5EEAD4",
    };
    prev.size += Math.max(r.size || 1, 1);
    langCounts.set(r.language, prev);
  }

  const sortedLangs = [...langCounts.values()]
    .sort((a, b) => b.size - a.size)
    .slice(0, 6);
  const totalBytes = sortedLangs.reduce((s, l) => s + l.size, 0) || 1;

  return {
    repos: user.public_repos ?? repos.length,
    stars: totalStars,
    commits: null,
    prs: null,
    followers: user.followers ?? 0,
    languages: sortedLangs.map((l) => ({
      name: l.name,
      color: l.color,
      pct: (l.size / totalBytes) * 100,
    })),
    mode: "rest",
  };
}

function renderSVG(data) {
  const today = new Date().toISOString().slice(0, 10);

  const barWidth = 1128;
  let barOffset = 0;
  const barSegments = data.languages
    .map((lang) => {
      const w = Math.max((lang.pct / 100) * barWidth, 4);
      const seg = `<rect x="${36 + barOffset}" y="66" width="${w.toFixed(2)}" height="12" fill="${escapeXml(lang.color)}" />`;
      barOffset += w;
      return seg;
    })
    .join("");

  const langLegend = data.languages
    .map((lang, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = 36 + col * 384;
      const y = 108 + row * 28;
      return `
      <circle cx="${x + 5}" cy="${y - 4}" r="4.5" fill="${escapeXml(lang.color)}" />
      <text x="${x + 18}" y="${y}" fill="#C9D1D9" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="13">${escapeXml(lang.name)}</text>
      <text x="${x + 340}" y="${y}" text-anchor="end" fill="#8B949E" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="12">${lang.pct.toFixed(1)}%</text>`;
    })
    .join("");

  return `<svg width="1200" height="160" viewBox="0 0 1200 160" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <clipPath id="bar-clip">
      <rect x="36" y="66" width="${barWidth}" height="12" rx="6" />
    </clipPath>
  </defs>

  <!-- Outer Card -->
  <rect x="1" y="1" width="1198" height="158" rx="14" fill="#0D1117" stroke="#30363D" stroke-width="1.5" />

  <!-- Header -->
  <text x="36" y="42" fill="#F0F6FC" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="16" font-weight="600">
    Language Distribution
  </text>
  <text x="1164" y="42" text-anchor="end" fill="#8B949E" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11">
    @${escapeXml(USERNAME)} · Updated ${today}
  </text>

  <!-- Language Progress Bar -->
  <rect x="36" y="66" width="${barWidth}" height="12" rx="6" fill="#161B22" />
  <g clip-path="url(#bar-clip)">
    ${barSegments}
  </g>

  <!-- Language Legend -->
  ${langLegend}
</svg>
`;
}

async function main() {
  const data = TOKEN ? await fetchGraphQL() : await fetchRESTFallback();
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, renderSVG(data), "utf8");
  console.log(`Generated ${OUT_PATH} via ${data.mode}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
