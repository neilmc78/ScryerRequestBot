import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { ContainerBuilder, MessageFlags, SectionBuilder, TextDisplayBuilder, ThumbnailBuilder } from 'discord.js';
import { config } from './config.js';
import { fetchTitleSummary, findLibraryTitles, findRecentTitles } from './scryer.js';
import { loadPosters, withPosters } from './images.js';
import { approvedRequestsFor, titleIdForTmdb, markAvailableFromContent, recordSiloRequest, updateSiloRequest } from './queue/requests.js';

/**
 * Silo relay: receives Silo's "custom webhook" server-channel events and posts
 * them as the bot instead of as a Silo webhook.
 *
 * Point a Silo server channel (type: custom webhook) at
 *   http://<bot host>:<SILO_WEBHOOK_PORT>/silo/<SILO_WEBHOOK_TOKEN>
 * and turn on "Allow webhooks to private addresses" in Silo.
 *
 * Handled:
 * - content.added (new movies / episodes / books) → SILO_RELEASES_CHANNEL_ID
 * - request.submitted / approved / declined / fulfilled → the request forum post
 *   (same Pending → Approved/Dismissed → Available tags as Discord requests)
 * Every event, handled or not, is appended to data/silo-events.jsonl so new
 * event types can be added from real payloads.
 */

const ACCENT = 0xe50914;
const MAX_BODY = 1024 * 1024;
const MAX_ITEMS_PER_EVENT = 10;
const LOG_KEEP = 100;

export function siloRelayEnabled() {
  return Boolean(config.siloWebhookToken);
}

// ---------- event log ----------

const logFile = path.resolve(config.dataDir, 'silo-events.jsonl');

function logEvent(body) {
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    let lines = [];
    try {
      lines = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
    } catch {}
    lines.push(JSON.stringify({ receivedAt: new Date().toISOString(), body }));
    fs.writeFileSync(logFile, `${lines.slice(-LOG_KEEP).join('\n')}\n`);
  } catch (error) {
    console.warn('Could not write Silo event log:', error.message);
  }
}

// ---------- Scryer lookup (poster, overview, requester) ----------

const normalise = (text) => (text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Silo item IDs look like "movie-tmdb-940009" or "series-tvdb-71470". */
function externalIdFromSilo(sourceId) {
  const match = String(sourceId ?? '').match(/(tmdb|tvdb|imdb)-([a-z0-9]+)/i);
  return match ? { source: match[1].toLowerCase(), value: match[2] } : null;
}

function hasExternalId(title, wanted) {
  return (title.externalIds ?? []).some(
    (id) => id.source?.toLowerCase().replace(/[^a-z]/g, '').startsWith(wanted.source) && String(id.value) === wanted.value,
  );
}

/**
 * Finds the Scryer title for a Silo item, for poster/overview/requester. Exact ID
 * first (the request the bot recorded, then the title's external IDs), then name
 * or alias with year. Retries once when Scryer doesn't answer.
 */
async function findScryerTitle({ name, year, kind, sourceId }) {
  const wantFacets = kind === 'movie' ? ['MOVIE'] : ['SERIES', 'ANIME'];
  const external = externalIdFromSilo(sourceId);
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const recorded = external?.source === 'tmdb' ? titleIdForTmdb(Number(external.value)) : null;
      if (recorded) {
        const title = await fetchTitleSummary(recorded).catch(() => null);
        if (title) return title;
      }
      const candidates = (await findLibraryTitles(name, 20)).filter((t) => wantFacets.includes(t.facet));
      const names = (t) => [t.name, ...(t.aliases ?? [])].map(normalise);
      // Names can differ between Silo and Scryer (regional titles), so also check recent additions by ID.
      const byId = external
        ? candidates.find((t) => hasExternalId(t, external)) ??
          (await findRecentTitles(150)).find((t) => wantFacets.includes(t.facet) && hasExternalId(t, external))
        : null;
      const match =
        byId ??
        candidates.find((t) => names(t).includes(normalise(name)) && (!year || t.year === year)) ??
        candidates.find((t) => names(t).includes(normalise(name)));
      if (!match) console.warn(`Silo relay: no Scryer title matched "${name}"${external ? ` (${external.source} ${external.value})` : ''}.`);
      return match ?? null;
    } catch (error) {
      console.warn(`Silo relay: Scryer lookup for "${name}" failed (attempt ${attempt}/2): ${error.message}`);
      if (attempt === 1) await sleep(15_000);
    }
  }
  return null;
}

function requesterLine(title) {
  if (!title) return null;
  const request = approvedRequestsFor(title.id)[0];
  if (request?.userId) return `-# Requested by <@${request.userId}>`;
  // With per-user request tags configured, fall back to the discord-<username> tag.
  const prefix = config.requestUserTagPrefix;
  if (!prefix) return null;
  const tag = title.tags?.find((t) => t.startsWith(prefix) && !(config.requestTags ?? []).includes(t));
  return tag ? `-# Requested by @${tag.slice(prefix.length)}` : null;
}

function clip(text, max) {
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

// ---------- rendering ----------

// BRAND_NAME comes with the feeds feature; without it, posts say "Scryer".
const brand = () => config.brandName || 'Scryer';

function headerFor(item) {
  switch (item.kind) {
    case 'movie':
      return `### 🎬 New on ${brand()}`;
    case 'episode': {
      const count = item.episode_count ?? 1;
      return `### 📺 New episode${count === 1 ? '' : 's'} on ${brand()}`;
    }
    case 'audiobook':
      return `### 🎧 New audiobook on ${brand()}`;
    case 'ebook':
      return `### 📖 New ebook on ${brand()}`;
    default:
      return `### ✨ New on ${brand()}`;
  }
}

export async function renderContentItem(item, { test = false } = {}) {
  const isEpisode = item.kind === 'episode';
  const name = isEpisode ? item.series_title : item.title;
  if (!name) return null;

  const scryer = ['movie', 'episode'].includes(item.kind)
    ? await findScryerTitle({ name, year: item.year, kind: item.kind, sourceId: isEpisode ? item.series_id : item.item_id })
    : null;
  const displayName = !isEpisode && item.year ? `${name} (${item.year})` : name;

  const lines = [headerFor(item) + (test ? ' · 🧪 test' : ''), `**${displayName}**`];
  if (isEpisode && item.episode_label) lines.push(item.episode_label);
  if (item.author) lines.push(`by ${item.author}`);
  if (item.kind === 'movie' && scryer?.overview) lines.push('', clip(scryer.overview, 350));
  const requester = requesterLine(scryer);
  if (requester) lines.push('', requester);

  const posterUrl = scryer?.posterUrl ?? null;
  const posters = await loadPosters([posterUrl], 'w250');
  const poster = posters.ref(posterUrl);
  const text = new TextDisplayBuilder().setContent(clip(lines.join('\n'), 3800));
  const container = new ContainerBuilder().setAccentColor(ACCENT);
  if (poster) {
    container.addSectionComponents(
      new SectionBuilder().addTextDisplayComponents(text).setThumbnailAccessory(new ThumbnailBuilder().setURL(poster)),
    );
  } else {
    container.addTextDisplayComponents(text);
  }
  return withPosters({ flags: MessageFlags.IsComponentsV2, components: [container], allowedMentions: { parse: [] } }, posters);
}

// ---------- event handling ----------

export async function handleSiloEvent(client, body) {
  logEvent(body);
  const event = body?.event;

  if (event === 'content.added') {
    // Flip matching request posts to Available (Silo item IDs look like "movie-tmdb-940009").
    if (!body.test) {
      for (const item of body.items ?? []) {
        if (!['movie', 'episode'].includes(item.kind)) continue;
        const sourceId = item.kind === 'movie' ? item.item_id : item.series_id;
        const tmdbId = Number(String(sourceId ?? '').match(/tmdb-(\d+)/)?.[1]) || null;
        try {
          await markAvailableFromContent(client, {
            kind: item.kind,
            tmdbId,
            name: item.kind === 'movie' ? item.title : item.series_title,
            year: item.kind === 'movie' ? item.year : null,
          });
        } catch (error) {
          console.error(`Marking "${item.title ?? item.series_title}" available failed:`, error.message);
        }
      }
    }
    if (!config.siloReleasesChannelId) {
      console.warn('Silo relay: content.added received but SILO_RELEASES_CHANNEL_ID is not set.');
      return;
    }
    const channel = await client.channels.fetch(config.siloReleasesChannelId);
    const items = (body.items ?? []).slice(0, MAX_ITEMS_PER_EVENT);
    for (const item of items) {
      try {
        const payload = await renderContentItem(item, { test: Boolean(body.test) });
        if (payload) await channel.send(payload);
      } catch (error) {
        console.error(`Silo relay: posting ${item.kind} "${item.title ?? item.series_title}" failed:`, error.message);
      }
    }
    if ((body.items?.length ?? 0) > MAX_ITEMS_PER_EVENT) {
      await channel.send({ content: `…and ${body.items.length - MAX_ITEMS_PER_EVENT} more added.` });
    }
    return;
  }

  if (event?.startsWith('request.') && body.request?.id != null) {
    if (body.test) {
      console.log(`Silo relay: ignoring test "${event}".`);
      return;
    }
    const action = event.slice('request.'.length);
    if (['submitted', 'created'].includes(action)) {
      if (!body.request.title) {
        console.warn(`Silo relay: "${event}" without a title; skipped.`);
        return;
      }
      const request = await recordSiloRequest(client, body.request);
      console.log(`Silo relay: request "${body.request.title}" by ${body.request.requester_name} → ${request.threadId ? `<#${request.threadId}>` : 'recorded (no forum)'}`);
      return;
    }
    const state = {
      approved: 'approved',
      declined: 'dismissed',
      denied: 'dismissed',
      rejected: 'dismissed',
      fulfilled: 'available',
      available: 'available',
    }[action];
    if (state) {
      let request = await updateSiloRequest(client, body.request.id, state);
      if (!request && body.request.title) {
        // Submitted before the relay was set up: create its post now, then move it on.
        await recordSiloRequest(client, body.request);
        request = await updateSiloRequest(client, body.request.id, state);
      }
      return;
    }
  }

  console.log(`Silo relay: received "${event}" (not handled yet; saved to data/silo-events.jsonl).`);
}

// ---------- HTTP listener ----------

function tokenMatches(candidate) {
  const a = Buffer.from(candidate ?? '');
  const b = Buffer.from(config.siloWebhookToken);
  return a.length === b.length && timingSafeEqual(a, b);
}

let queue = Promise.resolve();

export function startSiloRelay(client) {
  if (!siloRelayEnabled()) return;

  const server = http.createServer((req, res) => {
    const [, prefix, token] = (req.url ?? '').split('?')[0].split('/');
    if (req.method !== 'POST' || prefix !== 'silo' || !tokenMatches(token)) {
      res.writeHead(404).end();
      return;
    }

    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        res.writeHead(413).end();
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (res.headersSent) return;
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.writeHead(400).end();
        return;
      }
      // Acknowledge straight away; Discord posting can be slow.
      res.writeHead(204).end();
      // One event at a time: Silo sends "submitted" and "approved" back to back
      // for auto-approved requests, and handling them in parallel made two posts.
      queue = queue
        .then(() => handleSiloEvent(client, body))
        .catch((error) => console.error('Silo relay failed:', error));
    });
  });

  server.listen(config.siloWebhookPort, () => {
    console.log(`Silo relay listening on :${config.siloWebhookPort}/silo/<token>`);
  });
  server.on('error', (error) => console.error('Silo relay server error:', error.message));
}
