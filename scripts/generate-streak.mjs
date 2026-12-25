import { writeFile } from 'node:fs/promises';

const token = process.env.STREAK_TOKEN?.trim() || process.env.GITHUB_TOKEN;
const login = process.env.GITHUB_USERNAME;
if (!token || !login) {
  throw new Error('Set GITHUB_USERNAME and a GitHub API token.');
}

async function query(document, variables) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query: document, variables }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`GitHub GraphQL returned HTTP ${response.status}.`);
  }
  const result = await response.json();
  if (result.errors?.length || !result.data?.user) {
    const codes = result.errors?.map(({ type }) => type || 'UNKNOWN').join(', ');
    throw new Error(`GitHub GraphQL could not read contributions (${codes || 'missing user'}).`);
  }
  return result.data.user;
}

const now = new Date();
const today = now.toISOString().slice(0, 10);
const { createdAt, contributionsCollection } = await query(
  `query ($login: String!) {
    user(login: $login) {
      createdAt
      contributionsCollection { contributionYears }
    }
  }`,
  { login },
);
const accountYear = new Date(createdAt).getUTCFullYear();
const firstYear = Math.min(accountYear, ...contributionsCollection.contributionYears);
const currentYear = now.getUTCFullYear();
if (!Number.isInteger(firstYear) || firstYear < 1970 || firstYear > currentYear) {
  throw new Error('GitHub returned an invalid contribution year.');
}

const dayInMilliseconds = 86_400_000;
const days = new Map();
for (let year = firstYear; year <= currentYear; year++) {
  const from = `${year}-01-01T00:00:00Z`;
  const to = year === currentYear ? now.toISOString() : `${year}-12-31T23:59:59Z`;
  const { contributionsCollection: { contributionCalendar: calendar } } = await query(
    `query ($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          contributionCalendar {
            weeks { contributionDays { date contributionCount } }
          }
        }
      }
    }`,
    { login, from, to },
  );
  for (const { contributionDays } of calendar.weeks) {
    for (const { date, contributionCount } of contributionDays) {
      if (date < from.slice(0, 10) || date > to.slice(0, 10)) continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isSafeInteger(contributionCount) || contributionCount < 0) {
        throw new Error(`GitHub returned an invalid contribution day for ${year}.`);
      }
      days.set(date, contributionCount);
    }
  }
  for (let day = Date.parse(from); day <= Date.parse(to); day += dayInMilliseconds) {
    const date = new Date(day).toISOString().slice(0, 10);
    if (!days.has(date)) {
      throw new Error(`GitHub did not return a contribution count for ${date}.`);
    }
  }
}

let total = 0;
let firstContribution;
let current = { length: 0 };
let longest = { length: 0 };

for (const [date, count] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
  total += count;
  if (count > 0) {
    firstContribution ??= date;
    current = { start: current.start ?? date, end: date, length: current.length + 1 };
    if (current.length > longest.length) longest = current;
  } else if (date !== today) {
    current = { length: 0 };
  }
}

const number = new Intl.NumberFormat('en-US');
const formatDays = (length) => `${number.format(length)} ${length === 1 ? 'day' : 'days'}`;
const date = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
const formatDate = (value) => date.format(new Date(value));
const formatRange = (start, end) => start === end
  ? formatDate(start)
  : `${formatDate(start)} – ${formatDate(end)}`;
const metrics = [
  { label: 'Total Contributions', value: total, detail: firstContribution ? `Since ${formatDate(firstContribution)}` : 'No contributions yet' },
  { label: 'Current Streak', value: current.length, detail: current.length ? formatRange(current.start, current.end) : 'No active streak' },
  { label: 'Longest Streak', value: longest.length, detail: longest.length ? formatRange(longest.start, longest.end) : 'No streak yet' },
];
const columns = metrics.map(({ label, value, detail }, index) => `
  <g transform="translate(${108 + index * 216},0)">
    <text y="59" class="value">${number.format(value)}</text>
    <text y="88" class="label">${label}</text>
    <text y="112" class="date">${detail}</text>
  </g>`).join('');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="648" height="140" viewBox="0 0 648 140" role="img" aria-labelledby="title description">
  <title id="title">GitHub contribution streak</title>
  <desc id="description">${number.format(total)} contributions. Current streak ${formatDays(current.length)}. Longest streak ${formatDays(longest.length)}.</desc>
  <style>
    text { font-family: system-ui, sans-serif; text-anchor: middle; }
    .value { fill: #70a5fd; font-size: 30px; font-weight: 700; }
    .label { fill: #38bdae; font-size: 16px; font-weight: 600; }
    .date { fill: #a9b1d6; font-size: 12px; }
  </style>
  <rect width="648" height="140" rx="6" fill="#1a1b27"/>
  <path d="M216 23v94m216-94v94" stroke="#353b56"/>
${columns}
</svg>
`;

await writeFile(new URL('../profile/streak.svg', import.meta.url), svg);
