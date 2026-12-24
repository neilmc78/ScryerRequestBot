# Scryer Request Bot

A Discord bot for your self-hosted [Scryer](https://github.com/scryer-media/scryer). Your friends can request movies, TV shows and anime from Discord, browse what's new, and managers can kick off searches.

## What you get

| Command | Who | What it does |
|---|---|---|
| `/request` | Scryer Request | Search for a movie, show or anime, pick it, choose quality / folder / monitoring / seasons, and it's added to Scryer. |
| `/discovery` | Scryer Manager | Pick a channel and the bot posts **Movies**, **TV Shows** and **Anime** feeds from Scryer's Discovery page. They refresh daily and after every request, and anyone with Scryer Request can request straight from them. |
| `/forcesearch` | Scryer Manager | Tell Scryer to search for everything missing, or for one title (`query`), and see what it grabbed. |

The bot creates the **Scryer Request** and **Scryer Manager** roles itself. Admins can always use everything.

## Server setup: `/setup`

Owner/Administrator only. Give the bot **Administrator** while you run it
(Discord won't let a bot grant permissions it doesn't have), then remove it.

- **`/setup create brand:<name>`**: builds the whole layout: Guest / Member /
  mod roles; START HERE (#rules, #announcements), CHAT (#general, requests
  forum, #new-releases, voice), SUPPORT (#help, #server-status,
  #request-queue); the permission matrix (everyone sees only rules and
  announcements, Guest gets chat, Member gets requests and releases, mods get
  the queue, the bot gets what it needs everywhere); forum tags; a generic
  rules post (edit it with **Edit bot post**); a #server-status webhook; and an
  optional bot nickname. Optional parts can be switched off. It previews first,
  reuses anything that already exists (matched by name), and never deletes.
- **`/setup adopt`**: point it at the channels and roles you already have; it
  saves their IDs, adds the bot's own permissions and the forum tags, and
  creates nothing (add `fix_permissions:true` to apply the standard matrix).
- **`/setup repair`**: puts the standard permissions back on everything saved.

Everything is saved to `data/settings.json`, which overrides the matching
`.env` values (brand, role names, channel and role IDs); the bot restarts to
apply it (Docker's restart policy brings it back). `.env` then only needs the
Discord token/IDs, the Scryer URL and key, and the Silo token.

## Approval queue, tags and rules gate

This fork adds three optional features, all switched on from `.env`:

- **Approval queue** (`REQUEST_QUEUE_CHANNEL_ID`): requests from people without
  **Scryer Manager** are posted to a managers-only channel with **Approve** /
  **Dismiss** buttons. Nothing is added to Scryer until a manager approves, and
  the requester gets a DM either way. A title that is already waiting can't be
  requested twice. Managers' own requests skip the queue (`MANAGERS_SKIP_QUEUE`).
  Buttons keep working after a restart; the queue is saved in `data/requests.json`.
- **Request forum** (`REQUEST_FORUM_CHANNEL_ID`): every request gets its own
  bot-created forum post (title, poster, requester) tagged **Pending**, then
  **Approved**/**Dismissed**, then **Available** when Scryer imports it. Someone
  requesting a title that's already open is pointed at the existing post. The
  bot creates the four tags if it has Manage Channels on the forum; otherwise
  add them yourself. In the forum the bot needs View Channel, Send Messages,
  Send Messages in Threads, Embed Links, Attach Files, Read Message History and
  Manage Threads. Availability is tracked from Scryer's import history even if
  `NEW_RELEASES_CHANNEL_ID` is empty.
- **Silo relay** (`SILO_WEBHOOK_TOKEN`): Silo's server-channel notifications
  are sent to the bot (Silo custom webhook →
  `http://<bot>:8787/silo/<token>`) and posted as the bot instead of as a
  Silo webhook. `content.added` (new movies, episodes, audiobooks, ebooks) goes
  to `SILO_RELEASES_CHANNEL_ID`, with poster, overview and requester looked up
  in Scryer. Every event is saved to `data/silo-events.jsonl`, so more event
  types can be added from real payloads. Silo requests still pending after `SILO_QUEUE_DELAY_SECONDS` also get a card in
  the approval queue with an **Approve in Silo** link (`SILO_REQUESTS_URL`); the
  card follows Silo's approve/decline/fulfil events. Silo requests (`request.submitted`,
  `approved`, `declined`, `fulfilled`) get a forum post with the same status
  tags as Discord requests; a Discord request for a title already requested in
  Silo links to that post, and vice versa. Publish the port in compose and turn on
  Silo's "Allow webhooks to private addresses".
- **Mod tools**: `/post` posts an announcement as the bot (card with a title,
  or plain text; optional @here / @everyone) in any text or announcement
  channel. To change one later, long-press / right-click it → Apps →
  **Edit bot post**; edits never re-ping. Only managers (`MANAGER_ROLE_NAME`,
  admins, the owner) can use them, and Discord hides both from anyone without
  Manage Messages (adjust in Server Settings → Integrations → the bot). Pings
  need the bot to have Mention Everyone in that channel.
- **`/promote user`** (or right-click a member → Apps → **Promote to Member**):
  gives `REQUEST_ROLE_NAME` (e.g. Member) to someone who has accepted the rules
  (`MEMBER_ROLE_ID`, e.g. Guest) and DMs them. Already a Member: nothing
  changes; hasn't accepted yet: refused. Managers only; hidden by default from
  anyone without Manage Roles.
- **Request tags**: every title added from Discord is tagged `discord-request`
  (`REQUEST_TAGS`) and `discord-<username>`, so Scryer rules, lists and filters
  can tell who asked for what.
- **Scryer decides the settings**: by default there's no request form. Every
  request uses Scryer's default library and root folder, that library's quality
  profile, and is monitored (whole show for series). Set
  `REQUEST_SHOW_OPTIONS=true` to bring the form back.
- **Tags are defined automatically**: Scryer only accepts tags that exist in
  Settings → Tags, so the bot creates `discord-request` and `discord-<username>`
  on first use. If its key can't, the request still goes through without them.
- **Quality allowlist** (form only) (`REQUEST_QUALITY_PROFILES`): non-managers only see these
  profiles in the request form, and the bot rejects anything else.
- **Rules gate** (`RULES_CHANNEL_ID` + `MEMBER_ROLE_ID`): posts an **Accept rules**
  button under your rules that gives the member role. Hide the rest of the server
  from `@everyone` and open it to that role. The bot's role must sit above the
  member role.

- **New releases** (`NEW_RELEASES_CHANNEL_ID`): polls Scryer's import history and
  posts what's just landed, with poster and who requested it. A show's episodes
  are gathered until none have arrived for `NEW_RELEASES_SETTLE_MINUTES`, so a
  season drop is one post (`S05E01–E08`). Upgrades and repacks of something
  already posted are skipped. The requester gets a DM when their title first
  lands. On first start it only records existing imports, so it never back-fills.
- **Upcoming** (`UPCOMING_CHANNEL_ID`): every `UPCOMING_DAY` at `UPCOMING_HOUR`
  (container `TZ`) posts the next `UPCOMING_DAYS` days from Scryer's calendar,
  grouped by day. `/upcoming` shows the same list privately to anyone, and
  managers can `/upcoming post:true` to post it now.

The queue channel needs the bot to have View Channel, Send Messages, Embed Links
and Attach Files. For DMs, members need "Direct messages from server members" on.

## Setup (about 5 minutes)

### 1. Make the Discord bot
1. Go to https://discord.com/developers/applications → **New Application**.
2. Copy the **Application ID** from *General Information*.
3. Open **Bot** → **Reset Token** → copy the token.
4. Open **OAuth2 → URL Generator**:
   - Scopes: `bot`, `applications.commands`
   - Bot permissions: `View Channels`, `Send Messages`, `Attach Files`, `Embed Links`, `Manage Roles`
5. Open the generated link and add the bot to your server.

### 2. Get a Scryer API key
In Scryer go to **Settings → API Keys** and create one. It starts with `ska`.

### 3. Configure
Copy `.env.example` to `.env` and fill in:

```env
DISCORD_TOKEN=your-bot-token
DISCORD_CLIENT_ID=your-application-id
DISCORD_GUILD_ID=your-server-id
SCRYER_URL=http://localhost:8080
SCRYER_API_TOKEN=ska...
```

To get IDs like `DISCORD_GUILD_ID`, turn on *Developer Mode* in Discord (Settings → Advanced), then right-click your server → **Copy Server ID**.

### 4. Run it

With Node.js 22+:

```bash
npm install
npm start
```

Or with Docker, using the prebuilt image (amd64 + arm64). Put your `.env` next to [`docker-compose.yml`](docker-compose.yml), then run:

```bash
docker compose up -d
```

Or without compose:

```bash
docker run -d --name scryer-request-bot --restart unless-stopped --env-file .env -e DATA_DIR=/app/data -v ./data:/app/data ghcr.io/crypticzxi/scryerrequestbot:latest
```

To update: `docker compose pull && docker compose up -d`.

### 5. In Discord
1. Give people the **Scryer Request** role, and yourself or your mods **Scryer Manager**.
2. Run `/discovery channel:#discovery` and pick which feeds you want.
3. Try `/request`.

## Optional settings

| Setting | Default | What it does |
|---|---|---|
| `REQUEST_CHANNEL_IDS` | any channel | Only allow `/request` in these channels (comma-separated IDs) |
| `DISCOVERY_REFRESH_HOURS` | `24` | How often the discovery feeds refresh |
| `DISCOVERY_MAX_ITEMS` | `50` | Titles per feed (5 per page) |
| `SCRYER_LANGUAGE` | `eng` | Metadata language |
| `REQUEST_ROLE_NAME` / `MANAGER_ROLE_NAME` | `Scryer Request` / `Scryer Manager` | Use different role names |

## Troubleshooting

- **Commands don't show up:** set `DISCORD_GUILD_ID`. Without it, Discord can take up to an hour to show the commands.
- **Roles weren't created:** the bot needs **Manage Roles**. You can also create the two roles yourself with those exact names.
- **No posters:** the bot needs **Attach Files** in that channel.
- **"Could not reach Scryer":** check `SCRYER_URL`. In Docker, use Scryer's container name instead of `localhost`, e.g. `http://scryer:8080`.
