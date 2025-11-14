# pm2-discord-multi

A PM2 module to send notifications to Discord with support for per-process webhooks.

This is a fork of [pm2-discord](https://github.com/FranciscoG/pm2-discord) with added support for monitoring multiple processes with different Discord webhooks.

## Features

- Monitor multiple PM2 processes
- Send notifications to different Discord webhooks per process
- Support for all PM2 events (error, exception, stop, kill, restart overlimit, etc.)
- Message buffering and rate limiting
- Fallback to default webhook for processes without specific configuration

## Installation

### As a local PM2 module:

```bash
cd /apps/pm2-discord-multi
pm2 install .
```

## Configuration

### Option 1: Per-Process Webhooks (NEW)

Configure different Discord webhooks for different processes using JSON:

```bash
pm2 set pm2-discord-multi:process_webhooks '{"patch-api-server":"https://discord.com/api/webhooks/xxx","patch-api-server-dev":"https://discord.com/api/webhooks/yyy"}'
```

### Option 2: Single Webhook (Legacy mode)

Use a single webhook for all monitored processes:

```bash
pm2 set pm2-discord-multi:discord_url https://discord.com/api/webhooks/xxx
```

### Enable/Disable Events

```bash
pm2 set pm2-discord-multi:log false
pm2 set pm2-discord-multi:error true
pm2 set pm2-discord-multi:kill true
pm2 set pm2-discord-multi:exception true
pm2 set pm2-discord-multi:stop true
pm2 set pm2-discord-multi:restart overlimit true
```

## Example Usage

Monitor two different processes with separate webhooks:

```bash
# Install the module
pm2 install /apps/pm2-discord-multi

# Configure per-process webhooks
pm2 set pm2-discord-multi:process_webhooks '{"patch-api-server":"https://discord.com/api/webhooks/1438966811260485754/...","patch-api-server-dev":"https://discord.com/api/webhooks/1438967860667088988/..."}'

# Enable the events you want to monitor
pm2 set pm2-discord-multi:error true
pm2 set pm2-discord-multi:exception true
pm2 set pm2-discord-multi:stop true
pm2 set pm2-discord-multi:kill true
```

## How It Works

1. The module listens to the PM2 event bus
2. When an event occurs for a monitored process, it checks if there's a per-process webhook configured
3. If found, it uses the process-specific webhook; otherwise, it falls back to the default `discord_url`
4. If no webhook is configured for a process, the event is silently ignored
5. Messages are buffered and rate-limited to avoid spamming Discord

## Credits

Based on [pm2-discord](https://github.com/FranciscoG/pm2-discord) by Francisco G.

Modified to support per-process webhooks.
