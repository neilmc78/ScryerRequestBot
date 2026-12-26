# Scryer Request Bot (fork of [CrypticzXI/ScryerRequestBot](https://github.com/CrypticzXI/ScryerRequestBot)

A Discord bot for a self-hosted [Scryer](https://github.com/scryer-media/scryer) media server. Friends request movies, TV and anime from Discord, every request gets its own forum post that follows it from **Pending** to **Available**, new arrivals are announced, and mods approve requests from one queue. It can also relay [Silo](#silo-relay-optional) notifications so they appear as the bot instead of as a webhook.

Users only ever see your **brand name** (e.g. "MyFlix"), never "Scryer".

- [What it does](#what-it-does)
- [Commands](#commands)
- [Install](#install)
- [Initial setup in Discord](#initial-setup-in-discord)
- [Silo relay (optional)](#silo-relay-optional)
- [Configuration reference](#configuration-reference)
- [Updating](#updating)
- [Troubleshooting](#troubleshooting)

## What it does

- **Requests:** `/request` searches Scryer's metadata and adds the title using Scryer's defaults (default library and root folder, that library's quality profile, monitored). Users don't choose any of that. Every title requested from Discord is tagged `discord-request` and `discord-<username>` in Scryer; the bot creates those tags in Scryer if they don't exist yet.
- **Approval queue:** requests from Members go to a mods-only `#request-queue` card with **Approve** / **Dismiss**. Nothing reaches Scryer until a mod approves. Mods' and admins' own requests skip the queue. Silo requests that need approval also get a card there, with an **Approve in Silo** link.
- **Request forum:** each request gets a bot-created forum post tagged **Pending → Approved / Dismissed → Available**. Asking for a title that's already open points to the existing post. Members can comment but not create posts.
- **Requester DMs:** the requester is told when their request is approved, dismissed, and when it's on the server.
- **New releases and upcoming:** new arrivals are posted with posters (season drops are batched into one post, upgrades are skipped), and a weekly "Coming to <brand>" list is posted from Scryer's calendar.
- **Discovery feeds:** trending / popular / top-rated lists from Scryer's Discovery page, with a request button on each.
- **Rules gate:** an **Accept rules** button under your rules gives the Guest role, which unlocks the server.
- **Mod tools:** post and edit announcements as the bot, and promote Guests to Members.
- **Server setup:** `/setup` builds the whole Discord layout (roles, channels, permissions, forum tags, rules post) or adopts the one you already have.

## Commands

**Who's who:** *Member* is the role in `REQUEST_ROLE_NAME` (default after setup: `Member`). *Mods* are the role in `MANAGER_ROLE_NAME` (default after setup: `mod`), plus anyone with Administrator and the server owner.

| Command | Who | What it does |
|---|---|---|
| `/request` | Members | Search for a movie, show or anime and request it. Only works in the channels you allow (normally #general). |
| `/upcoming [days]` | Members | Privately shows what's coming in the next 7 days (or `days`). Mods can add `post:true` to post the weekly list now. |
| `/discovery channel:#…` | Mods | Choose where the discovery feeds (movies, TV, anime) are posted and which ones. Pick a text channel, or a forum to get one pinned, locked **Discover** post holding all of them, which stays at the top of the forum. |
| `/forcesearch [query]` | Mods | Make Scryer search for everything missing, or one title. |
| `/post [channel] [style] [ping]` | Mods | Post an announcement as the bot: a **Card** (title + text) or **Plain text**, optionally pinging @here or @everyone. |
| **Edit bot post** | Mods | Long-press / right-click a message the bot posted → **Apps** → **Edit bot post**. Edits never re-ping. |
| `/promote user:@…` | Mods | Give someone who has accepted the rules (Guest) the Member role, and DM them. Already a Member: nothing changes. |
| **Promote to Member** | Mods | The same, from long-press / right-click on a member → **Apps**. |
| `/setup create` · `adopt` · `repair` | Owner / Administrators | Build, adopt or repair the server layout. See [Initial setup](#initial-setup-in-discord). |

Discord hides the mod commands from people without the matching permission (Manage Messages for `/post`, Manage Roles for `/promote`, Administrator for `/setup`). To let your mod role see them without those permissions, go to **Server Settings → Integrations → the bot → Manage** and allow the role. The bot checks access itself every time either way.

## Install

### 1. Create the Discord bot
1. Go to the [Discord Developer Portal](https://discord.com/developers/applications) → **New Application**. Name it whatever your users should see (e.g. *MyFlixBot*); upload an icon under **General Information**.
2. Copy the **Application ID**.
3. **Bot** → **Reset Token** → copy the token (keep it secret). Under *Privileged Gateway Intents* you can leave everything off.
4. Keep **Public Bot** off so only you can add it.
5. **OAuth2 → URL Generator**: scopes `bot` and `applications.commands`. Paste this permissions integer, or tick the boxes below:

   `292326460480`: View Channels, Send Messages, Send Messages in Threads, Embed Links, Attach Files, Read Message History, Add Reactions, Mention Everyone, Manage Roles, Manage Threads

6. Open the generated link and add the bot to your server.

### 2. Get a Scryer API key
In Scryer, open your **Profile** (the user menu, top right) → **API keys** → create one, signed in as an admin. It starts with `ska`. Pick a long expiry: when the key expires, the bot stops working.

### 3. Create the container
On a Docker host (e.g. a small Proxmox LXC with Docker; 1 core and 512 MB is plenty):

```bash
mkdir -p /opt/scryerrequestbot/data && cd /opt/scryerrequestbot
chown 1000:1000 data            # the image runs as uid 1000
curl -fsSL -o .env https://raw.githubusercontent.com/neilmc78/ScryerRequestBot/main/.env.example
curl -fsSL -O https://raw.githubusercontent.com/neilmc78/ScryerRequestBot/main/docker-compose.yml
chmod 600 .env
```

### 4. Fill in `.env`
Only these are needed to start. Everything server-specific (brand, roles, channels) is filled in by `/setup` later.

```env
DISCORD_TOKEN=your-bot-token
DISCORD_CLIENT_ID=your-application-id
DISCORD_GUILD_ID=your-server-id
SCRYER_URL=http://192.168.1.20:8080
SCRYER_API_TOKEN=ska...
TZ=Europe/London
```

For IDs, turn on **Settings → Advanced → Developer Mode** in Discord, then right-click / long-press your server → **Copy Server ID**. `SCRYER_URL` must be reachable from the bot's container (test with `curl http://…/graphql`).

### 5. Start it
```bash
docker compose up -d && docker compose logs -f
```
A healthy start logs `Logged in as …` and `Registered 9 command(s) in guild …`.

Without Docker: Node.js 22+, then `npm install && npm start`.

## Initial setup in Discord

### New server, or starting fresh: `/setup create`
1. In **Server Settings → Roles**, give the bot's role **Administrator** for now. (Discord won't let a bot grant permissions it doesn't have.)
2. Run `/setup create brand:MyFlix`. Optional: `bot_nickname`, role names (`guest_role`, `member_role`, `mod_role`; default Guest / Member / mod), and switches for the `forum`, `queue`, `releases` channel and `silo` (new releases from the Silo relay instead of Scryer).
3. Check the preview: ➕ means it will be created, ♻️ means an existing one will be used. Press **Create**.
4. It builds:
   - **Roles:** Guest (accepted the rules), Member (can request), mod (can approve).
   - **START HERE:** #rules and #announcements (everyone can read, nobody can post).
   - **CHAT:** #general (Guest and Member), the **requests** forum (Members read and comment; only the bot posts), #new-releases (Members, read-only), Voice Chat.
   - **SUPPORT:** #help, #server-status (Members, read-only), #request-queue (mods only).
   - The bot's own permissions on every channel it uses, the forum's status tags, a generic **rules** post (change it with **Edit bot post**), and a **#server-status webhook** whose URL is shown to you privately (for Uptime Kuma or similar).
5. The settings are saved to `data/settings.json` and the bot restarts by itself. After the restart it posts the **Accept rules** button under the rules.
6. Take **Administrator** off the bot's role again.
7. Run `/discovery channel:#requests` to add the discovery feeds as one pinned post in the requests forum (or pick a text channel). In a forum the bot needs **Manage Posts** to pin, lock and wake the post; `/setup repair` grants it.

Running `create` again only adds what's missing. It never deletes anything, and it only changes the bot's own permissions on channels that already exist.

### Server you've already set up by hand: `/setup adopt`
Give the bot Administrator, then point it at what you have:

```
/setup adopt brand:MyFlix rules:#rules general:#general
  guest_role:@Guest member_role:@Member mod_role:@mod
  requests_forum:#requests request_queue:#request-queue new_releases:#new-releases
  server_status:#server-status announcements:#announcements help:#help silo:true
```

It saves those IDs, adds the bot's own permissions and any missing forum tags, and creates nothing. Your existing permissions are left alone unless you add `fix_permissions:true`. Press **Save**, and the bot restarts with the new settings. Then remove Administrator from the bot.

### Put permissions back later: `/setup repair`
Reapplies the standard permissions to every channel saved by setup (other roles' overrides are left alone). Needs Administrator on the bot while it runs.

### Day to day
- New people join, read #rules and hit **Accept rules**, which makes them **Guest** (chat only).
- `/promote` gives them **Member** when they should be able to request.
- Mods are added by hand.

## Silo relay (optional)

Silo can send its notifications (new content, request submitted / approved / declined / fulfilled) to the bot, which posts them as itself and keeps the request forum and queue in sync.

1. Generate a token on the bot's host: `openssl rand -hex 24`, and set `SILO_WEBHOOK_TOKEN` in `.env`.
2. Publish the port in `docker-compose.yml` (uncomment `ports: - "8787:8787"`) and restart.
3. Silo only accepts HTTPS webhook URLs, so give the bot one. The simplest is Tailscale Serve on the bot's host: `tailscale serve --bg --https=443 http://127.0.0.1:8787` gives `https://<host>.<tailnet>.ts.net`. In Silo, turn on **Allow webhooks to private addresses**.
4. In Silo → Notifications → **Server channels**, add a **generic** (custom) webhook: `https://<bot address>/silo/<token>`, and tick the events you want. If Silo refuses to save a private address, save it with a public URL (e.g. webhook.site) first, then **Edit** it to the bot's address.
5. Set `SILO_REQUESTS_URL` to Silo's request approval page so queue cards get an **Approve in Silo** button.
6. Use `/setup … silo:true` so new releases come from Silo (`SILO_RELEASES_CHANNEL_ID`) rather than the bot's own Scryer import posts. Don't run both, or every title is posted twice. Silo sends its new-content event a few minutes after its scan (about 5 minutes in testing, so a season's episodes become one post), and the bot posts as soon as the event arrives. The arrival time of each event is logged in `data/silo-events.jsonl`.

Every Silo event is also saved to `data/silo-events.jsonl`, which is useful for checking what Silo sent.

## Configuration reference

**Where settings live:** `data/settings.json` is written by `/setup` and overrides the matching `.env` values. Anything not in it falls back to `.env`. Keep secrets in `.env`.

| Set by `/setup` (or `.env`) | What it is |
|---|---|
| `BRAND_NAME` | Name users see (default `Media`) |
| `REQUEST_ROLE_NAME` / `MANAGER_ROLE_NAME` | Member and mod role names |
| `MEMBER_ROLE_ID` | Role the Accept button gives (Guest) |
| `RULES_CHANNEL_ID` | Where the Accept button goes |
| `REQUEST_CHANNEL_IDS` | Where `/request` works (comma-separated; empty = anywhere) |
| `REQUEST_FORUM_CHANNEL_ID` | The requests forum |
| `REQUEST_QUEUE_CHANNEL_ID` | The approval queue (empty = no approval; requests go straight to Scryer) |
| `NEW_RELEASES_CHANNEL_ID` | New releases from Scryer imports (leave empty when Silo posts them) |
| `SILO_RELEASES_CHANNEL_ID` | New releases from the Silo relay |
| `UPCOMING_CHANNEL_ID` | Weekly "Coming to <brand>" post |

| `.env` only | Default | What it does |
|---|---|---|
| `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID` | | Bot credentials and your server's ID |
| `SCRYER_URL`, `SCRYER_API_TOKEN`, `SCRYER_LANGUAGE` | `eng` | Scryer connection |
| `TZ` | UTC | Time zone for scheduled posts, e.g. `Europe/London` |
| `MANAGERS_SKIP_QUEUE` | `true` | Mods' own requests skip the approval queue |
| `REQUEST_SHOW_OPTIONS` | `false` | Show the quality / folder / monitoring form on Request |
| `REQUEST_QUALITY_PROFILES` | all | With the form on: profiles non-mods may pick |
| `REQUEST_TAGS`, `REQUEST_USER_TAG_PREFIX` | `discord-request`, `discord-` | Scryer tags added to Discord requests |
| `NEW_RELEASES_POLL_MINUTES`, `NEW_RELEASES_SETTLE_MINUTES` | `5`, `20` | How often imports are checked; how long a show waits for more episodes before posting |
| `NOTIFY_REQUESTER_ON_IMPORT` | `true` | DM requesters when their title lands |
| `UPCOMING_DAY`, `UPCOMING_HOUR`, `UPCOMING_DAYS`, `UPCOMING_MONITORED_ONLY` | `1`, `9`, `7`, `true` | Weekly list: Monday 09:00, 7 days, monitored titles only |
| `SILO_WEBHOOK_TOKEN`, `SILO_WEBHOOK_PORT` | –, `8787` | Silo relay (empty token = off) |
| `SILO_QUEUE_DELAY_SECONDS`, `SILO_REQUESTS_URL` | `15`, – | When Silo requests get a queue card; the Approve-in-Silo link |
| `RULES_BUTTON_TEXT` | | Text above the Accept button |
| `DISCOVERY_REFRESH_HOURS`, `DISCOVERY_MAX_ITEMS` | `24`, `50` | Discovery feed refresh and size |
| `DISCOVERY_TIMEOUT_SECONDS`, `DISCOVERY_RETRY_MINUTES` | `180`, `15` | How long to wait for Scryer's discovery lists (slow the first time), and when to retry a failed refresh. The current post stays up meanwhile. |
| `SESSION_TTL_MINUTES` | `15` | How long a `/request` search stays open |

## Updating

Every merge to `main` publishes `ghcr.io/neilmc78/scryerrequestbot:latest` (GitHub Actions must be enabled on the fork, and the package must be public or you must `docker login ghcr.io`).

```bash
cd /opt/scryerrequestbot && docker compose pull && docker compose up -d
```

## Troubleshooting

- **"Missing Access" in the logs:** the bot can't see that channel. Give the bot's role View Channel (and Send Messages, Embed Links, Attach Files) on it, or run `/setup repair`. Remember that a channel's `@everyone` deny also applies to the bot unless the bot has its own allow.
- **Commands missing or old commands showing:** set `DISCORD_GUILD_ID`. Leftover global commands from another tool can be cleared with `curl -X PUT -H "Authorization: Bot $DISCORD_TOKEN" -H "Content-Type: application/json" -d '[]' https://discord.com/api/v10/applications/$DISCORD_CLIENT_ID/commands`.
- **Accept button doesn't appear / doesn't give the role:** the bot's role must be **above** Guest and Member in Server Settings → Roles, with Manage Roles.
- **No forum posts:** the bot needs View Channel, Send Messages (Create Posts), Send Messages in Posts, Embed Links, Attach Files and Manage Posts in the forum.
- **"Could not reach Scryer":** check `SCRYER_URL` from inside the container. One-off timeouts while Scryer is busy are retried automatically.
- **Scryer rejects a tag:** the API key's user needs permission to manage catalog settings so the bot can create the `discord-…` tags; otherwise requests go through without them.
- **Messages say "Media":** set the brand with `/setup` or `BRAND_NAME`.
