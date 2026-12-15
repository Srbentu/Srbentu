// Lê os dados públicos do GitHub e salva em profile/data/github.json.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const dir = new URL('./', import.meta.url);
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('No GITHUB_TOKEN: skipping fetch, cards will use sample data.');
  process.exit(0);
}

const { username } = JSON.parse(await readFile(new URL('config.json', dir), 'utf8'));

async function query(text, variables) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: text, variables }),
  });
  const body = await response.json();
  if (!response.ok || body.errors) {
    throw new Error(`GitHub API ${response.status}: ${JSON.stringify(body.errors ?? body)}`);
  }
  if (!body.data.user) throw new Error(`User not found: ${variables.login}`);
  return body.data.user;
}

const base = await query(
  `query ($login: String!) {
    user(login: $login) {
      followers { totalCount }
      pullRequests { totalCount }
      issues { totalCount }
      contributionsCollection {
        contributionYears
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount contributionLevel } }
        }
      }
    }
  }`,
  { login: username },
);

// O GitHub só devolve commits de um ano por vez.
let commits = 0;
for (const year of base.contributionsCollection.contributionYears) {
  const user = await query(
    `query ($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) { totalCommitContributions }
      }
    }`,
    { login: username, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` },
  );
  commits += user.contributionsCollection.totalCommitContributions;
}

// Forks ficam de fora: estrelas e linguagens deles não são suas.
const repos = [];
let cursor = null;
do {
  const { repositories } = await query(
    `query ($login: String!, $cursor: String) {
      user(login: $login) {
        repositories(first: 100, after: $cursor, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
          pageInfo { hasNextPage endCursor }
          nodes {
            stargazerCount
            languages(first: 20, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name } } }
          }
        }
      }
    }`,
    { login: username, cursor },
  );
  repos.push(...repositories.nodes);
  cursor = repositories.pageInfo.hasNextPage ? repositories.pageInfo.endCursor : null;
} while (cursor);

const languages = {};
for (const repo of repos) {
  for (const { size, node } of repo.languages.edges) {
    languages[node.name] = (languages[node.name] ?? 0) + size;
  }
}

const levels = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];
const calendar = base.contributionsCollection.contributionCalendar;

const data = {
  stats: {
    commits,
    prs: base.pullRequests.totalCount,
    issues: base.issues.totalCount,
    stars: repos.reduce((sum, repo) => sum + repo.stargazerCount, 0),
    repos: repos.length,
  },
  followers: base.followers.totalCount,
  languages,
  total: calendar.totalContributions,
  days: calendar.weeks.flatMap((week) =>
    week.contributionDays.map((day) => ({
      date: day.date,
      count: day.contributionCount,
      level: levels.indexOf(day.contributionLevel),
    })),
  ),
};

await mkdir(new URL('data/', dir), { recursive: true });
await writeFile(new URL('data/github.json', dir), JSON.stringify(data, null, 2));
console.log(`Saved data for ${username}: ${commits} commits, ${repos.length} repos.`);
