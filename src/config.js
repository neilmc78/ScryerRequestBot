import { readSettings } from './settings.js';

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
  return value;
}

function list(name) {
  return (process.env[name] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

function graphqlEndpoint(baseUrl) {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return trimmed.endsWith('/graphql') ? trimmed : `${trimmed}/graphql`;
}

export const config = {
  discordToken: required('DISCORD_TOKEN'),
  discordClientId: required('DISCORD_CLIENT_ID'),
  // When set, commands register to this guild instantly; otherwise globally.
  discordGuildId: process.env.DISCORD_GUILD_ID?.trim() || null,

  scryerUrl: required('SCRYER_URL').replace(/\/+$/, ''),
  scryerGraphqlUrl: graphqlEndpoint(required('SCRYER_URL')),
  scryerApiToken: required('SCRYER_API_TOKEN'),
  scryerLanguage: process.env.SCRYER_LANGUAGE?.trim() || 'eng',

  // Channels where /request may be used. Empty = any channel.
  requestChannelIds: list('REQUEST_CHANNEL_IDS'),

  sessionTtlMs: Number(process.env.SESSION_TTL_MINUTES || 15) * 60_000,

  // Where the /discovery channel setup is saved.
  dataDir: process.env.DATA_DIR?.trim() || './data',
  discoveryRefreshMs: Number(process.env.DISCOVERY_REFRESH_HOURS || 24) * 3_600_000,
  // Scryer builds personalized discovery slowly the first time (over a minute for
  // movies on a cold cache), so discovery gets a much longer limit than other calls.
  discoveryTimeoutMs: Math.min(Math.max(Number(process.env.DISCOVERY_TIMEOUT_SECONDS || 180), 20), 600) * 1000,
  discoveryRetryMs: Math.max(Number(process.env.DISCOVERY_RETRY_MINUTES || 15), 1) * 60_000,
  discoveryMaxItems: Math.min(Math.max(Number(process.env.DISCOVERY_MAX_ITEMS || 50), 5), 125),

  // --- fork additions ---

  // Access role names (also used by roles.js).
  requestRoleName: process.env.REQUEST_ROLE_NAME?.trim() || 'Scryer Request',
  managerRoleName: process.env.MANAGER_ROLE_NAME?.trim() || 'Scryer Manager',
  // #server-status (set by /setup; informational).
  statusChannelId: process.env.STATUS_CHANNEL_ID?.trim() || null,

  // Name users see instead of "Scryer" (the backend they never see).
  brandName: process.env.BRAND_NAME?.trim() || 'Media',

  // Approval queue: when set, requests from non-managers are held here for a
  // manager to Approve/Dismiss instead of being added to Scryer straight away.
  requestQueueChannelId: process.env.REQUEST_QUEUE_CHANNEL_ID?.trim() || null,
  // Request forum: the bot creates one post per requested title here, tagged
  // Pending / Approved / Available / Dismissed. Members comment; only the bot posts.
  requestForumChannelId: process.env.REQUEST_FORUM_CHANNEL_ID?.trim() || null,
  // Managers' own requests skip the queue (default true).
  managersSkipQueue: (process.env.MANAGERS_SKIP_QUEUE ?? 'true').trim().toLowerCase() !== 'false',
  // Show the quality / folder / monitoring form on Request. Off (default): every
  // request uses Scryer's defaults (default library + root, library's profile, monitored).
  requestShowOptions: (process.env.REQUEST_SHOW_OPTIONS ?? 'false').trim().toLowerCase() === 'true',
  // With the form on: quality profiles (names or IDs) non-managers may pick. Empty = all.
  allowedQualityProfiles: list('REQUEST_QUALITY_PROFILES').map((value) => value.toLowerCase()),
  // Tags added to every title requested from Discord, plus `discord-<username>`.
  requestTags: list('REQUEST_TAGS').length ? list('REQUEST_TAGS') : ['discord-request'],
  requestUserTagPrefix: process.env.REQUEST_USER_TAG_PREFIX?.trim() || 'discord-',

  // New releases: titles imported by Scryer are posted here. Episodes of one show are
  // gathered until no more arrive for NEW_RELEASES_SETTLE_MINUTES, then posted together.
  newReleasesChannelId: process.env.NEW_RELEASES_CHANNEL_ID?.trim() || null,
  newReleasesPollMs: Math.max(Number(process.env.NEW_RELEASES_POLL_MINUTES || 5), 1) * 60_000,
  newReleasesSettleMs: Math.max(Number(process.env.NEW_RELEASES_SETTLE_MINUTES || 20), 0) * 60_000,
  // DM the person who requested a title when it first lands.
  notifyRequesterOnImport: (process.env.NOTIFY_REQUESTER_ON_IMPORT ?? 'true').trim().toLowerCase() !== 'false',

  // Silo relay: Silo posts its server-channel events (custom webhook) to
  // http://<bot>:SILO_WEBHOOK_PORT/silo/SILO_WEBHOOK_TOKEN and the bot reposts them
  // as itself. Leave the token empty to disable.
  siloWebhookToken: process.env.SILO_WEBHOOK_TOKEN?.trim() || null,
  siloWebhookPort: Number(process.env.SILO_WEBHOOK_PORT || 8787),
  siloReleasesChannelId: process.env.SILO_RELEASES_CHANNEL_ID?.trim() || null,
  // Silo requests still waiting for approval after this long also get a card in
  // REQUEST_QUEUE_CHANNEL_ID (the delay keeps auto-approved ones out of it).
  siloQueueDelayMs: Math.max(Number(process.env.SILO_QUEUE_DELAY_SECONDS ?? 15), 0) * 1000,
  // Link on those cards to where you approve requests in Silo.
  siloRequestsUrl: process.env.SILO_REQUESTS_URL?.trim() || null,

  // Upcoming: a weekly "coming this week" post from Scryer's calendar. Uses the
  // container's time zone (set TZ, e.g. Europe/London). Day: 0 = Sunday … 6 = Saturday.
  upcomingChannelId: process.env.UPCOMING_CHANNEL_ID?.trim() || null,
  upcomingDay: Math.min(Math.max(Number(process.env.UPCOMING_DAY ?? 1), 0), 6),
  upcomingHour: Math.min(Math.max(Number(process.env.UPCOMING_HOUR ?? 9), 0), 23),
  upcomingDays: Math.min(Math.max(Number(process.env.UPCOMING_DAYS || 7), 1), 31),
  // Only list monitored episodes/movies (the ones Scryer will actually fetch).
  upcomingMonitoredOnly: (process.env.UPCOMING_MONITORED_ONLY ?? 'true').trim().toLowerCase() !== 'false',

  // Rules gate: posts an "Accept rules" button in this channel that gives the member role.
  rulesChannelId: process.env.RULES_CHANNEL_ID?.trim() || null,
  memberRoleId: process.env.MEMBER_ROLE_ID?.trim() || null,
  rulesButtonText:
    process.env.RULES_BUTTON_TEXT?.trim() || '**Read the rules above, then hit Accept to unlock the server.**',
};

// data/settings.json (written by /setup) overrides .env for server-specific settings.
const fromFile = readSettings();
Object.assign(config, fromFile);
export const settingsInUse = Object.keys(fromFile);
