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
const totalRange = firstContribution ? `${formatDate(firstContribution)} – Present` : 'No contributions yet';
const currentRange = current.length ? formatRange(current.start, current.end) : 'No active streak';
const longestRange = longest.length ? formatRange(longest.start, longest.end) : 'No streak yet';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="495" height="195" viewBox="0 0 495 195" role="img" aria-labelledby="title description">
  <title id="title">GitHub contribution streak</title>
  <desc id="description">${number.format(total)} contributions. Current streak ${formatDays(current.length)}. Longest streak ${formatDays(longest.length)}.</desc>
  <style>
    text { font-family: "Segoe UI", Ubuntu, sans-serif; text-anchor: middle; }
    .value { fill: #70a5fd; font-size: 28px; font-weight: 700; }
    .label { fill: #70a5fd; font-size: 14px; }
    .date { fill: #38bdae; font-size: 12px; }
    .current .value, .current .label { fill: #bf91f3; font-weight: 700; }
  </style>
  <rect width="495" height="195" rx="4.5" fill="#1a1b27"/>
  <path d="M165 28v142m165-142v142" stroke="#e4e2e2"/>
  <g transform="translate(82.5)">
    <text y="80" class="value">${number.format(total)}</text>
    <text y="116" class="label">Total Contributions</text>
    <text y="146" class="date">${totalRange}</text>
  </g>
  <g class="current" transform="translate(247.5)">
    <circle cy="71" r="40" fill="none" stroke="#70a5fd" stroke-width="5"
      stroke-dasharray="226 26" transform="rotate(-72 0 71)"/>
    <path fill="#70a5fd" fill-rule="evenodd"
      d="M1 20c7 6 8 10 8 14a9 9 0 0 1-18 0c0-4 2-7 4-9-.5 4 1 5 3 4 3-1 4-4 3-9Zm2 13c-1 2-5 2-5 5a3.5 3.5 0 0 0 7 0c0-2-1-4-2-5Z"/>
    <text y="80" class="value">${number.format(current.length)}</text>
    <text y="140" class="label">Current Streak</text>
    <text y="166" class="date">${currentRange}</text>
  </g>
  <g transform="translate(412.5)">
    <text y="80" class="value">${number.format(longest.length)}</text>
    <text y="116" class="label">Longest Streak</text>
    <text y="146" class="date">${longestRange}</text>
  </g>
</svg>
`;

await writeFile(new URL('../profile/streak.svg', import.meta.url), svg);
