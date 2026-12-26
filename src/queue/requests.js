import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from 'discord.js';
import { config } from '../config.js';
import { Access, hasAccess } from '../roles.js';
import { addTitle, searchMetadata } from '../scryer.js';
import { loadPosters, withPosters } from '../images.js';
import { createRequestPost, forumEnabled, updateRequestPost } from './forum.js';

/**
 * Approval queue for Discord requests.
 *
 * A non-manager's request is saved here (data/requests.json) and posted to
 * REQUEST_QUEUE_CHANNEL_ID with Approve / Dismiss buttons. Approving calls
 * Scryer's addTitle with the request tags (`discord-request`, `discord-<username>`),
 * so nothing reaches Scryer until a manager says so. Button custom IDs carry the
 * request ID, so the buttons keep working across bot restarts.
 */

const PREFIX = 'rq';
const STATUS = { PENDING: 'pending', APPROVED: 'approved', DISMISSED: 'dismissed', FAILED: 'failed' };
const COLORS = { pending: 0xf59e0b, approved: 0x22c55e, dismissed: 0x6b7280, failed: 0xef4444 };
const FACET_LABELS = { MOVIE: 'Movie', SERIES: 'Series', ANIME: 'Anime' };

// ---------- persistence ----------

const file = path.resolve(config.dataDir, 'requests.json');
let requests = {};
try {
  requests = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') console.error(`Could not read ${file}, starting empty:`, error.message);
}

// Clean up duplicates left by an earlier race (the same Silo request recorded
// twice): keep the oldest record, drop the rest. Delete their extra forum posts by hand.
{
  let removed = 0;
  const seenSilo = new Map();
  const sorted = Object.values(requests).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const request of sorted) {
    for (const siloId of request.siloRequestIds ?? []) {
      if (!seenSilo.has(siloId)) {
        seenSilo.set(siloId, request);
        continue;
      }
      if (request.source === 'silo') {
        console.warn(
          `Removed duplicate record for Silo request ${siloId} ("${request.result?.name}")` +
            (request.threadId ? `; delete its extra forum post <#${request.threadId}>` : ''),
        );
        delete requests[request.id];
        removed++;
      }
      break;
    }
  }
  if (removed) save();
}

function save() {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(requests, null, 2));
  fs.renameSync(tmp, file);
}

// ---------- helpers ----------

export function queueEnabled() {
  return Boolean(config.requestQueueChannelId);
}

/** Tags for a title requested by `user`: the configured tags plus `discord-<username>`. */
export function requestTagsFor(user) {
  const name = (user.username || user.id).toLowerCase().replace(/\s+/g, '-');
  return [...new Set([...config.requestTags, `${config.requestUserTagPrefix}${name}`])];
}

function subjectKey(facet, result) {
  const id = result.tmdbId ?? result.tvdbId ?? result.imdbId ?? `${result.name}|${result.year ?? ''}`;
  return `${facet}:${id}`.toLowerCase();
}

/** A still-pending request for the same title, if any. */
export function findPending(facet, result) {
  const key = subjectKey(facet, result);
  return Object.values(requests).find((r) => r.status === STATUS.PENDING && r.key === key) ?? null;
}

/**
 * A request for the same title that's still open: pending, or approved but not
 * yet on the server. Used to point duplicate requesters at the existing post.
 */
export function findOpenRequest(facet, result) {
  const key = subjectKey(facet, result);
  return (
    Object.values(requests).find(
      (r) => r.key === key && (r.status === STATUS.PENDING || (r.status === STATUS.APPROVED && !r.notifiedAvailableAt)),
    ) ?? null
  );
}

function displayName(request) {
  return request.result.year ? `${request.result.name} (${request.result.year})` : request.result.name;
}

function describeChoice(request) {
  const { choice, labels } = request;
  return [
    `**Quality Profile:** ${labels.profile}`,
    `**Root Folder:** \`${labels.root}\``,
    `**Monitored Status:** ${labels.monitor}`,
    labels.seasons ? `**Seasons:** ${labels.seasons}` : null,
    `**Tags:** ${choice.tags.map((t) => `\`${t}\``).join(' ')}`,
  ].filter(Boolean);
}

async function renderCard(request) {
  const posters = await loadPosters([request.result.posterUrl], 'w250');
  const poster = posters.ref(request.result.posterUrl);
  const ts = (iso) => `<t:${Math.floor(new Date(iso).getTime() / 1000)}:R>`;

  const silo = request.source === 'silo';
  const statusLine = silo
    ? request.notifiedAvailableAt
      ? `🍿 **Available** ${ts(request.notifiedAvailableAt)}`
      : {
          [STATUS.PENDING]: `🕒 **Waiting for approval in Silo** · requested ${ts(request.createdAt)}`,
          [STATUS.APPROVED]: `✅ **Approved in Silo** ${ts(request.decidedAt)}`,
          [STATUS.DISMISSED]: `🚫 **Declined in Silo** ${ts(request.decidedAt)}`,
        }[request.status]
    : {
    [STATUS.PENDING]: `🕒 **Pending approval** · requested ${ts(request.createdAt)}`,
    [STATUS.APPROVED]: `✅ **Approved** by <@${request.decidedBy}> ${ts(request.decidedAt)}`,
    [STATUS.DISMISSED]: `🚫 **Dismissed** by <@${request.decidedBy}> ${ts(request.decidedAt)}`,
    [STATUS.FAILED]: `⚠️ **Approval failed:** ${request.error ?? 'unknown error'}`,
  }[request.status];
  const requester = request.userId ? `<@${request.userId}>` : `**${request.username ?? 'someone'}** (Silo)`;

  const lines = [
    `### ${displayName(request)}`,
    `${FACET_LABELS[request.facet]} · requested by ${requester}${request.threadId ? ` · <#${request.threadId}>` : ''}`,
    '',
    ...(request.choice ? [...describeChoice(request), ''] : []),
    statusLine,
  ];

  const text = new TextDisplayBuilder().setContent(lines.join('\n'));
  const container = new ContainerBuilder().setAccentColor(COLORS[request.status]);
  if (poster) {
    container.addSectionComponents(
      new SectionBuilder().addTextDisplayComponents(text).setThumbnailAccessory(new ThumbnailBuilder().setURL(poster)),
    );
  } else {
    container.addTextDisplayComponents(text);
  }

  if (silo) {
    // The bot can't approve Silo requests; link to Silo instead.
    if (request.status === STATUS.PENDING && config.siloRequestsUrl) {
      container.addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setLabel('Approve in Silo').setEmoji('↗️').setStyle(ButtonStyle.Link).setURL(config.siloRequestsUrl),
        ),
      );
    }
  } else if (request.status === STATUS.PENDING || request.status === STATUS.FAILED) {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`${PREFIX}:${request.id}:approve`)
          .setLabel(request.status === STATUS.FAILED ? 'Retry approve' : 'Approve')
          .setEmoji('✅')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`${PREFIX}:${request.id}:dismiss`)
          .setLabel('Dismiss')
          .setEmoji('🚫')
          .setStyle(ButtonStyle.Secondary),
      ),
    );
  }

  return withPosters(
    // Mention the requester in text without pinging them in the queue channel.
    { flags: MessageFlags.IsComponentsV2, components: [container], allowedMentions: { parse: [] } },
    posters,
  );
}

async function notifyRequester(client, request, content) {
  try {
    const user = await client.users.fetch(request.userId);
    await user.send(content);
  } catch (error) {
    // DMs closed or user left; not fatal.
    console.warn(`Couldn't DM ${request.userId} about request ${request.id}: ${error.message}`);
  }
}

// ---------- public API ----------

/**
 * Saves a pending request and posts it to the queue channel.
 * @returns the stored request
 */
export async function enqueue(client, { user, guildId, facet, result, choice, labels }) {
  const request = {
    id: randomBytes(6).toString('hex'),
    key: subjectKey(facet, result),
    status: STATUS.PENDING,
    guildId,
    userId: user.id,
    username: user.username,
    facet,
    // Keep only what addTitle and the card need.
    result: {
      name: result.name,
      year: result.year,
      status: result.status,
      overview: result.overview,
      posterUrl: result.posterUrl,
      externalIds: result.externalIds,
      smgId: result.smgId,
      tvdbId: result.tvdbId,
      tmdbId: result.tmdbId,
      imdbId: result.imdbId,
      sortTitle: result.sortTitle,
      slug: result.slug,
      runtimeMinutes: result.runtimeMinutes,
      language: result.language,
    },
    choice,
    labels,
    createdAt: new Date().toISOString(),
  };

  request.threadId = await createRequestPost(client, request, 'pending');
  const channel = await client.channels.fetch(config.requestQueueChannelId);
  const message = await channel.send(await renderCard(request));
  request.channelId = channel.id;
  request.messageId = message.id;
  requests[request.id] = request;
  save();
  return request;
}

/**
 * Records a request that skipped the queue (a manager's own), so it gets a forum
 * post, the "now available" DM and the "requested by" line on new-release posts.
 */
export async function recordDirectAdd(client, { user, guildId, facet, result, labels, titleId }) {
  if (!titleId) return null;
  const id = randomBytes(6).toString('hex');
  const now = new Date().toISOString();
  const request = {
    id,
    key: subjectKey(facet, result),
    status: STATUS.APPROVED,
    direct: true,
    guildId,
    userId: user.id,
    username: user.username,
    facet,
    result: {
      name: result.name,
      year: result.year,
      overview: result.overview,
      posterUrl: result.posterUrl,
      tmdbId: result.tmdbId,
      tvdbId: result.tvdbId,
      imdbId: result.imdbId,
    },
    labels,
    titleId,
    createdAt: now,
    decidedAt: now,
    decidedBy: user.id,
  };
  requests[id] = request;
  save();
  request.threadId = await createRequestPost(client, request, 'approved');
  save();
  return request;
}

// ---------- requests made in Silo (via the Silo relay) ----------

const SILO_STATUS = {
  pending: { status: STATUS.PENDING, tag: 'pending', note: null },
  approved: { status: STATUS.APPROVED, tag: 'approved', note: "✅ Approved in Silo. It'll be marked **Available** once it's downloaded." },
  dismissed: { status: STATUS.DISMISSED, tag: 'dismissed', note: "🚫 This request wasn't approved this time." },
  available: { status: STATUS.APPROVED, tag: 'available', note: `🍿 Now on ${config.brandName}. Enjoy!` },
};

function findBySiloId(siloId) {
  return Object.values(requests).find((r) => r.siloRequestIds?.includes(String(siloId))) ?? null;
}

/**
 * A request submitted in Silo: gets a forum post like a Discord request, unless
 * the same title is already open, in which case it's attached to that post.
 * Approval happens in Silo, so it doesn't go to the Discord approval queue.
 */
export async function recordSiloRequest(client, silo) {
  const siloId = String(silo.id);
  if (findBySiloId(siloId)) return findBySiloId(siloId);

  const facet = silo.media_type === 'movie' ? 'MOVIE' : 'SERIES';
  const result = { name: silo.title, year: silo.year ?? null, tmdbId: silo.tmdb_id ?? null };
  const existing = findOpenRequest(facet, result);
  if (existing) {
    existing.siloRequestIds = [...new Set([...(existing.siloRequestIds ?? []), siloId])];
    save();
    await updateRequestPost(client, existing.threadId, existing.status === STATUS.PENDING ? 'pending' : 'approved',
      `➕ Also requested by **${silo.requester_name ?? 'someone'}** in Silo.`);
    return existing;
  }

  // Silo only sends the TMDB ID; borrow poster and overview from Scryer's metadata search.
  try {
    if (!silo.title) throw new Error('no title');
    const matches = await searchMetadata(silo.title, facet, 10);
    const match =
      matches.find((m) => result.tmdbId && m.tmdbId === result.tmdbId) ??
      matches.find((m) => m.name?.toLowerCase() === silo.title?.toLowerCase() && (!silo.year || m.year === silo.year));
    if (match) Object.assign(result, { posterUrl: match.posterUrl, overview: match.overview, tvdbId: match.tvdbId, imdbId: match.imdbId });
  } catch (error) {
    console.warn(`Metadata lookup for Silo request "${silo.title}" failed: ${error.message}`);
  }

  const id = randomBytes(6).toString('hex');
  const request = {
    id,
    key: subjectKey(facet, result),
    status: STATUS.PENDING,
    source: 'silo',
    siloRequestIds: [siloId],
    userId: null,
    username: silo.requester_name ?? null,
    facet,
    result,
    createdAt: new Date().toISOString(),
  };
  requests[id] = request;
  save();
  request.threadId = await createRequestPost(client, request, 'pending');
  save();
  // Auto-approved requests are approved within seconds; only still-pending ones get a queue card.
  if (queueEnabled()) {
    setTimeout(() => postSiloQueueCard(client, request.id).catch((e) => console.error('Silo queue card failed:', e.message)),
      config.siloQueueDelayMs).unref?.();
  }
  return request;
}

/** Posts the queue card for a Silo request that's still waiting for approval. */
async function postSiloQueueCard(client, requestId) {
  const request = requests[requestId];
  if (!request || request.status !== STATUS.PENDING || request.messageId || !queueEnabled()) return;
  const channel = await client.channels.fetch(config.requestQueueChannelId);
  const message = await channel.send(await renderCard(request));
  request.channelId = channel.id;
  request.messageId = message.id;
  save();
}

/** Refreshes a request's queue card after its status changed outside the buttons. */
async function refreshQueueCard(client, request) {
  if (!request.messageId) return;
  try {
    const channel = await client.channels.fetch(request.channelId ?? config.requestQueueChannelId);
    const message = await channel.messages.fetch(request.messageId);
    await message.edit({ ...(await renderCard(request)), attachments: [] });
  } catch (error) {
    console.warn(`Couldn't update queue card for "${displayName(request)}": ${error.message}`);
  }
}

/** On startup: queue cards for Silo requests that were left pending while the bot was down. */
export async function syncSiloQueueCards(client) {
  if (!queueEnabled()) return;
  for (const request of Object.values(requests)) {
    if (request.source === 'silo' && request.status === STATUS.PENDING && !request.messageId) {
      await postSiloQueueCard(client, request.id).catch((e) => console.error('Silo queue card failed:', e.message));
    }
  }
}

/** Creates the forum post for a request that never got one (e.g. the forum wasn't reachable then). */
export async function ensureRequestPost(client, request) {
  if (request.threadId || !forumEnabled()) return request.threadId ?? null;
  const tag = request.status === STATUS.PENDING ? 'pending' : request.notifiedAvailableAt ? 'available' : 'approved';
  request.threadId = await createRequestPost(client, request, tag);
  save();
  return request.threadId;
}

const normaliseName = (text) => (text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Called for each item in Silo's "content added" event: any open request for that
 * title (from Discord or Silo, approved or still pending) becomes Available. This
 * covers Silo requests, which Scryer's import tracking can't link to a title.
 * @param {{ kind: string, tmdbId?: number|null, name: string, year?: number|null }} content
 */
export async function markAvailableFromContent(client, { kind, tmdbId, name, year }) {
  const facets = kind === 'movie' ? ['MOVIE'] : ['SERIES', 'ANIME'];
  const wanted = normaliseName(name);
  const matches = Object.values(requests).filter((r) => {
    if (r.notifiedAvailableAt || r.status === STATUS.DISMISSED || !facets.includes(r.facet)) return false;
    if (tmdbId && r.result?.tmdbId) return Number(r.result.tmdbId) === Number(tmdbId);
    return normaliseName(r.result?.name) === wanted && (!year || !r.result?.year || Number(r.result.year) === Number(year));
  });

  for (const request of matches) {
    request.status = STATUS.APPROVED;
    request.notifiedAvailableAt = new Date().toISOString();
    if (!request.threadId && forumEnabled()) request.threadId = await createRequestPost(client, request, 'available');
    else await updateRequestPost(client, request.threadId, 'available', `🍿 **${displayName(request)}** is now on ${config.brandName}. Enjoy!`);
    save();
    await refreshQueueCard(client, request);
    if (request.userId && config.notifyRequesterOnImport) {
      await notifyRequester(client, request, `🍿 **${displayName(request)}** is now on ${config.brandName}. Enjoy!`);
    }
    console.log(`Request "${displayName(request)}" marked Available from Silo.`);
  }
  return matches.length;
}

/** Moves the request linked to a Silo request ID to approved / dismissed / available. */
export async function updateSiloRequest(client, siloId, state) {
  const request = findBySiloId(siloId);
  const target = SILO_STATUS[state];
  if (!request || !target) return null;
  // Don't move a title backwards (e.g. a late "approved" after "fulfilled").
  if (request.notifiedAvailableAt && state !== 'available') return request;

  request.status = target.status;
  request.decidedAt ??= new Date().toISOString();
  if (state === 'available') request.notifiedAvailableAt = new Date().toISOString();
  // Recorded while the forum wasn't configured: create its post now, already at this status.
  if (!request.threadId && forumEnabled()) {
    request.threadId = await createRequestPost(client, request, target.tag);
    save();
    await refreshQueueCard(client, request);
    return request;
  }
  save();
  await updateRequestPost(client, request.threadId, target.tag, target.note);
  await refreshQueueCard(client, request);
  if (state === 'available' && request.userId && config.notifyRequesterOnImport) {
    await notifyRequester(client, request, `🍿 **${displayName(request)}** is now on ${config.brandName}. Enjoy!`);
  }
  return request;
}

/** Approved requests for a Scryer title that haven't been told it's available yet. */
export function approvedAwaitingImport(titleId) {
  return Object.values(requests).filter(
    (r) => r.status === STATUS.APPROVED && r.titleId === titleId && !r.notifiedAvailableAt,
  );
}

/** Any approved request for a Scryer title (most recent first). */
/** The Scryer title ID a recorded request with this TMDB ID was added as, if any. */
export function titleIdForTmdb(tmdbId) {
  if (!tmdbId) return null;
  const match = Object.values(requests)
    .filter((r) => r.titleId && Number(r.result?.tmdbId) === Number(tmdbId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return match?.titleId ?? null;
}

export function approvedRequestsFor(titleId) {
  return Object.values(requests)
    .filter((r) => r.status === STATUS.APPROVED && r.titleId === titleId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function markNotifiedAvailable(requestId) {
  const request = requests[requestId];
  if (!request) return;
  request.notifiedAvailableAt = new Date().toISOString();
  save();
}

/**
 * Called when Scryer has imported a title: DMs everyone whose approved request
 * was waiting for it and flips their forum posts to Available.
 */
export async function onTitleAvailable(client, titleId, titleName) {
  for (const request of approvedAwaitingImport(titleId)) {
    if (config.notifyRequesterOnImport) {
      await notifyRequester(client, request, `🍿 **${titleName}** is now on ${config.brandName}. Enjoy!`);
    }
    await updateRequestPost(client, request.threadId, 'available', `🍿 **${titleName}** is now on ${config.brandName}. Enjoy!`);
    markNotifiedAvailable(request.id);
  }
}

export function isQueueInteraction(interaction) {
  return interaction.isButton() && interaction.customId.startsWith(`${PREFIX}:`);
}

/** Emits nothing itself; `onApproved` lets index.js refresh discovery feeds. */
export async function handleQueueInteraction(interaction, { onApproved } = {}) {
  const [, requestId, action] = interaction.customId.split(':');
  const request = requests[requestId];

  if (!request) {
    await interaction.reply({ content: 'That request no longer exists.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (!hasAccess(interaction, Access.MANAGER)) {
    await interaction.reply({ content: 'Only managers can approve or dismiss requests.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (request.status === STATUS.APPROVED || request.status === STATUS.DISMISSED) {
    await interaction.update(await renderCard(request));
    return;
  }

  // Acknowledge now: addTitle and poster rendering can exceed Discord's 3s window.
  await interaction.deferUpdate();
  request.decidedBy = interaction.user.id;
  request.decidedAt = new Date().toISOString();

  if (action === 'dismiss') {
    request.status = STATUS.DISMISSED;
    save();
    await interaction.editReply(await renderCard(request));
    await updateRequestPost(interaction.client, request.threadId, 'dismissed', "🚫 This request wasn't approved this time.");
    await notifyRequester(
      interaction.client,
      request,
      `🚫 Your request for **${displayName(request)}** wasn't approved this time.`,
    );
    return;
  }

  if (action === 'approve') {
    try {
      const added = await addTitle(request.result, request.choice);
      request.status = STATUS.APPROVED;
      request.titleId = added.title?.id ?? null;
      request.reusedExistingTitle = Boolean(added.reusedExistingTitle);
      delete request.error;
      if (added.reusedExistingTitle) request.notifiedAvailableAt = new Date().toISOString();
      save();
      await interaction.editReply(await renderCard(request));
      await updateRequestPost(
        interaction.client,
        request.threadId,
        added.reusedExistingTitle ? 'available' : 'approved',
        added.reusedExistingTitle
          ? `📚 Already on ${config.brandName}. Enjoy!`
          : "✅ Approved. It'll be marked **Available** once it's downloaded.",
      );
      onApproved?.({ facet: request.facet, titleId: request.titleId });
      await notifyRequester(
        interaction.client,
        request,
        added.reusedExistingTitle
          ? `📚 **${displayName(request)}** is already on the server. Enjoy!`
          : `✅ Your request for **${displayName(request)}** was approved and is on its way. 🍿`,
      );
    } catch (error) {
      console.error(`Approving request ${request.id} failed:`, error);
      request.status = STATUS.FAILED;
      request.error = error.message;
      save();
      await interaction.editReply(await renderCard(request));
    }
  }
}
