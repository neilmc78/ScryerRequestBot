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
  discoveryMaxItems: Math.min(Math.max(Number(process.env.DISCOVERY_MAX_ITEMS || 50), 5), 125),

  // Approval queue: when set, requests from non-managers are held here for a
  // manager to Approve/Dismiss instead of being added to Scryer straight away.
  requestQueueChannelId: process.env.REQUEST_QUEUE_CHANNEL_ID?.trim() || null,
  // Request forum: the bot creates one post per requested title here, tagged
  // Pending / Approved / Available / Dismissed. Members comment; only the bot posts.
  requestForumChannelId: process.env.REQUEST_FORUM_CHANNEL_ID?.trim() || null,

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
  // Managers' own requests skip the queue (default true).
  managersSkipQueue: (process.env.MANAGERS_SKIP_QUEUE ?? 'true').trim().toLowerCase() !== 'false',
  // Quality profiles (names or IDs) non-managers may pick. Empty = all.
  allowedQualityProfiles: list('REQUEST_QUALITY_PROFILES').map((value) => value.toLowerCase()),
};
