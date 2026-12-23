'use strict';

const mineflayer = require('mineflayer');
const { Movements, pathfinder, goals } = require('mineflayer-pathfinder');
const { GoalBlock } = goals;
const config = require('./settings.json');
const express = require('express');
const http = require('http');
const https = require('https');

const app = express();
const PORT = process.env.PORT || 5000;

let bot = null;
let activeIntervals = [];
let consoleInterface = null;
let reconnectTimeoutId = null;
let connectionTimeoutId = null;
let isReconnecting = false;

let botState = {
  connected: false,
  lastActivity: Date.now(),
  reconnectAttempts: 0,
  startTime: Date.now(),
  errors: [],
  wasThrottled: false,
farming: false,
manualCommandActive: false,
cancelFarming: null
};

function formatUptime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h}h ${m}m ${s}s`;
}

function pushError(entry) {
  botState.errors.push(entry);
  if (botState.errors.length > 100) {
    botState.errors = botState.errors.slice(-50);
  }
}

app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <title>${config.name} Dashboard</title>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>
          @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap');
          :root {
            --bg: #0f172a;
            --container-bg: #111827;
            --card-bg: #1f2937;
            --accent: #2dd4bf;
            --text-main: #f8fafc;
            --text-dim: #94a3b8;
          }
          body {
            font-family: 'Inter', sans-serif;
            background: var(--bg);
            color: var(--text-main);
            display: flex;
            justify-content: center;
            align-items: center;
            min-height: 100vh;
            margin: 0;
          }
          .container {
            background: var(--container-bg);
            padding: 3rem 2rem;
            border-radius: 2rem;
            width: 420px;
            box-shadow: 0 25px 50px -12px rgba(0,0,0,0.5);
            border: 1px solid #1f2937;
            text-align: center;
          }
          h1 { font-size: 1.875rem; font-weight: 700; margin-bottom: 2.5rem; color: #f1f5f9; }
          .card {
            background: var(--card-bg);
            border-radius: 1rem;
            padding: 1.25rem 1.75rem;
            margin-bottom: 1rem;
            text-align: left;
            border-left: 4px solid var(--accent);
            transition: transform 0.2s;
          }
          .card:hover { transform: translateX(5px); }
          .label { font-size: 0.75rem; font-weight: 600; color: var(--text-dim); text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 0.5rem; }
          .value { font-size: 1.25rem; font-weight: 700; color: var(--accent); display: flex; align-items: center; gap: 0.5rem; }
          .dot { width: 12px; height: 12px; border-radius: 50%; background: #4ade80; box-shadow: 0 0 10px #4ade80; display: inline-block; }
          .dot.offline { background: #f87171; box-shadow: 0 0 10px #f87171; }
          .pulse { animation: pulse-animation 2s infinite; }
          @keyframes pulse-animation {
            0% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(74,222,128,0.7); }
            70% { transform: scale(1); box-shadow: 0 0 0 10px rgba(74,222,128,0); }
            100% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(74,222,128,0); }
          }
          .offline.pulse { animation: pulse-offline 2s infinite; }
          @keyframes pulse-offline {
            0% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(248,113,113,0.7); }
            70% { transform: scale(1); box-shadow: 0 0 0 10px rgba(248,113,113,0); }
            100% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(248,113,113,0); }
          }
          .btn {
            display: inline-flex; align-items: center; justify-content: center; gap: 0.75rem;
            background: var(--accent); color: #0f172a; padding: 1rem 2rem; border-radius: 1rem;
            font-weight: 700; text-decoration: none; margin-top: 1.5rem; transition: all 0.2s;
            box-shadow: 0 0 20px rgba(45,212,191,0.4); width: 100%; box-sizing: border-box;
          }
          .btn:hover { transform: translateY(-2px); box-shadow: 0 0 30px rgba(45,212,191,0.6); filter: brightness(1.1); }
          .footer { margin-top: 1.5rem; font-size: 0.8125rem; color: #4b5563; }
        </style>
      </head>
      <body>
        <div class="container">
          <h1>${config.name}</h1>
          <div class="card">
            <div class="label">Status</div>
            <div class="value">
              <span id="status-dot" class="dot pulse"></span>
              <span id="status-text">Connecting...</span>
            </div>
          </div>
          <div class="card">
            <div class="label">Uptime</div>
            <div class="value" id="uptime-text">0h 0m 0s</div>
          </div>
          <div class="card">
            <div class="label">Coordinates</div>
            <div class="value">
              <span id="coords-text">Searching...</span>
            </div>
          </div>
          <div class="card">
            <div class="label">Server</div>
            <div class="value" style="font-size:1.1rem;color:#5eead4;">${config.server.ip}</div>
          </div>
          <a href="/tutorial" class="btn">View Setup Guide</a>
          <div class="footer">Auto-refreshing every 5s</div>
        </div>
        <script>
          const statusText = document.getElementById('status-text');
          const statusDot  = document.getElementById('status-dot');
          const uptimeText = document.getElementById('uptime-text');
          const coordsText = document.getElementById('coords-text');

          function formatUptime(s) {
            const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
            return h + 'h ' + m + 'm ' + sec + 's';
          }

          async function update() {
            try {
              const r = await fetch('/health');
              const data = await r.json();
              if (data.status === 'connected') {
                statusText.innerText = 'Online & Running';
                statusDot.className = 'dot pulse';
              } else {
                statusText.innerText = 'Reconnecting...';
                statusDot.className = 'dot offline pulse';
              }
              uptimeText.innerText = formatUptime(data.uptime);
              if (data.coords) {
                coordsText.innerText = Math.floor(data.coords.x) + ', ' + Math.floor(data.coords.y) + ', ' + Math.floor(data.coords.z);
              } else {
                coordsText.innerText = 'Searching Position...';
              }
            } catch (e) {
              statusText.innerText = 'System Offline';
              statusDot.className = 'dot offline';
            }
          }

          setInterval(update, 5000);
          update();
        </script>
      </body>
    </html>
  `);
});

app.get('/tutorial', (req, res) => {

  res.send(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>${config.name} - Setup Guide</title>
        <style>
          body { font-family: 'Segoe UI', sans-serif; background: #0f172a; color: #cbd5e1; padding: 40px; max-width: 800px; margin: 0 auto; line-height: 1.6; }
          h1, h2 { color: #2dd4bf; }
          h1 { border-bottom: 2px solid #334155; padding-bottom: 10px; }
          .card { background: #1e293b; padding: 25px; border-radius: 12px; margin-bottom: 20px; border: 1px solid #334155; }
          a { color: #38bdf8; text-decoration: none; }
          code { background: #334155; padding: 2px 6px; border-radius: 4px; color: #e2e8f0; font-family: monospace; }
          .btn-home { display: inline-block; margin-bottom: 20px; padding: 8px 16px; background: #334155; color: white; border-radius: 6px; text-decoration: none; }
        </style>
      </head>
      <body>
        <a href="/" class="btn-home">Back to Dashboard</a>
        <h1>Setup Guide</h1>
        <div class="card">
          <h2>Step 1: Configure Your Minecraft Server</h2>
          <ol>
            <li>Go to your server host (Aternos, Minehut, etc.).</li>
            <li>Install <strong>Paper or Bukkit</strong> software.</li>
            <li>Enable <strong>Cracked / Offline mode</strong>.</li>
            <li>Install plugins: <code>ViaVersion</code>, <code>ViaBackwards</code>, <code>ViaRewind</code>.</li>
            <li>In <code>server.properties</code>, set <code>player-idle-timeout=0</code>.</li>
          </ol>
        </div>
        <div class="card">
          <h2>Step 2: Configure the Bot</h2>
          <ol>
            <li>Edit <code>settings.json</code> with your server IP and port.</li>
            <li>Set your bot username and auth password.</li>
            <li>Upload all files to a GitHub repository.</li>
          </ol>
        </div>
        <div class="card">
          <h2>Step 3: Deploy on Railway (Recommended)</h2>
          <ol>
            <li>Go to <a href="https://railway.app" target="_blank">Railway.app</a> and sign in with GitHub.</li>
            <li>Click New Project and select Deploy from GitHub repo.</li>
            <li>Railway will auto-detect Node.js and deploy.</li>
            <li>The bot will start automatically and run 24/7.</li>
          </ol>
        </div>
        <div class="card">
          <h2>Step 4: Keep It Alive (Optional but Recommended)</h2>
          <ol>
            <li>Go to <a href="https://uptimerobot.com" target="_blank">UptimeRobot.com</a> and create a free account.</li>
            <li>Add a new HTTP monitor pointing to your Railway URL + <code>/ping</code>.</li>
            <li>Set check interval to 5 minutes.</li>
            <li>This guarantees the bot never sleeps.</li>
          </ol>
        </div>
        <p style="text-align:center;margin-top:40px;color:#64748b;">${config.name} Dashboard</p>
      </body>
    </html>
  `);
});

app.get('/health', (req, res) => {
  res.json({
    status: botState.connected ? 'connected' : 'disconnected',
    uptime: Math.floor((Date.now() - botState.startTime) / 1000),
    coords: (bot && bot.entity) ? bot.entity.position : null,
    lastActivity: botState.lastActivity,
    reconnectAttempts: botState.reconnectAttempts,
    memoryUsage: process.memoryUsage().heapUsed / 1024 / 1024
  });
});

app.get('/ping', (req, res) => res.send('pong'));

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`[Server] HTTP server started on port ${server.address().port}`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    const fallbackPort = PORT + 1;
    console.log(`[Server] Port ${PORT} in use - trying port ${fallbackPort}`);
    app.listen(fallbackPort, '0.0.0.0', () => {
      console.log(`[Server] HTTP server started on fallback port ${fallbackPort}`);
    });
  } else {
    console.log(`[Server] HTTP server error: ${err.message}`);
  }
});

const SELF_PING_INTERVAL = 10 * 60 * 1000;

function startSelfPing() {
  const hostUrl = process.env.RENDER_EXTERNAL_URL || process.env.RAILWAY_STATIC_URL;
  if (!hostUrl) {
    console.log('[KeepAlive] No host URL env var set - self-ping disabled (running locally)');
    return;
  }
  setInterval(() => {
    const protocol = hostUrl.startsWith('https') ? https : http;

    protocol.get(`${hostUrl}/ping`, (res) => {
      res.resume();
    }).on('error', (err) => {
      console.log(`[KeepAlive] Self-ping failed: ${err.message}`);
    });
  }, SELF_PING_INTERVAL);
  console.log('[KeepAlive] Self-ping started (every 10 min)');
}

startSelfPing();

setInterval(() => {
  const mem = process.memoryUsage();
  const heapMB = (mem.heapUsed / 1024 / 1024).toFixed(2);
  console.log(`[Memory] Heap: ${heapMB} MB`);
}, 5 * 60 * 1000);

function clearBotTimeouts() {
  if (reconnectTimeoutId) { clearTimeout(reconnectTimeoutId); reconnectTimeoutId = null; }
  if (connectionTimeoutId) { clearTimeout(connectionTimeoutId); connectionTimeoutId = null; }
}

let lastDiscordSend = 0;
const DISCORD_RATE_LIMIT_MS = 5000;

function clearAllIntervals() {
  console.log(`[Cleanup] Clearing ${activeIntervals.length} intervals`);
  activeIntervals.forEach(id => clearInterval(id));
  activeIntervals = [];
}

function addInterval(callback, delay) {
  const id = setInterval(callback, delay);
  activeIntervals.push(id);
  return id;
}

function getReconnectDelay() {
  if (botState.wasThrottled) {
    botState.wasThrottled = false;
    const throttleDelay = 60000 + Math.floor(Math.random() * 60000);
    console.log(`[Bot] Throttle detected - extended delay: ${throttleDelay / 1000}s`);
    return throttleDelay;
  }
  const baseDelay = config.utils['auto-reconnect-delay'] || 3000;
  const maxDelay = config.utils['max-reconnect-delay'] || 30000;
  const delay = Math.min(baseDelay * Math.pow(2, botState.reconnectAttempts), maxDelay);
  const jitter = Math.floor(Math.random() * 2000);
  return delay + jitter;
}

function createBot() {
  if (isReconnecting) {
    console.log('[Bot] Already reconnecting, skipping...');
    return;
  }

  if (bot) {
    clearAllIntervals();
    try { bot.removeAllListeners(); bot.end(); } catch (e) {
      console.log('[Cleanup] Error ending previous bot:', e.message);
    }
    bot = null;
  }

  console.log(`[Bot] Connecting to ${config.server.ip}:${config.server.port}`);

  try {
    const botVersion = config.server.version && config.server.version.trim() !== '' ? config.server.version : false;

    const botUsername = process.env.BOT_USERNAME || config['bot-account'].username;
    const botPassword = process.env.BOT_PASSWORD || config['bot-account'].password || undefined;
    const authPassword = process.env.BOT_AUTH_PASSWORD || config.utils['auto-auth']?.password;

    bot = mineflayer.createBot({
      username: botUsername,
      password: botPassword,
      auth: config['bot-account'].type,
      host: config.server.ip,
      port: config.server.port,
      version: botVersion,
      hideErrors: false,
      checkTimeoutInterval: 600000
    });

    bot.loadPlugin(pathfinder);

    clearBotTimeouts();
    connectionTimeoutId = setTimeout(() => {
      if (!botState.connected) {
        console.log('[Bot] Connection timeout - no spawn received');
        try { bot.removeAllListeners(); bot.end(); } catch (e) {  }
        bot = null;
        scheduleReconnect();
      }
    }, 150000);

    let spawnHandled = false;

    bot.once('spawn', () => {
      if (spawnHandled) return;
      spawnHandled = true;

      clearBotTimeouts();
      botState.connected = true;
      botState.lastActivity = Date.now();
      botState.reconnectAttempts = 0;
      isReconnecting = false;

      console.log(`[Bot] Spawned on server (version: ${bot.version})`);

      if (config.discord?.events?.connect) {
        sendDiscordWebhook(`Connected to \`${config.server.ip}\``, 0x4ade80);
      }

      const mcData = require('minecraft-data')(bot.version);
      const defaultMove = new Movements(bot, mcData);
      defaultMove.allowFreeMotion = false;
      defaultMove.canDig = false;
      defaultMove.allow1by1towers = false;
defaultMove.scafoldingBlocks = [];
      defaultMove.liquidCost = 4;
      defaultMove.fallDamageCost = 1000;

      initializeModules(bot, mcData, defaultMove, authPassword);

      setTimeout(() => {
        if (bot && botState.connected && config.server['try-creative']) {
          bot.chat('/gamemode creative');
          console.log('[INFO] Attempted creative mode (requires OP)');
        }
      }, 3000);

      bot.on('messagestr', (message) => {
        if (
          message.includes('commands.gamemode.success.self') ||
          message.includes('Set own game mode to Creative Mode')
        ) {
          console.log('[INFO] Bot is now in Creative Mode.');
        }
      });
    });

    bot.on('kicked', (reason) => {
      const kickReason = typeof reason === 'object' ? JSON.stringify(reason) : reason;
      console.log(`[Bot] Kicked: ${kickReason}`);
      botState.connected = false;
      pushError({ type: 'kicked', reason: kickReason, time: Date.now() });
      clearAllIntervals();

      const reasonStr = String(kickReason).toLowerCase();
      if (reasonStr.includes('throttl') || reasonStr.includes('wait before reconnect') || reasonStr.includes('too fast')) {
        console.log('[Bot] Throttle kick detected');
        botState.wasThrottled = true;
      }

      if (config.discord?.events?.disconnect) {
        sendDiscordWebhook(`Kicked: ${kickReason}`, 0xff0000);
      }

    });

    bot.on('end', (reason) => {
      console.log(`[Bot] Disconnected: ${reason || 'Unknown'}`);
      botState.connected = false;
      clearAllIntervals();
      spawnHandled = false;

      if (config.discord?.events?.disconnect) {
        sendDiscordWebhook(`Disconnected: ${reason || 'Unknown'}`, 0xf87171);
      }

      scheduleReconnect();
    });

    bot.on('error', (err) => {
      console.log(`[Bot] Error: ${err.message}`);
      pushError({ type: 'error', message: err.message, time: Date.now() });

    });

  } catch (err) {
    console.log(`[Bot] Failed to create bot: ${err.message}`);
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  clearBotTimeouts();

  if (config.utils['auto-reconnect'] !== true) {
    console.log('[Bot] Auto-reconnect disabled.');
    return;
  }

  isReconnecting = true;
  botState.reconnectAttempts++;

  const delay = getReconnectDelay();
  console.log(`[Bot] Reconnecting in ${delay / 1000}s (attempt #${botState.reconnectAttempts})`);

  reconnectTimeoutId = setTimeout(() => {
    reconnectTimeoutId = null;
    isReconnecting = false;
    createBot();
  }, delay);
}

function initializeModules(bot, mcData, defaultMove, authPassword) {
    botState.farming = false;
    botState.manualCommandActive = false;
    botState.cancelFarming = null;
  console.log('[Modules] Initializing...');

  if (config.utils['auto-auth']?.enabled && authPassword) {
    let authHandled = false;

    const tryAuth = (type) => {
      if (authHandled || !bot || !botState.connected) return;
      authHandled = true;
      if (type === 'register') {
        bot.chat(`/register ${authPassword} ${authPassword}`);
        console.log('[Auth] Sent /register');
      } else {
        bot.chat(`/login ${authPassword}`);
        console.log('[Auth] Sent /login');
      }
    };

    bot.on('messagestr', (message) => {
      if (authHandled) return;
      const msg = message.toLowerCase();
      if (msg.includes('/register') || msg.includes('register ') || msg.includes('지정된 비밀번호')) {
        tryAuth('register');
      } else if (msg.includes('/login') || msg.includes('login ') || msg.includes('로그인')) {
        tryAuth('login');
      }
    });

    setTimeout(() => {
      if (!authHandled && bot && botState.connected) {
        console.log('[Auth] No prompt after 10s, sending /login as failsafe');
        bot.chat(`/login ${authPassword}`);
        authHandled = true;
      }
    }, 10000);
  }

  if (config.utils['chat-messages']?.enabled) {
    const messages = config.utils['chat-messages'].messages;
    if (config.utils['chat-messages'].repeat) {
      let i = 0;
      addInterval(() => {
        if (bot && botState.connected) {
          bot.chat(messages[i]);
          botState.lastActivity = Date.now();
          i = (i + 1) % messages.length;
        }
      }, config.utils['chat-messages']['repeat-delay'] * 1000);
    } else {
      messages.forEach((msg, idx) => {
        setTimeout(() => { if (bot && botState.connected) bot.chat(msg); }, idx * 1000);
      });
    }
  }

  if (config.position?.enabled && !(config.movement?.['circle-walk']?.enabled)) {
    bot.pathfinder.setMovements(defaultMove);
    bot.pathfinder.setGoal(new GoalBlock(config.position.x, config.position.y, config.position.z));
    console.log('[Position] Navigating to configured position...');
  }


if (config.utils['anti-afk']?.enabled) {

    addInterval(() => {
      if (botState.farming || botState.manualCommandActive) return;
      if (!bot || !botState.connected) return;
      try { bot.swingArm(); } catch (e) {}
    }, 10000 + Math.floor(Math.random() * 50000));

    addInterval(() => {
      if (botState.farming || botState.manualCommandActive) return;
      if (!bot || !botState.connected) return;
      try { bot.setQuickBarSlot(Math.floor(Math.random() * 9)); } catch (e) {}
    }, 30000 + Math.floor(Math.random() * 90000));

    addInterval(() => {
      if (botState.farming || botState.manualCommandActive) return;
      if (!bot || !botState.connected || typeof bot.setControlState !== 'function') return;

      if (Math.random() > 0.9) {
        let count = 2 + Math.floor(Math.random() * 4);

        const doTeabag = () => {
          if (botState.farming || botState.manualCommandActive) return;
          if (count <= 0 || !bot || typeof bot.setControlState !== 'function') return;

          try {
            bot.setControlState('sneak', true);

            setTimeout(() => {
              if (!botState.farming && !botState.manualCommandActive && bot && typeof bot.setControlState === 'function') {
                bot.setControlState('sneak', false);
              }

              count--;
              setTimeout(doTeabag, 150);
            }, 150);
          } catch (e) {}
        };

        doTeabag();
      }
    }, 120000 + Math.floor(Math.random() * 180000));

    if (!(config.movement?.['circle-walk']?.enabled)) {
      addInterval(() => {
        if (botState.farming || botState.manualCommandActive) return;
        if (!bot || !botState.connected || typeof bot.setControlState !== 'function') return;

        try {
          bot.look(Math.random() * Math.PI * 2, 0, true);
          bot.setControlState('forward', true);

          setTimeout(() => {
            if (!botState.farming && !botState.manualCommandActive && bot && typeof bot.setControlState === 'function') {
              bot.setControlState('forward', false);
            }
          }, 500 + Math.floor(Math.random() * 1500));

          botState.lastActivity = Date.now();
        } catch (e) {
          console.log('[AntiAFK] Walk error:', e.message);
        }
      }, 120000 + Math.floor(Math.random() * 360000));
    }

    if (config.utils['anti-afk'].sneak) {
      try {
        if (typeof bot.setControlState === 'function') {
          bot.setControlState('sneak', true);
        }
      } catch (e) {}
    }
}

  if (config.movement?.enabled !== false) {
    if (config.movement?.['circle-walk']?.enabled) {
      startCircleWalk(bot, defaultMove);
    }

    if (config.movement?.['random-jump']?.enabled && !(config.movement?.['circle-walk']?.enabled)) {
      startRandomJump(bot);
    }
    if (config.movement?.['look-around']?.enabled) {
      startLookAround(bot);
    }
  }

  if (config.modules.avoidMobs && !config.modules.combat) {
    avoidMobs(bot);
  }
  if (config.modules.combat) {
    combatModule(bot, mcData);
  }
  if (config.modules.beds) {
    bedModule(bot, mcData);
  }
if (config.modules.chat) {
  chatModule(bot, defaultMove);
}

if (config.modules.farming) {
  farmModule(bot, defaultMove);
}

  if (config.utils['chat-log']) {
    bot.on('chat', (username, message) => {
      if (username !== bot.username) {
        console.log(`[Chat] <${username}> ${message}`);
      }
    });
  }

  if (config.modules['console-commands']) {
    const readline = require('readline');
if (consoleInterface) {
    consoleInterface.close();
}

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false
});

consoleInterface = rl;

bot.once('end', () => {
    rl.close();

    if (consoleInterface === rl) {
        consoleInterface = null;
    }
});
    rl.on('line', (line) => {
      if (!bot || !botState.connected) { console.log('[Console] Bot not connected'); return; }
      const trimmed = line.trim();
      if (trimmed.startsWith('say ')) {
        bot.chat(trimmed.slice(4));
      } else if (trimmed.startsWith('cmd ')) {
        bot.chat('/' + trimmed.slice(4));
      } else if (trimmed === 'status') {
        console.log(`Connected: ${botState.connected}, Uptime: ${formatUptime(Math.floor((Date.now() - botState.startTime) / 1000))}`);
      } else {
        bot.chat(trimmed);
      }
    });
  }

  console.log('[Modules] All modules initialized.');
}

function startCircleWalk(bot, defaultMove) {
  const radius = config.movement['circle-walk'].radius;
  let angle = 0;
  let lastPathTime = 0;

addInterval(() => {
    if (botState.farming || botState.manualCommandActive) return;
    if (!bot || !botState.connected) return;
    const now = Date.now();
    if (now - lastPathTime < 2000) return;
    lastPathTime = now;
    try {
      const x = bot.entity.position.x + Math.cos(angle) * radius;
      const z = bot.entity.position.z + Math.sin(angle) * radius;
      bot.pathfinder.setMovements(defaultMove);
      bot.pathfinder.setGoal(new GoalBlock(Math.floor(x), Math.floor(bot.entity.position.y), Math.floor(z)));

      angle = (angle + Math.PI / 4) % (Math.PI * 2);
      botState.lastActivity = Date.now();
    } catch (e) {
      console.log('[CircleWalk] Error:', e.message);
    }
  }, config.movement['circle-walk'].speed);
}

function startRandomJump(bot) {
addInterval(() => {
    if (botState.farming || botState.manualCommandActive) return;
    if (!bot || !botState.connected || typeof bot.setControlState !== 'function') return;
    try {
      bot.setControlState('jump', true);
      setTimeout(() => {
        if (bot && typeof bot.setControlState === 'function') bot.setControlState('jump', false);
      }, 300);
      botState.lastActivity = Date.now();
    } catch (e) {
      console.log('[RandomJump] Error:', e.message);
    }
  }, config.movement['random-jump'].interval);
}

function startLookAround(bot) {
addInterval(() => {
    if (botState.farming || botState.manualCommandActive) return;
    if (!bot || !botState.connected) return;
    try {
      const yaw = (Math.random() * Math.PI * 2) - Math.PI;
      const pitch = (Math.random() * Math.PI / 2) - Math.PI / 4;
      bot.look(yaw, pitch, false);
      botState.lastActivity = Date.now();
    } catch (e) {
      console.log('[LookAround] Error:', e.message);
    }
  }, config.movement['look-around'].interval);
}

function avoidMobs(bot) {
  const safeDistance = 5;
  addInterval(() => {
    if (!bot || !botState.connected || typeof bot.setControlState !== 'function') return;
    try {
      const entities = Object.values(bot.entities).filter(e =>
        e.type === 'mob' || (e.type === 'player' && e.username !== bot.username)
      );
      for (const e of entities) {
        if (!e.position) continue;
        if (bot.entity.position.distanceTo(e.position) < safeDistance) {
          bot.setControlState('back', true);
          setTimeout(() => {
            if (bot && typeof bot.setControlState === 'function') bot.setControlState('back', false);
          }, 500);
          break;
        }
      }
    } catch (e) {
      console.log('[AvoidMobs] Error:', e.message);
    }
  }, 2000);
}


function combatModule(bot, mcData) {
    const DETECTION_RANGE = 8;
    const ATTACK_RANGE = 3.2;

    const HOSTILE_MOBS = new Set([
        'zombie',
        'zombie_villager',
        'husk',
        'drowned',
        'skeleton',
        'stray',
        'bogged',
        'wither_skeleton',
        'creeper',
        'spider',
        'cave_spider',
        'silverfish',
        'endermite',
        'slime',
        'magma_cube',
        'witch',
        'phantom',
        'blaze',
        'ghast',
        'guardian',
        'elder_guardian',
        'pillager',
        'vindicator',
        'evoker',
        'ravager',
        'vex',
        'shulker',
        'hoglin',
        'zoglin',
        'piglin_brute',
        'warden',
        'breeze'
    ]);

    let lastAttackTime = 0;
    let lastLookTime = 0;
    let lastDetectedId = null;
    let attackInProgress = false;
    let backingAway = false;
    let eating = false;

    bot.on('physicsTick', () => {
      // Automatic swimming safeguard
if (botState.connected && bot.entity && bot.health > 0) {
    if (bot.entity.isInWater) {
        bot.swimAssistActive = true;
        bot.setControlState('sneak', false);
        bot.setControlState('jump', true);

    } else if (bot.swimAssistActive) {
        bot.swimAssistActive = false;

        if (!bot.pathfinder?.isMoving?.()) {
            bot.setControlState('jump', false);
        }
    }
}
if (
    !bot ||
    !botState.connected ||
    bot.health <= 0 ||
    !config.combat?.['attack-mobs'] ||
    !bot.entity?.position
) return;

        try {
           const protectedPlayer = botState.manualCommandActive && bot.defendPlayer
    ? bot.players[bot.defendPlayer]?.entity
    : null;

const protectNearby = protectedPlayer?.position &&
    bot.entity.position.distanceTo(protectedPlayer.position) <= 12;

const observedHostiles = Object.values(bot.entities)
    .filter(entity =>
        ['mob', 'hostile'].includes(entity.type) &&
        HOSTILE_MOBS.has(entity.name) &&
        entity.position
    )
    .map(entity => ({
        entity,
        distance: bot.entity.position.distanceTo(entity.position),
        playerDistance: protectNearby
            ? protectedPlayer.position.distanceTo(entity.position)
            : Infinity
    }))
    .filter(mob =>
        mob.distance <= 16 ||
        mob.playerDistance <= 16
    );
const nearestObserved = observedHostiles.reduce(
    (closest, mob) =>
        !closest ||
        Math.min(mob.distance, mob.playerDistance) <
        Math.min(closest.distance, closest.playerDistance)
            ? mob
            : closest,
    null
);

bot.hostileAwareness = nearestObserved
    ? {
        name: nearestObserved.entity.name,
        distance: nearestObserved.distance,
        playerDistance: nearestObserved.playerDistance,
        count: observedHostiles.length
    }
    : null;

const hostileMobs = observedHostiles
    .filter(mob =>
    mob.distance <= DETECTION_RANGE ||
    (
        mob.entity.name !== 'creeper' &&
            mob.entity.name !== 'creeper' &&
            mob.playerDistance <= DETECTION_RANGE &&
            mob.distance <= 16
        )
    )
    .sort((a, b) =>
        Number(b.distance <= ATTACK_RANGE) -
        Number(a.distance <= ATTACK_RANGE) ||
        Number(b.playerDistance <= DETECTION_RANGE) -
        Number(a.playerDistance <= DETECTION_RANGE) ||
        a.distance - b.distance
    );

            const threat = hostileMobs[0];
bot.farmCombatActive =
    Boolean(threat) || attackInProgress || backingAway;
            // Automatic shield blocking
            const offHandItem = bot.inventory.slots[
                bot.getEquipmentDestSlot('off-hand')
            ];

            const nearbyCreeper = hostileMobs.some(
                mob => mob.entity.name === 'creeper'
            );
// Bodyguard movement
if (
    bot.defendPlayer &&
    botState.manualCommandActive &&
    !bot.farmRetreating
) {
    let mode = 'follow';
    let target = protectedPlayer;

    if (
        !protectedPlayer?.position ||
        nearbyCreeper ||
        eating
    ) {
        mode = 'wait';
        target = null;

    } else if (
        threat &&
        threat.entity.name !== 'creeper' &&
        threat.playerDistance <= DETECTION_RANGE &&
        protectNearby &&
        bot.health > 8 &&
        bot.food > 5
    ) {
        mode = 'attack';
        target = threat.entity;
    }

    const previous = bot.defendMovement;

    if (
        !previous ||
        previous.mode !== mode ||
        previous.target !== target
    ) {
        if (mode === 'wait') {
            bot.pathfinder.setGoal(null);
            bot.clearControlStates();
        } else {
            bot.pathfinder.setGoal(
                new goals.GoalFollow(target, 2), true
            );
        }

        bot.defendMovement = { mode, target };
    }
}
            const shouldRaiseShield = Boolean(
                threat &&
                offHandItem?.name === 'shield' &&
                !bot.isSleeping &&
                !botState.manualCommandActive &&
!eating &&
!bot.farmChestBusy &&
!bot.farmCraftBusy &&
!bot.farmHarvestBusy &&
!bot.farmRetreating &&
                !(bot.health <= 8 && !botState.manualCommandActive) &&
                !nearbyCreeper &&
                !backingAway &&
                !attackInProgress &&
                (
                    threat.distance > ATTACK_RANGE ||
                    Date.now() - lastAttackTime < (bot.lastDefenseAttackDelay || 620)
                )
            );

            if (shouldRaiseShield && !bot.shieldRaised) {
                bot.activateItem(true);
                bot.shieldRaised = true;

            } else if (!shouldRaiseShield && bot.shieldRaised) {
                bot.deactivateItem();
                bot.shieldRaised = false;
            }


            // Emergency retreat when health is low.
            if (bot.farmRetreating) return;

            if (
                threat &&
                bot.health <= 8 &&
                !botState.manualCommandActive
            ) {
                if (
                    eating ||
                    Date.now() - (bot.lastRetreatTime || 0) < 3000
                ) return;

                if (
                    botState.farming &&
                    typeof botState.cancelFarming === 'function'
                ) {
                    botState.cancelFarming();
                }

                bot.farmRetreating = true;
                backingAway = true;
                botState.farming = true;
                bot.lastRetreatTime = Date.now();

                console.log(
                    '[Defense] Low health. Emergency retreat.'
                );

                (async () => {
                    if (!bot.retreatMovements) {
                        const retreatMove = new Movements(bot, mcData);

                        retreatMove.canDig = false;
                      retreatMove.scafoldingBlocks = [];
                        retreatMove.allow1by1towers = false;
                        retreatMove.allowParkour = false;
                        retreatMove.allowFreeMotion = false;
                        retreatMove.liquidCost = 1000;
                        retreatMove.fallDamageCost = 1000;

                        bot.retreatMovements = retreatMove;
                    }

                    bot.clearControlStates();

                    bot.pathfinder.setMovements(
                        bot.retreatMovements
                    );

                    const p = threat.entity.position;

const retreatGoal = new goals.GoalInvert(
    new goals.GoalNear(
        Math.floor(p.x),
        Math.floor(p.y),
        Math.floor(p.z),
        10
    )
);

let retreatTimer;

try {
    await Promise.race([
        bot.pathfinder.goto(retreatGoal),
        new Promise((resolve, reject) => {
            retreatTimer = setTimeout(() => {
                reject(new Error('Retreat navigation timed out'));
            }, 30000);
        })
    ]);
} finally {
    clearTimeout(retreatTimer);

    if (
        botState.connected &&
        bot.pathfinder.goal === retreatGoal
    ) {
        bot.pathfinder.setGoal(null);
    }
}

                    console.log('[Defense] Retreat completed.');

                })().catch(err => {
                    console.log(
                        '[Defense] Retreat interrupted:',
                        err.message
                    );

                }).finally(() => {
                    bot.farmRetreating = false;
                    backingAway = false;
                    botState.farming = false;
                    bot.lastRetreatTime = Date.now();
                });

                return;
            }


if (!threat) {
    lastDetectedId = null;

    if (backingAway) {
        bot.setControlState('back', false);
        backingAway = false;
    }

    bot.checkPatrolInterrupt?.();

    return;
}

if (
    botState.farming &&
    typeof botState.cancelFarming === 'function'
) {
    botState.cancelFarming();
    console.log('[Farming] Paused for self-defense.');
}

const enemy = threat.entity;
            const distance = threat.distance;
            const now = Date.now();

            if (lastDetectedId !== enemy.id) {
                console.log(
                    `[Defense] Hostile ${enemy.name} detected at ${distance.toFixed(1)} blocks!`
                );

                lastDetectedId = enemy.id;
            }

            // Creepers: maintain distance to avoid explosions.
            const creeper = hostileMobs.find(
                mob => mob.entity.name === 'creeper'
            );

            if (creeper) {
                if (!backingAway) {
                    bot.setControlState('back', true);
                    backingAway = true;
                    console.log('[Defense] Creeper detected! Moving backward.');
                }
                return;
            }

            if (backingAway) {
                bot.setControlState('back', false);
                backingAway = false;
            }

            // Detect and face enemies outside melee range.
            if (distance > ATTACK_RANGE) {
                if (now - lastLookTime >= 1000) {
                    lastLookTime = now;

                    bot.lookAt(
                        enemy.position.offset(0, 1, 0)
                    ).catch(err => {
                        console.log('[Defense] Look error:', err.message);
                    });
                }

                return;
            }


// Attack when close enough.
if (
    attackInProgress ||
    eating ||
    bot.farmChestBusy ||
    bot.farmCraftBusy ||
    bot.farmHarvestBusy ||
    now - lastAttackTime < (bot.lastDefenseAttackDelay || 620)
) return;

            attackInProgress = true;

            (async () => {

const defenseToolRank = {
    golden: 1,
    wooden: 2,
    stone: 3,
    iron: 4,
    diamond: 5,
    netherite: 6
};

const bestWeapon = bot.inventory.items()
    .filter(item => /_(sword|axe)$/.test(item.name))
    .sort((a, b) =>
        Number(b.name.endsWith('_sword')) -
        Number(a.name.endsWith('_sword')) ||
        (defenseToolRank[b.name.split('_')[0]] || 0) -
        (defenseToolRank[a.name.split('_')[0]] || 0) ||
        (b.durabilityUsed || 0) -
        (a.durabilityUsed || 0)
    )[0];

if (
    bestWeapon &&
    (
        bot.heldItem?.name !== bestWeapon.name ||
        bot.heldItem?.slot !== bestWeapon.slot
    )
) {
    await bot.equip(bestWeapon, 'hand');

    console.log('[Defense] Equipped ' + bestWeapon.name);
}

                if (
                    !botState.connected ||
                    eating ||
                    backingAway
                ) return;

                const target = bot.entities[enemy.id];

                if (!target || !target.position) return;

                await bot.lookAt(
                    target.position.offset(0, 1, 0)
                );

                if (
                    !botState.connected ||
                    eating ||
                    backingAway
                ) return;

                const currentEnemy = bot.entities[enemy.id];

                if (
currentEnemy &&
['mob', 'hostile'].includes(currentEnemy.type) &&
HOSTILE_MOBS.has(currentEnemy.name) &&
currentEnemy.name !== 'creeper' &&
currentEnemy.position &&
                    bot.entity.position.distanceTo(
                        currentEnemy.position
                    ) <= ATTACK_RANGE + 0.3
                ) {
                  bot.lastDefenseAttackDelay =
    /_axe$/.test(bot.heldItem?.name || '') ? 1250 : 620;
                    bot.attack(currentEnemy);
                    lastAttackTime = Date.now();

                    console.log(
                        '[Defense] Attacking ' + enemy.name + '!'
                    );
                }

            })().catch(err => {
                console.log(
                    '[Defense] Attack error:',
                    err.message
                );
            }).finally(() => {
                attackInProgress = false;
            });


        } catch (err) {
            console.log('[Defense] Error:', err.message);
        }
    });

    // Automatic eating when hungry.
bot.on('health', () => {
if (bot.health >= 12 || bot.health === 0) {
    bot.lowHealthAlertSent = false;
}

if (
    botState.connected &&
    bot.entity?.position &&
    bot.health > 0 &&
    bot.health <= 8 &&
    !bot.lowHealthAlertSent &&
    Date.now() - (bot.lastLowHealthAlert || 0) >= 30000
) {
    bot.lowHealthAlertSent = true;
    bot.lastLowHealthAlert = Date.now();

    const p = bot.entity.position;

    bot.chat(
        `I'm dying! Help! Coordinates: X ${Math.floor(p.x)} Y ${Math.floor(p.y)} Z ${Math.floor(p.z)}`
    );
}
});

addInterval(() => {
    if (
        !bot ||
        !botState.connected ||
        !config.combat?.['auto-eat'] ||
        eating ||
attackInProgress ||
bot.farmChestBusy ||
      bot.farmCraftBusy ||
      bot.farmHarvestBusy ||
bot.farmRetreating ||
        bot.isSleeping ||
        bot.health <= 0 ||
        !Number.isFinite(bot.food) ||
        bot.food >= 18
    ) return;
// Smart food selection
const edibleFoods = new Set([
    'bread', 'apple', 'golden_carrot',
    'carrot', 'potato', 'baked_potato', 'beetroot',
    'cooked_beef', 'cooked_porkchop', 'cooked_chicken',
    'cooked_mutton', 'cooked_rabbit', 'cooked_cod',
    'cooked_salmon', 'beef', 'porkchop', 'mutton',
    'rabbit', 'cod', 'salmon', 'tropical_fish',
    'melon_slice', 'pumpkin_pie', 'cookie',
    'sweet_berries', 'glow_berries', 'dried_kelp',
    'mushroom_stew', 'rabbit_stew', 'beetroot_soup',
    'honey_bottle'
]);

let food = null;
let bestFoodScore = -1;

const missingHunger = Math.max(0, 20 - bot.food);

for (const item of bot.inventory.items()) {
    if (!edibleFoods.has(item.name)) continue;

    const foodData = mcData.foodsByName?.[item.name];

    const validData = foodData?.name === item.name;

    const foodPoints =
        validData &&
        Number.isFinite(foodData.foodPoints) &&
        foodData.foodPoints > 0
            ? foodData.foodPoints
            : 1;

    const saturation =
        validData && Number.isFinite(foodData.saturation)
            ? foodData.saturation
            : 0;

    const score =
        Math.min(foodPoints, missingHunger) + saturation;

    if (score > bestFoodScore) {
        food = item;
        bestFoodScore = score;
    }
}
if (!food) return;

console.log('[Food] Selected ' + food.name);

if (bot.shieldRaised) {
    bot.deactivateItem();
    bot.shieldRaised = false;
}

eating = true;
bot.farmAutoEating = true;

if (
    botState.farming &&
    typeof botState.cancelFarming === 'function'
) {
    botState.cancelFarming();
}

        bot.equip(food, 'hand')
            .then(() => {
                if (bot && botState.connected) return bot.consume();
            })
            .catch(err => {
                console.log('[Defense] Auto-eat error:', err.message);
            })
.finally(() => {
    eating = false;
    bot.farmAutoEating = false;
});
    }, 2000);

    console.log('[Defense] Automatic hostile detection enabled (8 blocks).');
}


function bedModule(bot, mcData) {
  let isTryingToSleep = false;

  addInterval(async () => {
    if (!bot || !botState.connected || !config.beds['place-night']) return;

    try {
      const isNight = bot.time.timeOfDay >= 12500 && bot.time.timeOfDay <= 23500;
      if (isNight && !isTryingToSleep) {
        const bedBlock = bot.findBlock({
          matching: block => block.name.includes('bed'),
          maxDistance: 8
        });
        if (bedBlock) {
          isTryingToSleep = true;
          try {
            await bot.sleep(bedBlock);
            console.log('[Bed] Sleeping...');
          } catch (e) {

          } finally {
            isTryingToSleep = false;
          }
        }
      }
    } catch (e) {
      isTryingToSleep = false;
      console.log('[Bed] Error:', e.message);
    }
  }, 10000);
}

function farmModule(bot, defaultMove) {
  const resourceMove = new Movements(bot);

resourceMove.canDig = false;
resourceMove.allow1by1towers = false;
resourceMove.allowParkour = false;
resourceMove.allowFreeMotion = false;
resourceMove.allowSprinting = false;
resourceMove.scafoldingBlocks = [];
resourceMove.maxDropDown = 2;
resourceMove.infiniteLiquidDropdownDistance = false;
resourceMove.liquidCost = 1000;

resourceMove.exclusionAreasStep.push(block => {
    if (!block) return 100;

    return (
        resourceMove.liquids.has(block.type) ||
        block.getProperties?.()?.waterlogged === true
    ) ? 100 : 0;
});
  const FOOD_ANIMALS = new Set([
    'cow', 'pig', 'sheep', 'chicken'
]);

function isHuntableAnimal(animal) {
    if (
        !animal?.position ||
        !FOOD_ANIMALS.has(animal.name) ||
        animal.isValid === false ||
        bot.health <= 10
    ) return false;

    const keys = bot.registry.entitiesByName[animal.name]?.metadataKeys;

    if (!keys || !animal.metadata) return false;

    const baby = keys.indexOf('baby');
    const customName = keys.indexOf('custom_name');

    if (
        baby < 0 ||
        customName < 0 ||
        animal.metadata[baby] ||
        animal.metadata[customName]
    ) return false;

const dimension = String(bot.game?.dimension)
    .replace(/^minecraft:/, '');

const remote = bot.remoteSurvivalHome?.dimension === dimension;

const home = remote
    ? bot.remoteSurvivalHome
    : config.home;

const hx = Number(home?.x);
const hz = Number(home?.z);

if (
    !home?.enabled ||
    ![hx, hz].every(Number.isFinite) ||
    dimension !==
    String(home.dimension || 'overworld').replace(/^minecraft:/, '')
) return false;

const p = animal.position;
const fromHome = Math.hypot(p.x - hx, p.z - hz);

const minimum = remote ? 0 : 100;
const maximum =
    remote && !['food', 'scheduled'].includes(bot.resourceExpedition)
        ? 100
        : 300;
if (
    fromHome < minimum ||
    fromHome >= maximum ||
    bot.entity.position.distanceTo(p) > 16
) return false;

    const wet = block =>
        !block ||
        resourceMove.liquids.has(block.type) ||
        block.getProperties?.()?.waterlogged === true;

    if (
        wet(bot.blockAt(p)) ||
        wet(bot.blockAt(p.offset(0, -0.5, 0)))
    ) return false;

    const nearbyFence = bot.findBlock({
        point: p,
        matching: block =>
            /(_fence|_fence_gate|_wall)$/.test(block.name),
        maxDistance: 5
    });

    return !nearbyFence;
}
  function findHarvestableTree() {
    const home = config.home;
    const hx = Number(home?.x);
    const hz = Number(home?.z);

    if (
        !home?.enabled ||
        ![hx, hz].every(Number.isFinite) ||
        String(bot.game?.dimension).replace(/^minecraft:/, '') !==
        String(home.dimension || 'overworld').replace(/^minecraft:/, '')
    ) return null;

    const treePattern = /^(oak|birch|spruce|jungle)_log$/;

    const positions = bot.findBlocks({
        matching: block => treePattern.test(block.name),
        maxDistance: 12,
        count: 32
    });

    const soilNames = new Set([
        'grass_block', 'dirt', 'coarse_dirt', 'podzol'
    ]);

    for (const position of positions) {
        const distance = Math.hypot(
            position.x - hx, position.z - hz
        );

        if (distance < 100 || distance >= 300) continue;

        const base = bot.blockAt(position);
        const soil = bot.blockAt(position.offset(0, -1, 0));

        if (
            !treePattern.test(base?.name || '') ||
            !soilNames.has(soil?.name)
        ) continue;

        const logs = [];

        for (let height = 0; height < 6; height++) {
            const block = bot.blockAt(position.offset(0, height, 0));

            if (block?.name !== base.name) break;

            if (block.getProperties?.()?.axis !== 'y') {
                logs.length = 0;
                break;
            }

            logs.push(block.position.clone());
        }

        if (
            logs.length < 3 ||
            bot.blockAt(position.offset(0, logs.length, 0))
                ?.name === base.name
        ) continue;

        let branched = false;

        for (const p of logs) {
            for (let dx = -1; dx <= 1; dx++) {
                for (let dz = -1; dz <= 1; dz++) {
                    if (dx === 0 && dz === 0) continue;

                    const side = bot.blockAt(p.offset(dx, 0, dz));

                    if (!side || /_log$/.test(side.name)) {
                        branched = true;
                    }
                }
            }
        }

        if (branched) continue;

        const leafName = base.name.replace(/_log$/, '_leaves');
        const top = logs[logs.length - 1];

        const leaves = [
            top.offset(1, 0, 0),
            top.offset(-1, 0, 0),
            top.offset(0, 0, 1),
            top.offset(0, 0, -1),
            top.offset(0, 1, 0)
        ].filter(p => {
            const leaf = bot.blockAt(p);

            return leaf?.name === leafName &&
                leaf.getProperties?.()?.persistent === false;
        });

        if (leaves.length < 3) continue;

        const structure = bot.findBlock({
            point: position,
            matching: block =>
                /_(planks|fence|fence_gate|door|stairs|slab|wall)$/.test(block.name) ||
                /chest|glass|crafting_table|furnace|torch/.test(block.name),
            maxDistance: 5
        });

        if (structure) continue;

        return {
            base: position.clone(),
            name: base.name,
            logs
        };
    }

    return null;
}
    const CROP_RULES = {
        wheat: { maxAge: 7, seed: 'wheat_seeds', support: 'farmland' },
        carrots: { maxAge: 7, seed: 'carrot', support: 'farmland' },
        potatoes: { maxAge: 7, seed: 'potato', support: 'farmland' },
        beetroots: { maxAge: 3, seed: 'beetroot_seeds', support: 'farmland' },
        nether_wart: { maxAge: 3, seed: 'nether_wart', support: 'soul_sand' }
    };
const COLLECTABLE_FOOD = new Set([
    'bread', 'apple', 'golden_carrot',
    'carrot', 'potato', 'baked_potato', 'beetroot',
    'cooked_beef', 'cooked_porkchop', 'cooked_chicken',
    'cooked_mutton', 'cooked_rabbit', 'cooked_cod',
    'cooked_salmon', 'beef', 'porkchop', 'mutton',
    'rabbit', 'cod', 'salmon', 'tropical_fish',
    'melon_slice', 'pumpkin_pie', 'cookie',
    'sweet_berries', 'glow_berries', 'dried_kelp',
    'mushroom_stew', 'rabbit_stew', 'beetroot_soup',
    'honey_bottle'
]);
  const RESOURCE_TARGETS = {
    wheat_seeds: 64,
wheat: 32,
carrot: 32,
potato: 32,
beetroot: 32,
beetroot_seeds: 32,
nether_wart: 32,
    oak_log: 8,
    spruce_log: 8,
    birch_log: 8,
    oak_planks: 8,
    spruce_planks: 8,
    birch_planks: 8,
    cobblestone: 16,
    coal: 8,
    charcoal: 8,
    stick: 8
};
    const FARM_ITEMS = new Set([
        'wheat',
        'wheat_seeds',
        'carrot',
        'potato',
        'beetroot',
        'beetroot_seeds',
        'nether_wart'
    ]);

const REPLANT_RESERVE = {
    wheat: 9,
    wheat_seeds: 16,
    carrot: 24,
    potato: 24,
    beetroot: 16,
    beetroot_seeds: 8,
nether_wart: 8
};

const EXTRA_STORAGE_RESERVE = {
      stone_bricks: 0,
    granite: 0,
    polished_deepslate_wall: 0,
      // Incidental materials: store, never discard
    phantom_membrane: 0,
    lead: 0,
    egg: 0,
    poisonous_potato: 0,
    sugar_cane: 0,
    rotten_flesh: 0,
    wildflowers: 0,
    // Food
// Food
bread: 32,
apple: 16,
golden_carrot: 32,
baked_potato: 32,
cooked_beef: 32,
cooked_porkchop: 32,
cooked_chicken: 32,
cooked_mutton: 32,
cooked_rabbit: 32,
cooked_cod: 32,
cooked_salmon: 32,

    // Building blocks
    dirt: 16,
    cobblestone: 32,
    stone: 16,
    cobbled_deepslate: 16,
    sand: 16,
    gravel: 16,
    netherrack: 16,
    glass: 16,

    // Crafting materials
    stick: 16,
    coal: 16,
    charcoal: 16,
    oak_log: 16,
    spruce_log: 16,
    birch_log: 16,
    oak_planks: 16,
    spruce_planks: 16,
    birch_planks: 16,
    iron_ingot: 8,
    copper_ingot: 8,
    string: 8,
    leather: 8,
    bone: 8,
    feather: 8,
    flint: 8
};
// Additional dropped wood and useful materials
for (const wood of [
    'jungle', 'acacia', 'dark_oak',
    'mangrove', 'cherry', 'pale_oak'
]) {
    RESOURCE_TARGETS[wood + '_log'] = 8;
    RESOURCE_TARGETS[wood + '_planks'] = 8;

    EXTRA_STORAGE_RESERVE[wood + '_log'] = 16;
    EXTRA_STORAGE_RESERVE[wood + '_planks'] = 16;
}

RESOURCE_TARGETS.bamboo_planks = 8;
EXTRA_STORAGE_RESERVE.bamboo_planks = 16;
// Additional useful dropped survival supplies
RESOURCE_TARGETS.crafting_table = 1;
RESOURCE_TARGETS.torch = 8;
EXTRA_STORAGE_RESERVE.crafting_table = 1;
EXTRA_STORAGE_RESERVE.torch = 8;

for (const wood of [
    'oak', 'spruce', 'birch', 'jungle', 'acacia',
    'dark_oak', 'mangrove', 'cherry', 'pale_oak'
]) {
    const name = 'stripped_' + wood + '_log';

    RESOURCE_TARGETS[name] = 8;
    EXTRA_STORAGE_RESERVE[name] = 8;
}
for (const material of [
    'cobbled_deepslate', 'iron_ingot', 'copper_ingot',
    'string', 'leather', 'bone', 'feather', 'flint'
]) {
    RESOURCE_TARGETS[material] = EXTRA_STORAGE_RESERVE[material];
}
for (const [name, reserve] of Object.entries(EXTRA_STORAGE_RESERVE)) {
    FARM_ITEMS.add(name);
REPLANT_RESERVE[name] = reserve;
}

    const HOSTILE_MOBS = new Set([
        'zombie', 'zombie_villager', 'husk', 'drowned',
        'skeleton', 'stray', 'bogged', 'wither_skeleton',
        'creeper', 'spider', 'cave_spider', 'silverfish',
        'endermite', 'slime', 'magma_cube', 'witch',
        'phantom', 'blaze', 'ghast', 'guardian',
        'elder_guardian', 'pillager', 'vindicator',
        'evoker', 'ravager', 'vex', 'shulker',
        'hoglin', 'zoglin', 'piglin_brute', 'warden', 'breeze'
    ]);

    let running = false;
    let runId = 0;
    let chestWindow = null;
    let lastNoChestNotice = 0;

    const wait = ms =>
        new Promise(resolve => setTimeout(resolve, ms));

function assertCurrent(id) {
    if (
        id !== runId ||
        !botState.connected ||
        bot.health <= 0 ||
        !bot.entity?.position ||
        botState.manualCommandActive ||
        bot.farmCombatActive ||
        bot.farmRetreating ||
        bot.farmAutoEating ||
        hostileNearby()
    ) {
        throw new Error('FARM_CANCELLED');
    }
}
async function gotoFarmGoal(goal, id, timeoutMs = 30000) {
    assertCurrent(id);

    let timer = null;

    try {
        const timeout = new Promise((resolve, reject) => {
            timer = setTimeout(() => {
                reject(new Error('Navigation timed out'));

                if (id === runId && botState.connected) {
                    try {
                        bot.pathfinder.setGoal(null);
                    } catch (err) {}
                }
            }, timeoutMs);
        });

        await Promise.race([
            bot.pathfinder.goto(goal),
            timeout
        ]);

        assertCurrent(id);

    } finally {
        clearTimeout(timer);
    }
}
    function isMatureCrop(block) {
        const rule = block && CROP_RULES[block.name];

        if (!rule || typeof block.getProperties !== 'function') {
            return false;
        }

        return Number(block.getProperties().age) >= rule.maxAge;
    }

function findNearestCrop() {
    const hungry = bot.food < 14;

    if (hungry) {
        const foodCrop = bot.findBlock({
            matching: block =>
                isMatureCrop(block) &&
                ['carrots', 'potatoes', 'beetroots'].includes(block.name),
            maxDistance: 16
        });

        if (foodCrop) return foodCrop;
    }

    return bot.findBlock({
        matching: block =>
            isMatureCrop(block) &&
            (!hungry || block.name === 'wheat'),
        maxDistance: 16
    });
}

    function findNearestChest() {
        return bot.findBlock({
            matching: block =>
                block.name === 'chest' ||
                block.name === 'trapped_chest',
            maxDistance: 32
        });
    }

    function hostileNearby() {
        return Object.values(bot.entities).some(entity =>
            ['mob', 'hostile'].includes(entity.type) &&
            HOSTILE_MOBS.has(entity.name) &&
            entity.position &&
            bot.entity.position.distanceTo(entity.position) <= 8
        );
    }


    bot.on('wake', () => {
        if (!bot.autoSleeping) return;

        bot.autoSleeping = false;
        botState.farming = false;

        console.log('[Bed] Woke up. Resuming activities.');
    });

    function cancelFarming() {
        bot.autoSleeping = false;

        if (botState.connected && bot.isSleeping) {
            try {
                Promise.resolve(bot.wake()).catch(() => {});
            } catch (err) {}
        }
if (bot.autonomousDoorwayMoving) {
    bot.setControlState('forward', false);
    bot.autonomousDoorwayMoving = false;
}
        runId++;
        botState.farming = false;

        try {
            Promise.resolve(bot.stopDigging()).catch(() => {});
        } catch (err) {}

        try {
            if (bot.pathfinder) {
                bot.pathfinder.setGoal(null);
            }
        } catch (err) {}

if (chestWindow && (!bot.farmChestBusy || !botState.connected)) {
            const windowToClose = chestWindow;
            chestWindow = null;

            try {
                Promise.resolve(windowToClose.close()).catch(() => {});
            } catch (err) {}
        }
    }

    botState.cancelFarming = cancelFarming;


    async function selectToolForBlock(block, id) {
        assertCurrent(id);

        // Harvest crops without wasting tool durability.
        if (CROP_RULES[block.name]) {
            const held = bot.heldItem;

            if (
                held &&
                /_(sword|axe|pickaxe|shovel|hoe)$/.test(held.name)
            ) {
                await bot.unequip('hand');

                assertCurrent(id);

                console.log('[Tools] Using empty hand for crops.');
            }

            return;
        }

        // Select the best available harvesting tool.
        const tool = bot.pathfinder.bestHarvestTool(block);

        if (tool && bot.heldItem?.slot !== tool.slot) {
            await bot.equip(tool, 'hand');

            assertCurrent(id);

            console.log('[Tools] Equipped ' + tool.name);
        }
    }

    async function replantCrop(cropName, cropPosition, id) {
        const rule = CROP_RULES[cropName];

        if (!rule) return;

        const soil = bot.blockAt(
            cropPosition.offset(0, -1, 0)
        );

        if (!soil || soil.name !== rule.support) return;

        const seed = bot.inventory.items().find(
            item => item.name === rule.seed
        );

        if (!seed) {
            console.log(
                `[Farming] No ${rule.seed} available; skipping replant.`
            );
            return;
        }

        assertCurrent(id);

        await bot.equip(seed, 'hand');

        assertCurrent(id);

        const face = soil.position
            .offset(0, 1, 0)
            .minus(soil.position);

try {
    await bot.placeBlock(soil, face);
} catch (err) {
    assertCurrent(id);

    const planted = bot.blockAt(cropPosition);

    if (planted?.name === cropName) {
        console.log(
            '[Farming] Planting confirmed after delayed update.'
        );
        return;
    }

    console.log(
        '[Farming] Replant not confirmed. Field repair will retry later.',
        err.message
    );
}
    }

async function depositFarmItems(container, id, onlyItem = null) {
    const itemNames = onlyItem ? [onlyItem] : storageItemNames();

    for (const itemName of itemNames) {
        assertCurrent(id);

        let remaining = surplusAmount(itemName);

        while (remaining > 0) {
            assertCurrent(id);

            remaining = Math.min(
                remaining,
                surplusAmount(itemName)
            );

            if (remaining <= 0) break;

            const stack = bot.inventory.items().find(
                item => item.name === itemName
            );

            if (!stack) break;

            const amount = Math.min(stack.count, remaining);

            await container.deposit(
                stack.type,
                stack.metadata ?? null,
                amount,
                null
            );

            remaining -= amount;
        }
    }
}
    // Organized chest storage
const CHEST_MEMORY_LIMIT = 1024;
const chestMemory = (botState.chestMemory ??= new Map());
  function chestMemoryKey(dimension, position) {
    return `${dimension}:${position.x},${position.y},${position.z}`;
}
  function missingSpareToolNames(inventory) {
    const type = ['sword', 'pickaxe', 'axe', 'shovel', 'hoe']
        .find(type => !inventory.some(item =>
            item.name.endsWith('_' + type)
        ));

    if (!type) return [];

    return ['iron', 'stone', 'wooden', 'golden']
        .map(material => material + '_' + type);
}

function isPlainSpareTool(item) {
    return Boolean(
        item &&
        item.count === 1 &&
        item.durabilityUsed === 0 &&
        !item.nbt &&
        Array.isArray(item.components) &&
        item.components.length === 0 &&
        (!item.removedComponents ||
            (
                Array.isArray(item.removedComponents) &&
                item.removedComponents.length === 0
            )
        ) &&
        Array.isArray(item.enchants) &&
        item.enchants.length === 0 &&
        !item.customName &&
        !item.customLore?.length
    );
}
  function needsDroppedTool(item) {
    const match =
        /^(iron|stone|wooden|golden)_(pickaxe|axe|shovel|hoe)$/
            .exec(item?.name || '');

    if (!match || !isPlainSpareTool(item)) return false;

    return !bot.inventory.items().some(owned =>
        owned.name.endsWith('_' + match[2])
    );
}
  function planMissingToolSupplies(inventory, table) {
    const type = ['sword', 'pickaxe', 'axe', 'shovel', 'hoe']
        .find(type => !inventory.some(item =>
            item.name.endsWith('_' + type)
        ));

    if (!type) return [];

    const count = name => inventory
        .filter(item => item.name === name)
        .reduce((sum, item) => sum + item.count, 0);

    const materialCost = {
        sword: 2, pickaxe: 3, axe: 3, shovel: 1, hoe: 2
    }[type];

    const stickCost = type === 'sword' ? 1 : 2;
    const stickMissing = Math.max(0, stickCost - count('stick'));
    const tableMissing = !table && count('crafting_table') === 0;

    const hasMineral = count('iron_ingot') >= materialCost ||
        count('cobblestone') >= materialCost;

    const requests = [];

    if (tableMissing) {
        requests.push({ name: 'crafting_table', amount: 1 });
    }

    if (stickMissing) {
        requests.push({ name: 'stick', amount: stickMissing });
    }

    const woodAvailable = inventory.reduce((sum, item) => {
        if (item.name.endsWith('_planks')) {
            return sum + item.count;
        }

        if (/_(log|wood|stem|hyphae)$/.test(item.name)) {
            return sum + item.count * 4;
        }

        return sum;
    }, 0);

    const prerequisiteWood =
        (tableMissing ? 4 : 0) +
        (stickMissing ? 2 : 0);

    const woodMissing = Math.max(
        0,
        prerequisiteWood +
        (hasMineral ? 0 : materialCost) -
        woodAvailable
    );

    const woodRequests = [];

    if (woodMissing > 0) {
        for (const name of Object.keys(EXTRA_STORAGE_RESERVE)) {
            if (name.endsWith('_planks')) {
                woodRequests.push({
                    name,
                    amount: woodMissing
                });
            } else if (name.endsWith('_log')) {
                woodRequests.push({
                    name,
                    amount: Math.ceil(woodMissing / 4)
                });
            }
        }
    }

    if (woodAvailable < prerequisiteWood) {
        requests.push(...woodRequests);
    }

    if (!hasMineral) {
        requests.push(
            {
                name: 'iron_ingot',
                amount: materialCost - count('iron_ingot')
            },
            {
                name: 'cobblestone',
                amount: materialCost - count('cobblestone')
            }
        );
    }

    if (woodAvailable >= prerequisiteWood) {
        requests.push(...woodRequests);
    }

    return requests.filter(request => request.amount > 0);
}
function canUseKnownSupplyChest(entry, dimension, origin) {
    return Boolean(
        entry?.available &&
        entry.checkedAt > 0 &&
        entry.dimension === dimension &&
        entry.position &&
        origin.distanceTo(entry.position) <= 32 &&
        Date.now() >= (entry.retryAfter || 0)
    );
}
function isHomeChestMemory(entry) {
    const home = config.home;

    if (!home?.enabled) return false;

    const coords = [home.x, home.y, home.z].map(Number);

    if (!coords.every(Number.isFinite)) return false;

    const dimension = String(entry.dimension)
        .replace(/^minecraft:/, '');

    const homeDimension = String(home.dimension || 'overworld')
        .replace(/^minecraft:/, '');

    if (dimension !== homeDimension) return false;

    return Math.hypot(
        entry.position.x - coords[0],
        entry.position.y - coords[1],
        entry.position.z - coords[2]
    ) <= 32;
}

function rememberStorageChest(dimension, entry) {
    if (!entry.checkedAt) return;

    const key = chestMemoryKey(dimension, entry.position);

    chestMemory.delete(key);

    chestMemory.set(key, {
        ...entry,
        dimension,
        position: entry.position.clone(),
        counts: { ...entry.counts }
    });

    while (chestMemory.size > CHEST_MEMORY_LIMIT) {
        let oldest = null;

        for (const [memoryKey, memoryEntry] of chestMemory) {
            if (!isHomeChestMemory(memoryEntry)) {
                oldest = memoryKey;
                break;
            }
        }

        if (oldest === null) {
            oldest = chestMemory.keys().next().value;
        }

        chestMemory.delete(oldest);
    }
}
    let organizedChestCache = {
        dimension: null,
        expiresAt: 0,
        entries: []
    };

    function readChestContents(container) {
        let items;

        if (typeof container.containerItems === 'function') {
            items = container.containerItems();

        } else if (
            Array.isArray(container.slots) &&
            Number.isInteger(container.inventoryStart)
        ) {
            items = container.slots
                .slice(0, container.inventoryStart)
                .filter(Boolean);

        } else {
            throw new Error('Cannot read chest contents');
        }

        const counts = Object.create(null);

        for (const item of items) {
            if (!item) continue;

            counts[item.name] =
                (counts[item.name] || 0) + item.count;
        }

        return {
            counts,
            empty: Object.keys(counts).length === 0
        };
    }

    function surplusAmount(name) {
        const total = bot.inventory.items()
            .filter(item => item.name === name)
            .reduce((sum, item) => sum + item.count, 0);

        return Math.max(
            0,
total - storageReserve(name)
        );
    }
function isSafeEntranceSpot(position) {
    const feet = bot.blockAt(position);
    const head = bot.blockAt(position.offset(0, 1, 0));
    const floor = bot.blockAt(position.offset(0, -1, 0));

    const isAir = block =>
        ['air', 'cave_air', 'void_air'].includes(block?.name);

    return (
        isAir(feet) &&
        isAir(head) &&
        floor?.boundingBox === 'block' &&
        floor.getProperties?.()?.waterlogged !== true &&
        !/lava|magma_block|campfire|cactus|powder_snow|fire/.test(floor.name)
    );
}
  function findAutonomousEntrances(destination) {
    const origin = bot.entity.position;
    const base = origin.floored();
    const candidates = [];

    const woodenDoor =
        /^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|bamboo|crimson|warped|pale_oak)_door$/;

for (let dx = -16; dx <= 16; dx++) {
    for (let dz = -16; dz <= 16; dz++) {
        for (const dy of [0, 1, -1]) {

            const p = base.offset(dx, dy, dz);
            const block = bot.blockAt(p);
            const props = block?.getProperties?.();

            const door =
                woodenDoor.test(block?.name || '') &&
                props?.half === 'lower';

            if (
                !door &&
                (Math.abs(dx) > 8 || Math.abs(dz) > 8)
            ) continue;

            if (!door && !isSafeEntranceSpot(p)) continue;

                for (const [ax, az] of [[1, 0], [0, 1]]) {
                    if (door) {
                        const axis = ['east', 'west'].includes(
                            props.facing
                        ) ? 'x' : 'z';

                        if ((ax ? 'x' : 'z') !== axis) continue;

                        const floor = bot.blockAt(p.offset(0, -1, 0));

                        if (
                            floor?.boundingBox !== 'block' ||
                            floor.getProperties?.()?.waterlogged === true ||
                            /lava|magma_block|campfire|cactus|powder_snow|fire/.test(floor.name)
                        ) continue;
                    } else {
                        const left = bot.blockAt(
                            p.offset(az, 0, -ax)
                        );

                        const right = bot.blockAt(
                            p.offset(-az, 0, ax)
                        );

                        if (
                            left?.boundingBox !== 'block' ||
                            right?.boundingBox !== 'block'
                        ) continue;
                    }

                    const center = p.offset(0.5, 0, 0.5);

                    const from = (origin.x - center.x) * ax +
                        (origin.z - center.z) * az;

                    const to = (destination.x - center.x) * ax +
                        (destination.z - center.z) * az;

let direction;

if (door) {
    if (Math.abs(from) >= 0.1) {
        direction = -Math.sign(from);
    } else {
        if (Math.abs(to) < 0.5) continue;
        direction = Math.sign(to);
    }
} else {
    if (
        from * to >= 0 ||
        Math.abs(to) < 0.5
    ) continue;

    direction = Math.sign(to);
}

                    const before = p.offset(
                        -ax * direction, 0, -az * direction
                    );

                    const after = p.offset(
                        ax * direction, 0, az * direction
                    );

                    if (
                        !isSafeEntranceSpot(before) ||
                        !isSafeEntranceSpot(after)
                    ) continue;

                    candidates.push({
                        position: p,
                        before,
                        after,
                        door,
                        score: origin.distanceTo(before) +
                            after.distanceTo(destination)
                    });
                }
            }
        }
    }

return candidates
    .sort((a, b) =>
        Number(b.door) - Number(a.door) ||
        a.score - b.score
    )
    .slice(0, 3);
}
  async function passAutonomousEntrance(entry, id) {
    assertCurrent(id);

    bot.pathfinder.setMovements(resourceMove);

await gotoFarmGoal(
    new goals.GoalBlock(
        entry.before.x,
        entry.before.y,
        entry.before.z
    ),
    id,
    15000
);

    assertCurrent(id);

    if (
        !isSafeEntranceSpot(entry.before) ||
        !isSafeEntranceSpot(entry.after)
    ) return false;

    if (entry.door) {
        const door = bot.blockAt(entry.position);

        if (
            !door?.name.endsWith('_door') ||
            door.name === 'iron_door' ||
            door.getProperties?.()?.half !== 'lower'
        ) return false;

        if (door.getProperties?.()?.open !== true) {
            await bot.activateBlock(door);
            await wait(300);

            assertCurrent(id);

            if (
                bot.blockAt(entry.position)
                    ?.getProperties?.()?.open !== true
            ) return false;
entry.openedByBot = true;
            console.log('[Navigation] Opened wooden door.');
        }
    } else if (!isSafeEntranceSpot(entry.position)) {
        return false;
    }

    const target = entry.after.offset(0.5, 0, 0.5);

    try {
        bot.clearControlStates();

        await bot.lookAt(target.offset(0, 1.6, 0), true);

        assertCurrent(id);

        bot.autonomousDoorwayMoving = true;

        for (let tick = 0; tick < 60; tick++) {
            assertCurrent(id);

            if (!isSafeEntranceSpot(entry.after)) return false;

            if (
                entry.door &&
                bot.blockAt(entry.position)
                    ?.getProperties?.()?.open !== true
            ) return false;

            const pos = bot.entity.position;

            if (
                Math.hypot(pos.x - target.x, pos.z - target.z) < 0.35 &&
                Math.abs(pos.y - target.y) < 0.7
            ) {
bot.setControlState('forward', false);
bot.autonomousDoorwayMoving = false;

if (entry.openedByBot) {
    const door = bot.blockAt(entry.position);
    const center = entry.position.offset(0.5, 0, 0.5);

    const occupied = Object.values(bot.entities).some(entity =>
        entity.id !== bot.entity.id &&
        entity.name !== 'item' &&
        entity.position &&
        Math.abs(entity.position.x - center.x) < 0.9 &&
        Math.abs(entity.position.z - center.z) < 0.9 &&
        Math.abs(entity.position.y - center.y) < 2
    );

    if (
        !occupied &&
        bot.entity.position.distanceTo(center) >= 0.85 &&
        door?.name.endsWith('_door') &&
        door.getProperties?.()?.open === true
    ) {
        assertCurrent(id);

        try {
            await bot.activateBlock(door);
            await wait(200);

            assertCurrent(id);

            if (
                bot.blockAt(entry.position)
                    ?.getProperties?.()?.open === false
            ) {
                console.log('[Navigation] Closed wooden door.');
            }
        } catch (err) {
            assertCurrent(id);
        }
    }
}

console.log('[Navigation] Passed through entrance.');
return true;
            }

            bot.setControlState('forward', true);
            await wait(50);
        }

        return false;

    } finally {
        if (bot.autonomousDoorwayMoving) {
            bot.setControlState('forward', false);
            bot.autonomousDoorwayMoving = false;
        }
    }
}
    async function useStorageChest(position, id, dimension, action) {
        assertCurrent(id);

        if (bot.game?.dimension !== dimension) {
            throw new Error('Dimension changed');
        }

        bot.pathfinder.setMovements(defaultMove);

const chestGoal = () =>
    new goals.GoalLookAtBlock(position, bot.world, {
        reach: 3.5
    });

try {
await gotoFarmGoal(chestGoal(), id);

} catch (err) {
    assertCurrent(id);

    if (
        bot.game?.dimension !== dimension ||
        !/no path|too? long|timed out|timeout/i.test(err.message) ||
        Date.now() - (bot.lastAutonomousEntranceAttempt || 0) < 20000
    ) throw err;

    bot.lastAutonomousEntranceAttempt = Date.now();

    const entrances = findAutonomousEntrances(position);
    let passed = false;

    for (const entrance of entrances) {
        assertCurrent(id);

        try {
            if (await passAutonomousEntrance(entrance, id)) {
                passed = true;
                break;
            }
        } catch (entranceError) {
            assertCurrent(id);
        }
    }

    if (!passed) throw err;

    assertCurrent(id);

    bot.pathfinder.setMovements(defaultMove);

   await gotoFarmGoal(chestGoal(), id);
}

        assertCurrent(id);

        if (bot.game?.dimension !== dimension) {
            throw new Error('Dimension changed');
        }

        const block = bot.blockAt(position);

        if (
            !block ||
            !['chest', 'trapped_chest'].includes(block.name)
        ) {
            throw new Error('Chest unavailable');
        }

        bot.farmChestBusy = true;

        try {
            const container = await bot.openContainer(block);
            chestWindow = container;

            try {
                assertCurrent(id);
                return await action(container);

            } finally {
                if (chestWindow === container) {
                    chestWindow = null;

                    try {
                        await container.close();
                    } catch (err) {}
                }
            }

        } finally {
            bot.farmChestBusy = false;
        }
    }
const STORAGE_BLOCKS = new Set([
    'dirt', 'cobblestone', 'stone', 'cobbled_deepslate',
    'sand', 'gravel', 'netherrack', 'glass',
    'stone_bricks', 'granite', 'polished_deepslate_wall'
]);
function isStorageEquipment(name) {
    return name === 'shield' ||
        /^(wooden|stone|iron|golden|diamond|netherite|leather|chainmail|turtle)_(sword|axe|pickaxe|shovel|hoe|helmet|chestplate|leggings|boots)$/.test(name);
}

function storageItemNames() {
    return [...new Set(
        bot.inventory.items()
            .map(item => item.name)
            .filter(name =>
                FARM_ITEMS.has(name) || isStorageEquipment(name)
            )
    )];
}

function storageReserve(name) {
    if (bot.storagePressure && STORAGE_BLOCKS.has(name)) {
        return name === 'cobblestone' ? 8 : 0;
    }

    if (!isStorageEquipment(name)) {
        return REPLANT_RESERVE[name] ?? Infinity;
    }

    const equipmentSlots = [
        'head', 'torso', 'legs',
        'feet', 'off-hand', 'hand'
    ];

    if (
        bot.heldItem?.name === name ||
        equipmentSlots.some(slot =>
            bot.inventory.slots[
                bot.getEquipmentDestSlot(slot)
            ]?.name === name
        )
    ) {
        return Infinity;
    }

    const matching = bot.inventory.items()
        .filter(item => item.name === name);

    try {
        if (
            !matching.length ||
            !matching.every(isPlainSpareTool)
        ) {
            return Infinity;
        }

        const ranks = {
            golden: 1,
            leather: 1,
            wooden: 2,
            stone: 3,
            chainmail: 3,
            iron: 4,
            turtle: 4,
            diamond: 5,
            netherite: 6
        };

        const kind = name.split('_').pop();
        const rank = ranks[name.split('_')[0]] || 0;

        const ownedEquipment = [
            ...bot.inventory.items(),
            ...equipmentSlots.map(slot =>
                bot.inventory.slots[
                    bot.getEquipmentDestSlot(slot)
                ]
            ).filter(Boolean)
        ];

        const hasBetter = rank > 0 &&
            ownedEquipment.some(item =>
                item.name !== name &&
                isStorageEquipment(item.name) &&
                item.name.split('_').pop() === kind &&
                (ranks[item.name.split('_')[0]] || 0) > rank
            );

        if (hasBetter) return 0;

        return matching.length > 1 ? 1 : Infinity;

    } catch (err) {
        return Infinity;
    }
}
function storageCategory(name) {
  if (isStorageEquipment(name)) return 'equipment';
    if (COLLECTABLE_FOOD.has(name)) return 'food';

    if (
        FARM_ITEMS.has(name) &&
        !Object.hasOwn(EXTRA_STORAGE_RESERVE, name)
    ) {
        return 'farming';
    }

    if (STORAGE_BLOCKS.has(name)) return 'blocks';

    if (Object.hasOwn(EXTRA_STORAGE_RESERVE, name)) {
        return 'materials';
    }

    return null;
}

function storageRank(info, name) {
    const matching = info.counts[name] || 0;

    if (matching > 0) return matching + 2;
    if (info.empty) return 1;

    const category = storageCategory(name);

    if (
        category &&
        Object.keys(info.counts).every(
            itemName => storageCategory(itemName) === category
        )
    ) {
        return 2;
    }

    return 0;
}
    async function depositSortedFarmItems(id) {
        assertCurrent(id);

const names = storageItemNames()
    .filter(name => surplusAmount(name) > 0)
    .sort((a, b) =>
        bot.storagePressure
            ? Number(STORAGE_BLOCKS.has(b)) -
              Number(STORAGE_BLOCKS.has(a))
            : 0
    );

        if (!names.length) return 0;

        let totalDeposited = 0;

        const dimension = bot.game?.dimension;
        const origin = bot.entity.position.clone();

        bot.clearControlStates();

     const now = Date.now();

if (
    organizedChestCache.dimension !== dimension ||
    !organizedChestCache.origin ||
    origin.distanceTo(organizedChestCache.origin) >= 8 ||
    now >= organizedChestCache.expiresAt ||
    !Array.isArray(organizedChestCache.scanEntries)
) {
    const positions = bot.findBlocks({
        matching: block =>
            (
                block.name === 'chest' ||
                block.name === 'trapped_chest'
            ) &&
            block.getProperties?.()?.type !== 'right',
maxDistance: 32,
count: 160
    });

    const previous = new Map();

    if (organizedChestCache.dimension === dimension) {
        for (const entry of organizedChestCache.scanEntries || []) {
            const p = entry.position;
            previous.set(`${p.x},${p.y},${p.z}`, entry);
        }
    }

    const scanEntries = positions.map(position => {
        const key = `${position.x},${position.y},${position.z}`;
const known = previous.get(key) ||
    chestMemory.get(chestMemoryKey(dimension, position));

        if (known) return { ...known, position };

        return {
            position,
            counts: Object.create(null),
            empty: false,
            available: false,
            checkedAt: 0,
            retryAfter: 0
        };
    });

    organizedChestCache = {
        dimension,
        origin: origin.clone(),
        expiresAt: now + 120000,
        scanEntries,
        entries: scanEntries.filter(entry => entry.available)
    };
}

const scanEntries = organizedChestCache.scanEntries;
for (const entry of scanEntries) {
    const remembered = chestMemory.get(
        chestMemoryKey(dimension, entry.position)
    );

    if (remembered && remembered.checkedAt >= entry.checkedAt) {
        Object.assign(entry, remembered, {
            position: entry.position,
            counts: { ...remembered.counts }
        });
    }
}
const pending = scanEntries
    .filter(entry =>
        entry.checkedAt === 0 ||
        (
            entry.available
                ? now - entry.checkedAt >= 300000
                : now >= entry.retryAfter
        )
    )
    .sort((a, b) => a.checkedAt - b.checkedAt)
.slice(
    0,
names.every(name =>
    scanEntries.some(entry =>
        entry.available &&
        now >= (entry.retryAfter || 0) &&
        now >= (entry.depositRetryAfter?.[name] || 0) &&
        (entry.counts?.[name] || 0) > 0
    )
) ? 1 : 3
);

for (const entry of pending) {
    assertCurrent(id);

    try {
        const info = await useStorageChest(
            entry.position, id, dimension, readChestContents
        );

        entry.counts = info.counts;
        entry.empty = info.empty;
        entry.available = true;
        entry.checkedAt = Date.now();
        entry.retryAfter = 0;
      rememberStorageChest(dimension, entry);

    } catch (err) {
        assertCurrent(id);

        entry.available = false;
        entry.checkedAt = Date.now();
entry.retryAfter = Date.now() + 300000;
      rememberStorageChest(dimension, entry);

        console.log('[Storage] Skipped chest:', err.message);
    }
}

organizedChestCache.entries =
    scanEntries.filter(entry => entry.available);

const uninspected = scanEntries.filter(
    entry => entry.checkedAt === 0
).length;

if (uninspected > 0) {
    console.log(
        `[Storage] Learning chests: ${scanEntries.length - uninspected}/${scanEntries.length}`
    );
}
        for (const name of names) {
            assertCurrent(id);

const candidates = organizedChestCache.entries
.filter(entry =>
    entry.available &&
    Date.now() >= (entry.retryAfter || 0) &&
  Date.now() >= (entry.depositRetryAfter?.[name] || 0) &&
    origin.distanceTo(entry.position) <= 32 &&
    storageRank(entry, name) > 0 &&
    (
        uninspected === 0 ||
        (entry.counts[name] || 0) > 0
    )
)
.sort((a, b) =>
    storageRank(b, name) - storageRank(a, name) ||
    origin.distanceTo(a.position) -
    origin.distanceTo(b.position)
);

            for (const entry of candidates) {
                assertCurrent(id);

                const before = surplusAmount(name);

                if (before <= 0) break;

                try {
                    await useStorageChest(
                        entry.position,
                        id,
                        dimension,
                        async container => {

                            const current = readChestContents(container);

                            entry.counts = current.counts;
                            entry.empty = current.empty;
                          entry.checkedAt = Date.now();
rememberStorageChest(dimension, entry);
if (
    storageRank(entry, name) === 0 ||
    (
        uninspected > 0 &&
        (entry.counts[name] || 0) === 0
    )
) return;

                            try {
                                await depositFarmItems(
                                    container, id, name
                                );

                            } finally {
                                const updated = readChestContents(
                                    container
                                );

                                entry.counts = updated.counts;
                                entry.empty = updated.empty;
                              entry.checkedAt = Date.now();
rememberStorageChest(dimension, entry);
                            }
                        }
                    );

} catch (err) {
    assertCurrent(id);

    if (
        /no path|too? long|timed out|timeout|windowOpen|chest unavailable/i
            .test(err.message)
    ) {
        entry.available = false;
        entry.checkedAt = Date.now();
        entry.retryAfter = Date.now() + 300000;

        rememberStorageChest(dimension, entry);
    }

    console.log(
        '[Storage] Could not deposit ' + name + ':',
        err.message
    );
}

                const deposited = Math.max(
                    0,
                    before - surplusAmount(name)
                );
if (entry.available && surplusAmount(name) > 0) {
    entry.depositRetryAfter = {
        ...entry.depositRetryAfter,
        [name]: Date.now() + 120000
    };

    rememberStorageChest(dimension, entry);
}
                if (deposited > 0) {
                    totalDeposited += deposited;

console.log(
    `[Storage] Stored ${deposited} ${name} at X ${entry.position.x} Y ${entry.position.y} Z ${entry.position.z}. Chest count: ${entry.counts[name] || 0}`
);
                }
            }

            if (surplusAmount(name) > 0) {
                console.log(
                    '[Storage] No suitable chest for ' + name
                );
            }
        }

        return totalDeposited;
    }


    async function runFarmCycle() {
      if (!bot || !botState.connected || bot.health <= 0) return;
        if (bot && bot.autoSleeping && !running && !bot.isSleeping) {
            bot.autoSleeping = false;
            botState.farming = false;
        }

        if (
            running ||
            !bot ||
bot.isSleeping ||
bot.farmCombatActive ||
bot.farmRetreating ||
bot.farmAutoEating ||
            !botState.connected ||
            botState.manualCommandActive ||
            botState.farming ||
            !bot.entity ||
            !bot.entity.position ||
            hostileNearby()
        ) return;
      bot.storagePressure = bot.inventory.emptySlotCount() <= 4;
      // Track scheduled expeditions using Minecraft world days.
{
    const day = bot.time?.day;
    const dimension = String(bot.game?.dimension)
        .replace(/^minecraft:/, '');

    if (dimension === 'overworld' && Number.isInteger(day)) {
        const previous = botState.expeditionSchedule;

        if (!previous || day < previous.lastDay) {
            botState.expeditionSchedule = {
                nextNight: day + 3,
                lastDay: day,
                returnDay: null
            };

            console.log(
                '[Expedition] Next scheduled night: day ' +
                botState.expeditionSchedule.nextNight
            );
        } else {
            previous.lastDay = day;
        }
    }
}
      // Return home when necessary
{
const originalHome = config.home;
const posNow = bot.entity.position;

const currentDimension = String(bot.game?.dimension)
    .replace(/^minecraft:/, '');

const originalDimension = String(originalHome?.dimension || 'overworld')
    .replace(/^minecraft:/, '');

const originalX = Number(originalHome?.x);
const originalZ = Number(originalHome?.z);

if (
    originalHome?.enabled &&
    [originalX, originalZ].every(Number.isFinite) &&
    currentDimension === originalDimension
) {
    const distanceFromHome = Math.hypot(
        posNow.x - originalX,
        posNow.z - originalZ
    );

    if (distanceFromHome < 100 && bot.remoteSurvivalHome) {
        bot.remoteSurvivalHome = null;
        bot.resourceExpedition = false;
        bot.resourceExpeditionReturning = false;
        console.log('[Survival] Back near original home.');
    }

    if (distanceFromHome >= 1000 && !bot.remoteSurvivalHome) {
        bot.remoteSurvivalHome = {
            enabled: true,
            dimension: currentDimension,
            x: Math.floor(posNow.x),
            y: Math.floor(posNow.y),
            z: Math.floor(posNow.z)
        };

        bot.resourceExpedition = false;
        bot.resourceExpeditionReturning = false;

        console.log('[Survival] Remote survival camp established.');
    }
}

const home =
    bot.remoteSurvivalHome?.dimension === currentDimension
        ? bot.remoteSurvivalHome
        : originalHome;
    const hx = Number(home?.x);
    const hy = Number(home?.y);
    const hz = Number(home?.z);

    const dimension = String(bot.game?.dimension)
        .replace(/^minecraft:/, '');

    const homeDimension = String(home?.dimension || 'overworld')
        .replace(/^minecraft:/, '');

    if (
        home?.enabled &&
        [hx, hy, hz].every(Number.isFinite) &&
        dimension === homeDimension
    ) {
        const pos = bot.entity.position;
        const distance = Math.hypot(pos.x - hx, pos.z - hz);
// Start or restore a scheduled overnight expedition.
const schedule = botState.expeditionSchedule;
const homeKey = `${dimension}:${hx},${hy},${hz}`;
const day = bot.time?.day;
const timeOfDay = bot.time?.timeOfDay;

if (schedule && Number.isInteger(schedule.returnDay)) {
    if (schedule.homeKey === homeKey) {
        bot.resourceExpedition = 'scheduled';
    } else {
        schedule.returnDay = null;
    }
}

if (
    bot.resourceExpedition === 'scheduled' &&
    !Number.isInteger(schedule?.returnDay)
) {
    bot.resourceExpedition = false;
    bot.resourceExpeditionReturning = false;
}

if (
    dimension === 'overworld' &&
    schedule &&
    schedule.returnDay === null &&
    Number.isInteger(day) &&
    day >= schedule.nextNight &&
    timeOfDay >= 13000 &&
    timeOfDay < 16000 &&
    distance <= 100 &&
    !bot.resourceExpeditionReturning &&
    bot.health > 10 &&
    bot.food >= 14 &&
    bot.inventory.emptySlotCount() > 4
) {
    schedule.nextNight = day + 3;
    schedule.returnDay = day + 1;
    schedule.homeKey = homeKey;

    bot.resourceExpedition = 'scheduled';
    bot.resourceExpeditionReturning = false;

    console.log('[Expedition] Scheduled overnight resource expedition started.');
}
const foodItems = bot.inventory.items()
    .filter(item =>
        COLLECTABLE_FOOD.has(item.name) ||
        item.name === 'chicken'
    );

const hasFood = foodItems.some(item =>
    item.name !== 'chicken'
);

const collectedFood = foodItems.reduce(
    (sum, item) => sum + item.count, 0
);

const lowSupplies = bot.food < 8 && !hasFood;

const inventoryFull =
    bot.inventory.emptySlotCount() <= 4 &&
    !findNearestChest();

const gatheredWood = bot.inventory.items()
    .filter(item => /_(log|wood|stem|hyphae)$/.test(item.name))
    .reduce((sum, item) => sum + item.count, 0);

const gatheredPlanks = bot.inventory.items()
    .filter(item => item.name.endsWith('_planks'))
    .reduce((sum, item) => sum + item.count, 0);

const fuelCapacity = bot.inventory.items().reduce((sum, item) => {
    if (['coal', 'charcoal'].includes(item.name)) {
        return sum + item.count * 8;
    }

    if (
        /^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|bamboo|pale_oak)_planks$/.test(item.name)
    ) {
        return sum + item.count * 1.5;
    }

    if (
        /^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak)_log$/.test(item.name)
    ) {
        return sum + item.count * 6;
    }

    return sum;
}, 0);

const scheduled = bot.resourceExpedition === 'scheduled';

const scheduledMorning =
    scheduled &&
    Number.isInteger(botState.expeditionSchedule?.returnDay) &&
    bot.time?.day >= botState.expeditionSchedule.returnDay;

const expeditionFinished =
    scheduled
        ? scheduledMorning
        : bot.resourceExpedition === 'fuel'
            ? fuelCapacity >= 32
            : bot.resourceExpedition === 'wood'
                ? gatheredWood >= 8 || gatheredPlanks >= 8
                : collectedFood >= 32;

if (
    bot.resourceExpedition &&
    (
        (expeditionFinished && (scheduled || !bot.cookingJob)) ||
        bot.health <= 10 ||
bot.food < (
    scheduled || bot.remoteSurvivalHome?.dimension === dimension
        ? 8
        : 14
) ||
bot.inventory.emptySlotCount() <= 4 ||
(scheduled && distance >= 300)
    )
) {
    bot.resourceExpeditionReturning = true;
}

if (distance <= 12 && bot.resourceExpeditionReturning) {
    if (scheduled && botState.expeditionSchedule) {
        botState.expeditionSchedule.returnDay = null;
        console.log('[Expedition] Scheduled expedition completed.');
    }

    bot.resourceExpedition = false;
    bot.resourceExpeditionReturning = false;
}

if (
    distance >= 300 ||
    (distance > 100 && !bot.resourceExpedition) ||
    (
        distance > 12 &&
        (lowSupplies || inventoryFull ||
            bot.resourceExpeditionReturning)
    )
) {
            if (
                Date.now() - (bot.lastReturnHomeAttempt || 0) < 30000
            ) return;

            bot.lastReturnHomeAttempt = Date.now();
            running = true;
            const homeId = ++runId;
            botState.farming = true;
            bot.resourceReturningHome = true;

            try {
                bot.clearControlStates();
                bot.pathfinder.setMovements(resourceMove);

                console.log('[Resources] Returning home.');

const homeTarget = bot.entity.position.offset(
    hx - bot.entity.position.x,
    hy - bot.entity.position.y,
    hz - bot.entity.position.z
);

const navigateHome = async () => {
    bot.pathfinder.setMovements(resourceMove);

    await gotoFarmGoal(
        new goals.GoalNear(hx, hy, hz, 3),
        homeId,
        90000
    );

    assertCurrent(homeId);

    const p = bot.entity.position;

    if (Math.hypot(p.x - hx, p.z - hz) > 12) {
        throw new Error('Home arrival not confirmed');
    }
};

try {
    await navigateHome();

} catch (err) {
    assertCurrent(homeId);

    if (
        !/no path|too? long|timed out|timeout|home arrival not confirmed/i
            .test(err.message)
    ) throw err;

    const entrances = findAutonomousEntrances(homeTarget);
    let passed = false;

    for (const entrance of entrances) {
        assertCurrent(homeId);

        try {
            if (await passAutonomousEntrance(entrance, homeId)) {
                passed = true;
                break;
            }
        } catch (entranceError) {
            assertCurrent(homeId);
        }
    }

    if (!passed) throw err;

    await navigateHome();
}

console.log('[Resources] Arrived home.');

            } catch (err) {
                if (
                    homeId === runId &&
                    err.message !== 'FARM_CANCELLED'
                ) {
                    console.log('[Resources] Return skipped:', err.message);
                }
            } finally {
                bot.resourceReturningHome = false;

                if (homeId === runId) {
                    botState.farming = false;
                    bot.pathfinder.setGoal(null);
                }

                running = false;
            }

            return;
        }
    }
}
        // Automatic food restocking
        const restockFoods = [
            'golden_carrot', 'cooked_beef', 'cooked_porkchop',
            'cooked_mutton', 'cooked_salmon', 'cooked_chicken',
            'baked_potato', 'bread', 'cooked_cod',
            'cooked_rabbit', 'apple', 'carrot', 'potato', 'beetroot'
        ];

const hasEdibleFood = () => bot.inventory.items().some(item =>
    COLLECTABLE_FOOD.has(item.name) && item.name !== 'chicken'
);

const foodStock = () => bot.inventory.items()
    .filter(item =>
        COLLECTABLE_FOOD.has(item.name) &&
        item.name !== 'chicken'
    )
    .reduce((sum, item) => sum + item.count, 0);
        // Emergency bread crafting
        if (
            config.combat?.['auto-eat'] &&
            bot.food < 18 &&
            !hasEdibleFood() &&
            Date.now() - (bot.lastEmergencyBreadAttempt || 0) >= 16000
        ) {
            const wheatCount = bot.inventory.items()
                .filter(item => item.name === 'wheat')
                .reduce((sum, item) => sum + item.count, 0);

            const breadAmount = Math.min(3, Math.floor(wheatCount / 3));

            if (breadAmount > 0) {
                bot.lastEmergencyBreadAttempt = Date.now();

                const table = bot.findBlock({
                    matching: block => block.name === 'crafting_table',
                    maxDistance: 16
                });

                if (table) {
                    running = true;
                    const breadRunId = ++runId;
                    botState.farming = true;

                    try {
                        bot.clearControlStates();
                        bot.pathfinder.setMovements(defaultMove);

await gotoFarmGoal(
    new goals.GoalNear(
        table.position.x,
        table.position.y,
        table.position.z,
        2
    ),
    breadRunId
);

                        assertCurrent(breadRunId);

                        const currentTable = bot.blockAt(table.position);

                        if (
                            currentTable?.name === 'crafting_table' &&
                            !hasEdibleFood()
                        ) {
                            const recipe = bot.recipesFor(
                                bot.registry.itemsByName.bread.id,
                                null, breadAmount, currentTable
                            )[0];

                            if (recipe) {
                                bot.farmCraftBusy = true;

                                await bot.craft(
                                    recipe, breadAmount, currentTable
                                );

                                console.log(
                                    '[Food] Emergency crafted ' + breadAmount + ' bread.'
                                );
                            }
                        }

                    } catch (err) {
                        if (breadRunId === runId && err.message !== 'FARM_CANCELLED') {
                            console.log('[Food] Bread crafting skipped:', err.message);
                        }
                    } finally {
                        bot.farmCraftBusy = false;

                        if (breadRunId === runId) {
                            botState.farming = false;
                            try { bot.pathfinder.setGoal(null); } catch (err) {}
                        }

                        running = false;
                    }

                    if (
                        breadRunId !== runId ||
                        !botState.connected ||
                        botState.manualCommandActive ||
                        hostileNearby() ||
                        hasEdibleFood()
                    ) return;
                }
            }
        }
        if (
            config.combat?.['auto-eat'] &&
config.home?.enabled &&
foodStock() < 32 &&
(bot.food >= 18 || !hasEdibleFood()) &&
            (bot.inventory.emptySlotCount?.() ?? 1) > 0 &&
            Date.now() - (bot.lastFoodRestockAttempt || 0) >= 16000
        ) {
            const now = Date.now();
            bot.lastFoodRestockAttempt = now;
            const dimension = bot.game?.dimension;
            const origin = bot.entity.position.clone();

            const candidates = bot.findBlocks({
                matching: block =>
                    ['chest', 'trapped_chest'].includes(block.name) &&
                    block.getProperties?.()?.type !== 'right',
maxDistance: 32,
count: 160
})
.filter(position => {
    if (isHomeChestMemory({ dimension, position })) {
        return true;
    }

    const known = chestMemory.get(
        chestMemoryKey(dimension, position)
    );

    return canUseKnownSupplyChest(known, dimension, origin);
})
            .map(position => {
                const key = chestMemoryKey(dimension, position);
                const cached = organizedChestCache.dimension === dimension
                    ? organizedChestCache.scanEntries?.find(entry =>
                        chestMemoryKey(dimension, entry.position) === key
                    )
                    : null;

                return cached || {
                    ...chestMemory.get(key),
                    position
                };
            });

const restockInventoryCounts = Object.create(null);

for (const item of bot.inventory.items()) {
    restockInventoryCounts[item.name] =
        (restockInventoryCounts[item.name] || 0) + item.count;
}

const containsFood = entry =>
    entry.available &&
    restockFoods.some(name =>
        (entry.counts?.[name] || 0) > 0 &&
        (restockInventoryCounts[name] || 0) <
            (REPLANT_RESERVE[name] ?? 32)
    );

            const pendingFoodChests = candidates
                .filter(entry =>
                    !entry.checkedAt ||
                    (entry.available
                        ? containsFood(entry) || now - entry.checkedAt >= 300000
                        : now >= entry.retryAfter)
                )
                .sort((a, b) =>
                    Number(!!containsFood(b)) - Number(!!containsFood(a)) ||
                    (a.checkedAt || 0) - (b.checkedAt || 0) ||
                    origin.distanceTo(a.position) - origin.distanceTo(b.position)
                )
                .slice(0, 6);

            if (pendingFoodChests.length) {
                running = true;
                const foodId = ++runId;
                botState.farming = true;

                try {
                    bot.clearControlStates();

                    for (const entry of pendingFoodChests) {
                        assertCurrent(foodId);
if (
    foodStock() >= 32 ||
    bot.inventory.emptySlotCount() <= 0 ||
    (bot.food < 18 && hasEdibleFood())
) break;

                        try {
                            await useStorageChest(
                                entry.position, foodId, dimension,
                                async container => {
                                    const refresh = () => {
                                        Object.assign(entry, readChestContents(container), {
                                            available: true,
                                            checkedAt: Date.now(),
                                            retryAfter: 0
                                        });
                                        rememberStorageChest(dimension, entry);
                                    };

                                    refresh();

const name = restockFoods.find(name => {
    const current = bot.inventory.items()
        .filter(item => item.name === name)
        .reduce((sum, item) => sum + item.count, 0);

    return entry.counts[name] > 0 &&
        current < (REPLANT_RESERVE[name] ?? 32);
});

if (!name) return;

const item = bot.registry.itemsByName[name];
if (!item) return;

const current = bot.inventory.items()
    .filter(item => item.name === name)
    .reduce((sum, item) => sum + item.count, 0);

const amount = Math.min(
    32 - foodStock(),
    entry.counts[name],
    (REPLANT_RESERVE[name] ?? 32) - current
);

if (amount <= 0) return;
assertCurrent(foodId);
                                    try {
                                        await container.withdraw(
                                            item.id, null, amount, null
                                        );
                                        console.log('[Food] Retrieved ' + amount + ' ' + name);
                                    } finally {
                                        refresh();
                                    }
                                }
                            );
                        } catch (err) {
                            assertCurrent(foodId);
                            entry.available = false;
                            entry.checkedAt = Date.now();
                            entry.retryAfter = Date.now() + 60000;
                            rememberStorageChest(dimension, entry);
                            console.log('[Food] Chest skipped:', err.message);
                        }
                    }
                } catch (err) {
                    if (foodId === runId && err.message !== 'FARM_CANCELLED') {
                        console.log('[Food] Restock error:', err.message);
                    }
                } finally {
                    if (foodId === runId) {
                        botState.farming = false;
                        try { bot.pathfinder.setGoal(null); } catch (err) {}
                    }
                    running = false;
                }

if (
    foodId !== runId ||
    !botState.connected ||
    botState.manualCommandActive ||
    hostileNearby() ||
    (bot.food < 18 && hasEdibleFood())
) return;
            }
        }
      // Ask nearby players only when important supplies are missing.
if (
    bot.inventory.emptySlotCount() > 0 &&
    Date.now() - (botState.lastResourceRequestAt || 0) >= 300000
) {
    const missingResource = () => {
        const items = bot.inventory.items();
        const has = pattern => items.some(item => pattern.test(item.name));

        if (bot.food < 14 && !hasEdibleFood()) {
            return 'some food';
        }

        const rawFood = has(/^(beef|porkchop|chicken|mutton|rabbit|cod|salmon)$/);
        const potatoes = items.filter(item => item.name === 'potato')
            .reduce((sum, item) => sum + item.count, 0);

        const hasWood = has(/_(log|wood|planks)$/);
        const hasFuel = has(/^(coal|charcoal)$/) || hasWood;

        if (!bot.cookingJob && (rawFood || potatoes > 8) && !hasFuel) {
            return 'some coal or wooden logs';
        }
const pending = bot.pendingCraftingSupply;

if (pending && Date.now() - pending.checkedAt <= 60000) {
    const wanted = missingSpareToolNames(items);

    if (wanted.some(name => /_(sword|pickaxe|axe)$/.test(name))) {
        if (bot.inventory.emptySlotCount() <= 4) return null;

        const table = bot.findBlock({
            matching: block => block.name === 'crafting_table',
            maxDistance: 16
        });

        const canCraft = wanted.some(name => {
            const item = bot.registry.itemsByName[name];

            return item && bot.recipesFor(
                item.id, null, 1, table
            ).length > 0;
        });

        const supplies = planMissingToolSupplies(items, table);

        const latest = supplies.find(item =>
            item.name === pending.name
        );

        const knownSupply = [...chestMemory.values()].some(entry =>
            canUseKnownSupplyChest(
                entry,
                bot.game?.dimension,
                bot.entity.position
            ) && (
                supplies.some(item =>
                    (entry.counts?.[item.name] || 0) > 0
                ) ||
                wanted.some(name =>
                    (entry.counts?.[name] || 0) > 0 &&
                    Date.now() >= (entry.spareRetryAfter?.[name] || 0)
                )
            )
        );

        if (!latest || canCraft || knownSupply) return null;

        return Math.min(pending.amount, latest.amount) +
            ' ' + latest.name.replace(/_/g, ' ');
    }
}
        if (!has(/_(sword|axe)$/) && !hasWood) {
            return 'a sword or some wooden logs';
        }

        return null;
    };

    const request = missingResource();

    const nearby = request && Object.values(bot.players).filter(player =>
        player.username !== bot.username &&
        player.entity?.position &&
        bot.entity.position.distanceTo(player.entity.position) <= 8
    ).sort((a, b) =>
        bot.entity.position.distanceTo(a.entity.position) -
        bot.entity.position.distanceTo(b.entity.position)
    )[0];

    if (nearby) {
        running = true;
        const requestId = ++runId;
        botState.farming = true;
        botState.lastResourceRequestAt = Date.now();

        try {
            bot.clearControlStates();
            bot.pathfinder.setGoal(null);

            await bot.lookAt(nearby.entity.position.offset(0, 1.6, 0), true);
            assertCurrent(requestId);

            if (
                nearby.entity?.position &&
                bot.entity.position.distanceTo(nearby.entity.position) <= 8 &&
                missingResource() === request
            ) {
                bot.chat(nearby.username + ', could you give me ' + request + '?');
                console.log('[Resources] Requested ' + request + ' from ' + nearby.username);
            }

        } catch (err) {
            if (err.message !== 'FARM_CANCELLED') {
                console.log('[Resources] Request skipped:', err.message);
            }
        } finally {
            if (requestId === runId) botState.farming = false;
            running = false;
        }

        return;
    }
}
        // Automatic sleeping
        function isOverworldNight() {
            const dimension = bot.game?.dimension;
            const time = bot.time?.timeOfDay;

            return (
                (dimension === 'overworld' ||
                 dimension === 'minecraft:overworld') &&
                time >= 12500 &&
                time <= 23500
            );
        }

        if (
            config.beds?.['auto-sleep'] &&
            isOverworldNight() &&
            Date.now() - (bot.lastSleepAttempt || 0) >= 30000
        ) {
            const bed = bot.findBlock({
                matching: block => bot.isABed(block),
                maxDistance: 16
            });

            if (bed) {
                running = true;
                const sleepId = ++runId;
                botState.farming = true;
                bot.lastSleepAttempt = Date.now();

                try {
                    console.log('[Bed] Nighttime. Walking to bed.');

                    bot.clearControlStates();
                    bot.pathfinder.setMovements(defaultMove);

await gotoFarmGoal(
    new goals.GoalNear(
        bed.position.x,
        bed.position.y,
        bed.position.z,
        2
    ),
    sleepId
);

                    assertCurrent(sleepId);

                    const currentBed = bot.blockAt(bed.position);

                    if (
                        !isOverworldNight() ||
                        !currentBed ||
                        !bot.isABed(currentBed)
                    ) return;

                    bot.autoSleeping = true;

                    await bot.sleep(currentBed);

                    assertCurrent(sleepId);

                    if (bot.autoSleeping) {
                        console.log('[Bed] Sleeping until morning.');
                    }

                } catch (err) {
                    if (sleepId === runId) {
                        bot.autoSleeping = false;

                        if (err.message !== 'FARM_CANCELLED') {
                            console.log('[Bed] Sleep skipped:', err.message);
                        }
                    }

                    if (
                        botState.connected &&
                        bot.isSleeping &&
                        !bot.autoSleeping
                    ) {
                        try {
                            await bot.wake();
                        } catch (err) {}
                    }

                } finally {
                    if (sleepId === runId && !bot.autoSleeping) {
                        botState.farming = false;

                        try {
                            bot.pathfinder.setGoal(null);
                        } catch (err) {}
                    }

                    running = false;
                }

                return;
            }
        }


        const gearSlots = [
            'head', 'torso', 'legs',
            'feet', 'off-hand', 'hand'
        ];

        function gearSlot(name) {
            if (!name) return null;
            if (name.endsWith('_helmet')) return 'head';
            if (name.endsWith('_chestplate')) return 'torso';
            if (name.endsWith('_leggings')) return 'legs';
            if (name.endsWith('_boots')) return 'feet';
            if (name.endsWith('_sword')) return 'hand';
            if (name === 'shield') return 'off-hand';
            return null;
        }

        function gearScore(item) {
            if (!item) return 0;
            if (item.name === 'shield') return 1;

            const material = item.name.split('_')[0];

            const ranks = {
                leather: 1,
                golden: gearSlot(item.name) === 'hand' ? 1 : 2,
                wooden: 2,
                stone: 3,
                chainmail: 3,
                iron: 4,
                diamond: 5,
                netherite: 6,
                turtle: 4
            };

            return ranks[material] || 0;
        }

        function bestGearUpgrade(slot) {
          if (
    slot === 'hand' &&
    bot.harvestBatchCount > 0 &&
    findNearestCrop()
) {
    return null;
}
            const equipped = slot === 'hand'
                ? bot.heldItem
                : bot.inventory.slots[
                    bot.getEquipmentDestSlot(slot)
                ];

            if (
                slot === 'off-hand' &&
                equipped &&
                equipped.name !== 'shield'
            ) {
                return null;
            }

const best = bot.inventory.items()
    .filter(item => gearSlot(item.name) === slot)
    .sort((a, b) =>
        gearScore(b) - gearScore(a) ||
        (slot === 'hand'
            ? (b.durabilityUsed || 0) -
              (a.durabilityUsed || 0)
            : 0)
    )[0];

            const currentScore =
                gearSlot(equipped?.name) === slot
                    ? gearScore(equipped)
                    : 0;

            if (!best || gearScore(best) <= currentScore) {
                return null;
            }

            return best;
        }

        if (gearSlots.some(slot => bestGearUpgrade(slot))) {
            running = true;
            const gearId = ++runId;
            botState.farming = true;

            try {
                for (const slot of gearSlots) {
                    assertCurrent(gearId);

                    const item = bestGearUpgrade(slot);

                    if (!item) continue;

bot.farmCraftBusy = true;

try {
    await bot.equip(item, slot);
} finally {
    bot.farmCraftBusy = false;
}

                    assertCurrent(gearId);

                    console.log('[Equipment] Equipped ' + item.name);
                }

            } catch (err) {
                if (
                    gearId === runId &&
                    err.message !== 'FARM_CANCELLED'
                ) {
                    console.log('[Equipment] Error:', err.message);
                }

            } finally {
                if (gearId === runId) {
                    botState.farming = false;
                }

                running = false;
            }

            return;
        }


        // Detect dropped equipment within 16 blocks.
        const droppedGear = Object.values(bot.entities)
            .filter(entity =>
                entity.name === 'item' &&
                entity.position &&
                typeof entity.getDroppedItem === 'function' &&
                Date.now() >= (entity.gearRetryAfter || 0) &&
                bot.entity.position.distanceTo(entity.position) <= 16
            )
            .map(entity => {
                try {
                    const item = entity.getDroppedItem();

                    if (!item) return null;

                    const slot = gearSlot(item.name);

                    if (!slot) return null;

                    const equipped = slot === 'hand'
                        ? bot.heldItem
                        : bot.inventory.slots[
                            bot.getEquipmentDestSlot(slot)
                        ];

                    if (
                        slot === 'off-hand' &&
                        equipped &&
                        equipped.name !== 'shield'
                    ) {
                        return null;
                    }

                    const currentScore =
                        gearSlot(equipped?.name) === slot
                            ? gearScore(equipped)
                            : 0;
if (
    slot === 'hand' &&
    bot.inventory.items().some(owned =>
        owned.name.endsWith('_sword')
    )
) return null;
                  if (
    bot.inventory.emptySlotCount() <= 4 &&
    (
        gearSlot(equipped?.name) === slot ||
        bot.inventory.items().some(owned =>
            gearSlot(owned.name) === slot
        )
    )
) return null;
                    if (gearScore(item) <= currentScore) {
                        return null;
                    }

                    return {
                        entity,
                        item,
                        slot,
                        distance: bot.entity.position.distanceTo(
                            entity.position
                        )
                    };

                } catch (err) {
                    return null;
                }
            })
            .filter(Boolean)
            .sort((a, b) => a.distance - b.distance)[0];

        const hasRoom =
            typeof bot.inventory.emptySlotCount !== 'function' ||
            bot.inventory.emptySlotCount() > 0;

        if (droppedGear && hasRoom) {
            running = true;
            const lootId = ++runId;
            botState.farming = true;

            droppedGear.entity.gearRetryAfter = Date.now() + 30000;

            try {
                console.log(
                    '[Equipment] Detected ' + droppedGear.item.name
                );

                const before = bot.inventory.items()
                    .filter(item => item.name === droppedGear.item.name)
                    .reduce((sum, item) => sum + item.count, 0);

                bot.clearControlStates();
                bot.pathfinder.setMovements(defaultMove);

const p = droppedGear.entity.position;

await gotoFarmGoal(
    new GoalBlock(
        Math.floor(p.x),
        Math.floor(p.y),
        Math.floor(p.z)
    ),
    lootId
);

                await wait(1500);

                assertCurrent(lootId);

                const after = bot.inventory.items()
                    .filter(item => item.name === droppedGear.item.name)
                    .reduce((sum, item) => sum + item.count, 0);

                if (after > before) {
                    console.log(
                        '[Equipment] Collected ' + droppedGear.item.name
                    );

                    const upgrade = bestGearUpgrade(droppedGear.slot);

                    if (upgrade) {
                        assertCurrent(lootId);

bot.farmCraftBusy = true;

try {
    await bot.equip(upgrade, droppedGear.slot);
} finally {
    bot.farmCraftBusy = false;
}

                        assertCurrent(lootId);

                        console.log(
                            '[Equipment] Equipped ' + upgrade.name
                        );
                    }

                } else {
                    console.log(
                        '[Equipment] Item not collected. Retrying later.'
                    );
                }

            } catch (err) {
                if (
                    lootId === runId &&
                    err.message !== 'FARM_CANCELLED'
                ) {
                    console.log(
                        '[Equipment] Collection error:',
                        err.message
                    );
                }

            } finally {
                if (lootId === runId) {
                    botState.farming = false;

                    try {
                        bot.pathfinder.setGoal(null);
                    } catch (err) {}
                }

                running = false;
            }

            return;
        }


// Automatic dropped food and resource collection
const foodCount = bot.inventory.items()
    .filter(item =>
        COLLECTABLE_FOOD.has(item.name) &&
        item.name !== 'chicken'
    )
    .reduce((sum, item) => sum + item.count, 0);

const rawChickenCount = bot.inventory.items()
    .filter(item => item.name === 'chicken')
    .reduce((sum, item) => sum + item.count, 0);

if (hasRoom) {
    let targetFood = null;
    let nearestDistance = Infinity;
    let bestPriority = 0;

    const materialCounts = Object.create(null);

    for (const item of bot.inventory.items()) {
        if (Object.hasOwn(RESOURCE_TARGETS, item.name)) {
            materialCounts[item.name] =
                (materialCounts[item.name] || 0) + item.count;
        }
    }

    for (const entity of Object.values(bot.entities)) {
        if (
            entity.name !== 'item' ||
            !entity.position ||
            typeof entity.getDroppedItem !== 'function' ||
            Date.now() < (entity.foodRetryAfter || 0)
        ) continue;

        const distance = bot.entity.position.distanceTo(
            entity.position
        );

        if (distance > 16) continue;
const resourceHome =
    bot.remoteSurvivalHome?.dimension ===
        String(bot.game?.dimension).replace(/^minecraft:/, '')
        ? bot.remoteSurvivalHome
        : config.home;

if (resourceHome?.enabled) {
    const hx = Number(resourceHome.x);
    const hz = Number(resourceHome.z);

    const dimension = String(bot.game?.dimension)
        .replace(/^minecraft:/, '');

    const homeDimension = String(
        resourceHome.dimension || 'overworld'
    ).replace(/^minecraft:/, '');

    if (
        ![hx, hz].every(Number.isFinite) ||
        dimension !== homeDimension ||
        Math.hypot(
            entity.position.x - hx,
entity.position.z - hz
) >= 300
    ) continue;
}
      const itemBlock = bot.blockAt(entity.position);
const belowItem = bot.blockAt(
    entity.position.offset(0, -0.5, 0)
);

const wetBlock = block =>
    !block ||
    resourceMove.liquids.has(block.type) ||
    block.getProperties?.()?.waterlogged === true;

if (wetBlock(itemBlock) || wetBlock(belowItem)) {
    continue;
}

        try {
            const item = entity.getDroppedItem();

            if (!item) continue;

            let priority = 0;

if (
    COLLECTABLE_FOOD.has(item.name) &&
    item.name !== 'chicken' &&
foodCount + rawChickenCount < 32
) {
    priority = 3;

} else if (
    item.name === 'chicken' &&
    rawChickenCount < 8 &&
foodCount + rawChickenCount < 32
) {
    priority = 2;
} else if (
    bot.inventory.emptySlotCount() > 4 &&
    needsDroppedTool(item)
) {
    priority = 2;
            } else if (
Object.hasOwn(RESOURCE_TARGETS, item.name) &&
(
    bot.inventory.emptySlotCount() > 4 ||
    !STORAGE_BLOCKS.has(item.name)
) &&
(
    bot.resourceExpedition === 'scheduled' &&
    /_log$/.test(item.name)
        ? Object.entries(materialCounts).reduce(
            (sum, [name, count]) =>
                /_log$/.test(name) ? sum + count : sum,
            0
        ) < 32
        : (materialCounts[item.name] || 0) <
            RESOURCE_TARGETS[item.name]
)
            ) {
                priority = 1;
            }

            if (
                priority === 0 ||
                priority < bestPriority ||
                (
                    priority === bestPriority &&
                    distance >= nearestDistance
                )
            ) continue;

            targetFood = { entity, item };
            nearestDistance = distance;
            bestPriority = priority;

        } catch (err) {}
    }
    if (targetFood) {
        running = true;
        const foodId = ++runId;
        botState.farming = true;

        targetFood.entity.foodRetryAfter = Date.now() + 30000;

        try {
            const before = bot.inventory.items()
                .filter(item => item.name === targetFood.item.name)
                .reduce((sum, item) => sum + item.count, 0);

            bot.clearControlStates();
bot.pathfinder.setMovements(resourceMove);

            const p = targetFood.entity.position;

await gotoFarmGoal(
    new GoalBlock(
        Math.floor(p.x),
        Math.floor(p.y),
        Math.floor(p.z)
    ),
    foodId
);

            assertCurrent(foodId);
            await wait(1000);
            assertCurrent(foodId);

            const after = bot.inventory.items()
                .filter(item => item.name === targetFood.item.name)
                .reduce((sum, item) => sum + item.count, 0);

            if (after > before) {
                const category = COLLECTABLE_FOOD.has(targetFood.item.name)
    ? 'Food'
    : 'Resources';

console.log('[' + category + '] Collected ' + targetFood.item.name);
            }

        } catch (err) {
            if (
                foodId === runId &&
                err.message !== 'FARM_CANCELLED'
            ) {
                console.log('[Food] Collection skipped:', err.message);
            }
        } finally {
            if (foodId === runId) {
                botState.farming = false;

                try {
                    bot.pathfinder.setGoal(null);
                } catch (err) {}
            }

            running = false;
        }

        return;
    }
}
      // Restock cooking fuel from known home chests
{
    const fuelNames = [
        'coal', 'charcoal',
        'oak_planks', 'spruce_planks', 'birch_planks',
        'jungle_planks', 'acacia_planks', 'dark_oak_planks',
        'mangrove_planks', 'cherry_planks',
        'bamboo_planks', 'pale_oak_planks'
    ];

    const inventory = bot.inventory.items();

    const needsFuel =
        inventory.some(item =>
            ['beef', 'porkchop', 'chicken', 'mutton',
             'rabbit', 'cod', 'salmon'].includes(item.name)
        ) &&
        !inventory.some(item => fuelNames.includes(item.name));

    if (
        needsFuel &&
        bot.inventory.emptySlotCount() > 0 &&
        !bot.cookingJob &&
        Date.now() - (bot.lastFuelRestockAttempt || 0) >= 30000
    ) {
        bot.lastFuelRestockAttempt = Date.now();

        const dimension = bot.game?.dimension;

        const entry = [...chestMemory.values()]
.filter(chest =>
    canUseKnownSupplyChest(chest, dimension, bot.entity.position) &&
    fuelNames.some(name => (chest.counts[name] || 0) > 0)
)
            .sort((a, b) =>
                bot.entity.position.distanceTo(a.position) -
                bot.entity.position.distanceTo(b.position)
            )[0];

        if (entry) {
            running = true;
            const fuelId = ++runId;
            botState.farming = true;

            try {
                await useStorageChest(
                    entry.position, fuelId, dimension,
                    async container => {
                        const refresh = () => {
                            Object.assign(entry, readChestContents(container), {
                                available: true,
                                checkedAt: Date.now(),
                                retryAfter: 0
                            });

                            rememberStorageChest(dimension, entry);
                        };

                        refresh();

                        const name = fuelNames.find(
                            name => (entry.counts[name] || 0) > 0
                        );

                        if (!name) return;

                        const item = bot.registry.itemsByName[name];

                        if (!item) return;

                        const amount = Math.min(8, entry.counts[name]);

                        assertCurrent(fuelId);

                        try {
                            await container.withdraw(
                                item.id, null, amount, null
                            );

                            console.log('[Fuel] Retrieved ' + amount + ' ' + name);
                        } finally {
                            refresh();
                        }
                    }
                );

                assertCurrent(fuelId);

            } catch (err) {
                if (
                    fuelId === runId &&
                    err.message !== 'FARM_CANCELLED'
                ) {
                    entry.retryAfter = Date.now() + 60000;
                    rememberStorageChest(dimension, entry);
                    console.log('[Fuel] Chest skipped:', err.message);
                }
            } finally {
                if (fuelId === runId) {
                    botState.farming = false;
                    try { bot.pathfinder.setGoal(null); } catch (err) {}
                }

                running = false;
            }

            return;
        }
    }
}

        // Automatic food cooking
        const cookableFoods = {
            beef: 'cooked_beef',
            porkchop: 'cooked_porkchop',
            chicken: 'cooked_chicken',
            mutton: 'cooked_mutton',
            rabbit: 'cooked_rabbit',
            cod: 'cooked_cod',
            salmon: 'cooked_salmon',
            potato: 'baked_potato'
        };

const dimension = bot.game?.dimension;

if (
    bot.cookingJob &&
    (
        bot.cookingJob.dimension !== dimension ||
        bot.entity.position.distanceTo(
            bot.cookingJob.position
        ) > 32
    )
) {
    console.log(
        '[Cooking] Previous furnace too far away. Resuming survival.'
    );

    bot.cookingJob = null;
}

if (!bot.cookingJob && botState.cookingMemory) {
    const now = Date.now();

    for (const [key, job] of botState.cookingMemory) {
        if (
            job.remaining <= 0 ||
            now - job.rememberedAt > 600000
        ) {
            botState.cookingMemory.delete(key);
            continue;
        }

        if (
            job.dimension !== dimension ||
            now < job.readyAt ||
            bot.entity.position.distanceTo(job.position) > 32
        ) continue;

        const block = bot.blockAt(job.position);

        if (block?.name !== 'furnace') continue;

        botState.cookingMemory.delete(key);

        job.failedAttempts = 0;
        job.noProgressChecks = 0;

        bot.cookingJob = job;

        console.log('[Cooking] Recovering remembered furnace job.');
        break;
    }
}

const cookingJob = bot.cookingJob;

        let furnaceBlock = null;
        let rawFood = null;
        let fuelItem = null;
        let cookCount = 0;

        if (cookingJob) {
            if (
                cookingJob.dimension === dimension &&
                Date.now() >= cookingJob.readyAt &&
bot.entity.position.distanceTo(
    cookingJob.position
) <= 32
            ) {
                furnaceBlock = bot.blockAt(cookingJob.position);

if (!furnaceBlock || furnaceBlock.name !== 'furnace') {
                    bot.cookingJob = null;
                    furnaceBlock = null;
                }
            }

        } else if (
            Date.now() - (bot.lastCookAttempt || 0) >= 30000
        ) {
            const inventory = bot.inventory.items();

            const potatoes = inventory
                .filter(item => item.name === 'potato')
                .reduce((sum, item) => sum + item.count, 0);

rawFood = inventory.find(item =>
    cookableFoods[item.name] &&
    item.name !== 'potato'
) || inventory.find(item =>
    item.name === 'potato' && potatoes > 8
);

fuelItem = inventory.find(item =>
    item.name === 'coal' ||
    item.name === 'charcoal'
) || inventory.find(item =>
    /^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|bamboo|pale_oak)_planks$/.test(item.name)
);

if (rawFood && fuelItem) {
    const fuelCapacity = fuelItem.name.endsWith('_planks')
        ? Math.floor(fuelItem.count * 1.5)
        : 8;

    cookCount = Math.min(
        8,
        fuelCapacity,
        rawFood.count,
        rawFood.name === 'potato'
            ? potatoes - 8
            : rawFood.count
    );

const nearbyFurnaces = bot.findBlocks({
    matching: block => block.name === 'furnace',
    maxDistance: 16,
    count: 32
})
    .map(position => bot.blockAt(position))
    .filter(block => block?.name === 'furnace')
    .sort((a, b) =>
        a.position.x - b.position.x ||
        a.position.y - b.position.y ||
        a.position.z - b.position.z
    );

const furnaceKey = block =>
    `${dimension}:${block.position.x},${block.position.y},${block.position.z}`;

if (nearbyFurnaces.length > 0) {
    const lastIndex = nearbyFurnaces.findIndex(block =>
        furnaceKey(block) === bot.lastCookingFurnaceKey
    );

    furnaceBlock = nearbyFurnaces[
        (lastIndex + 1) % nearbyFurnaces.length
    ];

    bot.lastCookingFurnaceKey = furnaceKey(furnaceBlock);
}
            }
        }

        if (furnaceBlock) {
            running = true;
            const cookingId = ++runId;
            botState.farming = true;
            bot.lastCookAttempt = Date.now();

            if (cookingJob) {
                cookingJob.readyAt = Date.now() + 30000;
            }

            try {
                bot.clearControlStates();
                bot.pathfinder.setMovements(defaultMove);

await gotoFarmGoal(
    new goals.GoalNear(
        furnaceBlock.position.x,
        furnaceBlock.position.y,
        furnaceBlock.position.z,
        2
    ),
    cookingId
);

                assertCurrent(cookingId);

                if (bot.game?.dimension !== dimension) return;

                const currentFurnace = bot.blockAt(
                    furnaceBlock.position
                );

                if (
                    !currentFurnace ||
                    currentFurnace.name !== 'furnace'
                ) return;
bot.farmChestBusy = true;
                const furnace = await bot.openFurnace(
                    currentFurnace
                );

                chestWindow = furnace;

                assertCurrent(cookingId);

                if (cookingJob) {
                    const input = furnace.inputItem();
                    const output = furnace.outputItem();

                    if (
                        (input && input.name !== cookingJob.rawName) ||
                        (output && (
                            output.name !== cookingJob.cookedName ||
                            output.count > cookingJob.remaining
                        ))
                    ) {
                        console.log(
                            '[Cooking] Furnace changed. Leaving its contents.'
                        );

                        bot.cookingJob = null;
                        return;
                    }

                    if (output) {
                        const amount = output.count;

                        await furnace.takeOutput();

                        cookingJob.remaining -= amount;

                        assertCurrent(cookingId);

                        console.log(
                            '[Cooking] Collected ' +
                            amount + ' ' + output.name
                        );
                    }

if (
    cookingJob.remaining <= 0 ||
    (
        !furnace.inputItem() &&
        !furnace.outputItem()
    )
) {
    bot.cookingJob = null;

} else if (!output) {
    cookingJob.noProgressChecks =
        (cookingJob.noProgressChecks || 0) + 1;

    if (cookingJob.noProgressChecks >= 3) {
        console.log(
            '[Cooking] No progress. Resuming other tasks.'
        );

        bot.cookingJob = null;
    }

} else {
    cookingJob.noProgressChecks = 0;
    cookingJob.failedAttempts = 0;
}

                } else {
                    if (
                        furnace.inputItem() ||
                        furnace.fuelItem() ||
                        furnace.outputItem()
                    ) {
                        console.log(
                            '[Cooking] Furnace is occupied. Skipping.'
                        );
                        return;
                    }

                    bot.cookingJob = {
                        position: currentFurnace.position,
                        dimension,
                        rawName: rawFood.name,
                        cookedName: cookableFoods[rawFood.name],
                        remaining: cookCount,
                        readyAt: Date.now() + cookCount * 10000 + 5000
                    };

const fuelAmount = fuelItem.name.endsWith('_planks')
    ? Math.ceil(cookCount / 1.5)
    : 1;

await furnace.putFuel(
    fuelItem.type,
    fuelItem.metadata ?? null,
    fuelAmount
);

                    assertCurrent(cookingId);

const startedJob = bot.cookingJob;

await furnace.putInput(
    rawFood.type,
    rawFood.metadata ?? null,
    cookCount
);

if (startedJob) {
    const p = startedJob.position;
    const memoryKey = `${startedJob.dimension}:${p.x},${p.y},${p.z}`;

    botState.cookingMemory ??= new Map();
    startedJob.rememberedAt = Date.now();

    botState.cookingMemory.delete(memoryKey);
    botState.cookingMemory.set(memoryKey, startedJob);

    while (botState.cookingMemory.size > 32) {
        const oldest = botState.cookingMemory.keys().next().value;
        botState.cookingMemory.delete(oldest);
    }
}

                    assertCurrent(cookingId);

                    console.log(
                        '[Cooking] Started cooking ' +
                        cookCount + ' ' + rawFood.name
                    );
                }

            } catch (err) {
                if (
                    cookingId === runId &&
                    err.message !== 'FARM_CANCELLED'
                ) {
                    console.log('[Cooking] Error:', err.message);
                  if (bot.cookingJob) {
    bot.cookingJob.failedAttempts =
        (bot.cookingJob.failedAttempts || 0) + 1;

    if (bot.cookingJob.failedAttempts >= 3) {
        console.log(
            '[Cooking] Too many failed attempts. Resuming other tasks.'
        );

        bot.cookingJob = null;
    }
}
                }

            } finally {
                if (chestWindow) {
                    const windowToClose = chestWindow;
                    chestWindow = null;

                    try {
                        await windowToClose.close();
                    } catch (err) {}
                }
bot.farmChestBusy = false;    
                if (cookingId === runId) {
                    botState.farming = false;

                    try {
                        bot.pathfinder.setGoal(null);
                    } catch (err) {}
                }

                running = false;
            }

            return;
        }
// Automatic Minecraft animal food gathering
if (
    hasRoom &&
foodCount + rawChickenCount < 32 &&
    bot.health > 10 &&
    bot.food >= 8 &&
    !bot.cookingJob &&
    Date.now() - (bot.lastHuntAttempt || 0) >= 30000
) {
    const inventory = bot.inventory.items();

const huntToolRank = {
    golden: 1, wooden: 2, stone: 3,
    iron: 4, diamond: 5, netherite: 6
};

const tool = inventory
    .filter(item => /_(axe|sword)$/.test(item.name))
    .sort((a, b) =>
        Number(b.name.endsWith('_axe')) -
        Number(a.name.endsWith('_axe')) ||
        (huntToolRank[b.name.split('_')[0]] || 0) -
        (huntToolRank[a.name.split('_')[0]] || 0) ||
        (b.durabilityUsed || 0) -
        (a.durabilityUsed || 0)
    )[0];

    const target = Object.values(bot.entities)
        .filter(entity =>
            FOOD_ANIMALS.has(entity.name) && entity.position
        )
        .sort((a, b) =>
            bot.entity.position.distanceTo(a.position) -
            bot.entity.position.distanceTo(b.position)
        )
        .find(isHuntableAnimal);

    if (tool && target) {
        bot.lastHuntAttempt = Date.now();
        running = true;
        const huntId = ++runId;
        botState.farming = true;
        bot.resourceHunting = true;

        try {
            bot.clearControlStates();
            bot.pathfinder.setMovements(resourceMove);

            console.log('[Hunting] Collecting food from ' + target.name);

            for (let attempt = 0; attempt < 6; attempt++) {
                assertCurrent(huntId);

                const animal = bot.entities[target.id];

                if (
                    !isHuntableAnimal(animal) ||
                    bot.food < 8
                ) break;

                const p = animal.position;

if (bot.entity.position.distanceTo(p) > 2.5) {
    await gotoFarmGoal(
        new goals.GoalNear(
            Math.floor(p.x),
            Math.floor(p.y),
            Math.floor(p.z),
            1
        ),
        huntId
    );

    assertCurrent(huntId);
}

                const current = bot.entities[target.id];

                if (!isHuntableAnimal(current)) break;

                if (
                    bot.entity.position.distanceTo(current.position) > 3
                ) continue;

                bot.farmHarvestBusy = true;

                try {
const currentTool = bot.inventory.items()
    .filter(item => item.name === tool.name)
    .sort((a, b) =>
        (b.durabilityUsed || 0) -
        (a.durabilityUsed || 0)
    )[0];

if (!currentTool) break;

if (
    bot.heldItem?.name !== currentTool.name ||
    bot.heldItem?.slot !== currentTool.slot
) {
    await bot.equip(currentTool, 'hand');
    assertCurrent(huntId);
}

                    await bot.lookAt(
                        current.position.offset(0, current.height / 2, 0)
                    );

                    assertCurrent(huntId);

                    if (
                        !isHuntableAnimal(current) ||
                        bot.entityAtCursor(3.5)?.id !== current.id
                    ) break;

                    bot.attack(current);

                    await wait(
                        tool.name.endsWith('_axe') ? 1250 : 700
                    );

                    assertCurrent(huntId);

                } finally {
                    bot.farmHarvestBusy = false;
                }
            }

        } catch (err) {
            if (
                huntId === runId &&
                err.message !== 'FARM_CANCELLED'
            ) {
                console.log('[Hunting] Skipped:', err.message);
            }
        } finally {
            bot.resourceHunting = false;

            if (huntId === runId) {
                botState.farming = false;
                try {
                    bot.pathfinder.setGoal(null);
                } catch (err) {}
            }

            running = false;
        }

        return;
    }
}
      // Automatic safe wood gathering
const woodCount = bot.inventory.items()
    .filter(item => /_(log|wood|stem|hyphae)$/.test(item.name))
    .reduce((sum, item) => sum + item.count, 0);

const plankCount = bot.inventory.items()
    .filter(item => item.name.endsWith('_planks'))
    .reduce((sum, item) => sum + item.count, 0);

if (
bot.inventory.emptySlotCount() > 4 &&
woodCount < (bot.resourceExpedition === 'scheduled' ? 32 : 8) &&
(bot.resourceExpedition === 'scheduled' || plankCount < 8) &&
bot.health > 10 &&
    bot.food >= 14 &&
    !bot.cookingJob &&
    Date.now() - (bot.lastTreeAttempt || 0) >= 30000
) {
    bot.lastTreeAttempt = Date.now();

    const tree = findHarvestableTree();

    if (tree) {
        running = true;
        const woodId = ++runId;
        botState.farming = true;
        bot.resourceWoodcutting = true;

        try {
            bot.clearControlStates();
            bot.pathfinder.setMovements(resourceMove);

await gotoFarmGoal(
    new goals.GoalNear(
        tree.base.x, tree.base.y, tree.base.z, 1
    ),
    woodId
);

            assertCurrent(woodId);

            const reachable = tree.logs.every(p => {
                const block = bot.blockAt(p);

                return block?.name === tree.name &&
                    block.getProperties?.()?.axis === 'y' &&
                    bot.canDigBlock(block);
            });

            if (!reachable) return;

            bot.farmHarvestBusy = true;

const axeRank = {
    golden: 1,
    wooden: 2,
    stone: 3,
    iron: 4,
    diamond: 5,
    netherite: 6
};

const axe = bot.inventory.items()
    .filter(item => item.name.endsWith('_axe'))
    .sort((a, b) =>
        (axeRank[b.name.split('_')[0]] || 0) -
        (axeRank[a.name.split('_')[0]] || 0) ||
        (b.durabilityUsed || 0) -
        (a.durabilityUsed || 0)
    )[0];

            if (axe) {
                await bot.equip(axe, 'hand');
            } else if (bot.heldItem) {
                await bot.unequip('hand');
            }

            assertCurrent(woodId);

            for (const p of [...tree.logs].reverse()) {
                assertCurrent(woodId);

                if (bot.health <= 10 || bot.food < 14) return;

                const block = bot.blockAt(p);

                if (
                    block?.name !== tree.name ||
                    block.getProperties?.()?.axis !== 'y' ||
                    !bot.canDigBlock(block)
                ) return;

                await bot.dig(block, true);
                assertCurrent(woodId);
            }

            console.log('[Wood] Harvested ' + tree.name);

            const sapling = bot.inventory.items().find(item =>
                item.name === tree.name.replace(/_log$/, '_sapling')
            );

            const soil = bot.blockAt(tree.base.offset(0, -1, 0));
            const space = bot.blockAt(tree.base);

            if (sapling && soil && space?.name === 'air') {
                await bot.equip(sapling, 'hand');
                assertCurrent(woodId);

                await bot.placeBlock(
                    soil,
                    soil.position.offset(0, 1, 0).minus(soil.position)
                );

                assertCurrent(woodId);
                console.log('[Wood] Replanted ' + sapling.name);
            }

        } catch (err) {
            if (
                woodId === runId &&
                err.message !== 'FARM_CANCELLED'
            ) {
                console.log('[Wood] Harvest skipped:', err.message);
            }
        } finally {
            bot.farmHarvestBusy = false;
            bot.resourceWoodcutting = false;

            if (woodId === runId) {
                botState.farming = false;
                try {
                    bot.pathfinder.setGoal(null);
                } catch (err) {}
            }

            running = false;
        }

        return;
    }
}
// Automatic safe crafting table placement
const tableItem = bot.inventory.items().find(
    item => item.name === 'crafting_table'
);

if (
    tableItem &&
    Date.now() - (bot.lastTablePlaceAttempt || 0) >= 60000 &&
    !bot.findBlock({
        matching: block => block.name === 'crafting_table',
        maxDistance: 16
    })
) {
    bot.lastTablePlaceAttempt = Date.now();

    const isAir = block =>
        ['air', 'cave_air', 'void_air'].includes(block?.name);

    const safeGround = new Set([
        'grass_block', 'dirt', 'coarse_dirt',
        'podzol', 'rooted_dirt', 'stone',
        'cobblestone', 'deepslate', 'cobbled_deepslate'
    ]);

    function safeTableSpot(p) {
        const floor = bot.blockAt(p.offset(0, -1, 0));

        if (
            !floor ||
            floor.boundingBox !== 'block' ||
            !safeGround.has(floor.name) ||
            !isAir(bot.blockAt(p)) ||
            !isAir(bot.blockAt(p.offset(0, 1, 0))) ||
            bot.entity.position.distanceTo(p) < 1.5 ||
            bot.entity.position.distanceTo(p) > 3.5
        ) return false;

        for (const [dx, dz] of [
            [1, 0], [-1, 0], [0, 1], [0, -1]
        ]) {
            if (
                !isAir(bot.blockAt(p.offset(dx, 0, dz))) ||
                !isAir(bot.blockAt(p.offset(dx, 1, dz)))
            ) return false;
        }

        return !Object.values(bot.entities).some(entity =>
            entity.position &&
            ['player', 'mob'].includes(entity.type) &&
            entity.position.distanceTo(p) < 1.5
        );
    }

    const pos = bot.entity.position;

    const base = pos.offset(
        Math.floor(pos.x) - pos.x,
        Math.floor(pos.y) - pos.y,
        Math.floor(pos.z) - pos.z
    );

    let target = null;

    for (const [dx, dz] of [
        [2, 0], [-2, 0], [0, 2], [0, -2],
        [2, 1], [-2, 1], [1, -2], [-1, -2]
    ]) {
        for (const dy of [0, 1, -1]) {
            const p = base.offset(dx, dy, dz);

            if (safeTableSpot(p)) {
                target = p;
                break;
            }
        }

        if (target) break;
    }

    if (target) {
        running = true;
        const tableId = ++runId;
        botState.farming = true;

        try {
            bot.clearControlStates();
            bot.pathfinder.setGoal(null);

bot.farmCraftBusy = true;

try {
    await bot.equip(tableItem, 'hand');
    assertCurrent(tableId);

    if (!safeTableSpot(target)) return;

    const floor = bot.blockAt(
        target.offset(0, -1, 0)
    );

    await bot.placeBlock(
        floor,
        target.minus(floor.position)
    );

    assertCurrent(tableId);
} finally {
    bot.farmCraftBusy = false;
}

            if (bot.blockAt(target)?.name === 'crafting_table') {
                bot.craftingTablePosition = target.clone();

                console.log(
                    '[Crafting] Placed crafting table safely.'
                );
            }

        } catch (err) {
            if (
                tableId === runId &&
                err.message !== 'FARM_CANCELLED'
            ) {
                console.log(
                    '[Crafting] Table placement skipped:',
                    err.message
                );
            }
        } finally {
            if (tableId === runId) {
                botState.farming = false;
            }

            running = false;
        }

        return;
    }
}
        // Automatic crafting
        if (Date.now() - (bot.lastBasicCraft || 0) >= 30000) {
            bot.lastBasicCraft = Date.now();
          bot.pendingCraftingSupply = null;

            const inventory = bot.inventory.items();

            const countItem = name => inventory
                .filter(item => item.name === name)
                .reduce((sum, item) => sum + item.count, 0);

            const plankCount = inventory
                .filter(item => item.name.endsWith('_planks'))
                .reduce((sum, item) => sum + item.count, 0);

            const requests = [];

            // Craft planks from logs when running low.
            if (plankCount < 6) {
                const log = inventory.find(item =>
                    /_(log|wood|stem|hyphae)$/.test(item.name)
                );

                if (log) {
                    const plankName = log.name
                        .replace(/^stripped_/, '')
                        .replace(
                            /_(log|wood|stem|hyphae)$/,
                            '_planks'
                        );

                    requests.push(plankName);
                }
            }

            // Maintain sticks.
            if (countItem('stick') < 4 && plankCount >= 2) {
                requests.push('stick');
            }


// Create a crafting table if none is available.
if (
    plankCount >= 4 &&
    countItem('crafting_table') === 0 &&
    !bot.findBlock({
        matching: block => block.name === 'crafting_table',
        maxDistance: 16
    })
) {
    requests.push('crafting_table');
}
            // Craft missing basic tools.
            for (const type of [
                'sword',
                'pickaxe',
                'axe',
                'shovel',
                'hoe'
            ]) {
                const hasTool = inventory.some(item =>
                    item.name.endsWith('_' + type)
                );

                if (!hasTool) {
requests.push(
    'iron_' + type,
    'stone_' + type,
    'wooden_' + type
);
                }
            }
if (
    bot.inventory.emptySlotCount() > 4 &&
    bot.food >= 14 &&
    !bot.cookingJob &&
    Date.now() - (bot.lastSpareToolAttempt || 0) >= 60000
) {
    const wanted = missingSpareToolNames(bot.inventory.items());
    const dimension = bot.game?.dimension;
    const origin = bot.entity.position.clone();
    const now = Date.now();

    const nearby = wanted.length ? [...chestMemory.values()]
        .filter(entry =>
            canUseKnownSupplyChest(entry, dimension, origin)
        )
        .sort((a, b) =>
            origin.distanceTo(a.position) -
            origin.distanceTo(b.position)
        ) : [];

    const containsSpare = (entry, name) =>
        (entry.counts?.[name] || 0) > 0 &&
        now >= (entry.spareRetryAfter?.[name] || 0);

    const name = wanted.find(name =>
        nearby.some(entry => containsSpare(entry, name))
    );

    const entry = name && nearby.find(entry =>
        containsSpare(entry, name)
    );

    if (entry) {
        bot.lastSpareToolAttempt = now;
        running = true;
        const spareId = ++runId;
        botState.farming = true;

        const retrySpare = () => {
            entry.spareRetryAfter = {
                ...entry.spareRetryAfter,
                [name]: Date.now() + 300000
            };

            rememberStorageChest(dimension, entry);
        };

        try {
            bot.clearControlStates();

            await useStorageChest(
                entry.position, spareId, dimension,
                async container => {
                    const refresh = () => {
                        Object.assign(entry, readChestContents(container), {
                            available: true,
                            checkedAt: Date.now(),
                            retryAfter: 0
                        });

                        rememberStorageChest(dimension, entry);
                    };

                    refresh();
                    assertCurrent(spareId);

                    if (
                        bot.inventory.emptySlotCount() <= 4 ||
                        !missingSpareToolNames(
                            bot.inventory.items()
                        ).includes(name)
                    ) return;

                    const items =
                        typeof container.containerItems === 'function'
                            ? container.containerItems()
                            : container.slots
                                .slice(0, container.inventoryStart)
                                .filter(Boolean);

                    const matching = items.filter(item =>
                        item.name === name
                    );

                    if (
                        !matching.length ||
                        !matching.every(isPlainSpareTool)
                    ) {
                        retrySpare();
                        return;
                    }

                    const item = matching[0];

                    assertCurrent(spareId);

                    try {
                        await container.withdraw(
                            item.type,
                            item.metadata ?? null,
                            1,
                            null
                        );

                        console.log(
                            '[Equipment] Retrieved spare ' + name
                        );
                    } finally {
                        refresh();
                    }
                }
            );

            assertCurrent(spareId);

        } catch (err) {
            if (
                spareId === runId &&
                err.message !== 'FARM_CANCELLED'
            ) {
                entry.retryAfter = Date.now() + 60000;

                retrySpare();

                console.log(
                    '[Equipment] Spare chest skipped:',
                    err.message
                );
            }
        } finally {
            if (spareId === runId) {
                botState.farming = false;

                try {
                    bot.pathfinder.setGoal(null);
                } catch (err) {}
            }

            running = false;
        }

        return;
    }
}
                      // Craft torches but reserve fuel for cooking.
            if (
                countItem('torch') < 8 &&
                countItem('stick') > 0 &&
                countItem('coal') + countItem('charcoal') >= 2
            ) {
                requests.push('torch');
            }
            let craftPlan = null;
            let table = null;
            let tableChecked = false;

            for (const name of requests) {
                const item = bot.registry.itemsByName[name];

                if (!item) continue;

                let recipe = bot.recipesFor(
                    item.id, null, 1, null
                )[0];

                if (recipe) {
                    craftPlan = {
                        name,
                        itemId: item.id,
                        table: null
                    };

                    break;
                }

                if (!tableChecked) {
                    tableChecked = true;

                    table = bot.findBlock({
                        matching: block =>
                            block.name === 'crafting_table',
                        maxDistance: 16
                    });
                }

                if (table) {
                    recipe = bot.recipesFor(
                        item.id, null, 1, table
                    )[0];

                    if (recipe) {
                        craftPlan = {
                            name,
                            itemId: item.id,
                            table
                        };

                        break;
                    }
                }
            }
if (
    !craftPlan &&
    bot.inventory.emptySlotCount() > 4 &&
    bot.food >= 14 &&
    !bot.cookingJob
) {
    const supplyRequests = planMissingToolSupplies(
        bot.inventory.items(), table
    );

    if (supplyRequests.length) {
        const dimension = bot.game?.dimension;
        const origin = bot.entity.position.clone();

        const nearby = [...chestMemory.values()]
            .filter(entry =>
                canUseKnownSupplyChest(entry, dimension, origin)
            )
            .sort((a, b) =>
                origin.distanceTo(a.position) -
                origin.distanceTo(b.position)
            );

        const request = supplyRequests.find(request =>
            nearby.some(entry =>
                (entry.counts?.[request.name] || 0) > 0
            )
        );

        const entry = request && nearby.find(entry =>
            (entry.counts?.[request.name] || 0) > 0
        );
if (
    !entry &&
    missingSpareToolNames(bot.inventory.items()).some(name =>
        /_(sword|pickaxe|axe)$/.test(name)
    )
) {
    const needed =
        supplyRequests.find(item =>
            item.name === 'crafting_table'
        ) ||
        supplyRequests.find(item =>
            item.name === 'stick'
        ) ||
        supplyRequests.find(item =>
            item.name === 'cobblestone'
        ) ||
        supplyRequests[0];

    if (needed) {
        bot.pendingCraftingSupply = {
            name: needed.name,
            amount: needed.amount,
            checkedAt: Date.now()
        };
    }
}
        if (entry) {
            running = true;
            const supplyId = ++runId;
            botState.farming = true;

            try {
                bot.clearControlStates();

                await useStorageChest(
                    entry.position, supplyId, dimension,
                    async container => {
                        const refresh = () => {
                            Object.assign(entry, readChestContents(container), {
                                available: true,
                                checkedAt: Date.now(),
                                retryAfter: 0
                            });

                            rememberStorageChest(dimension, entry);
                        };

                        refresh();
                        assertCurrent(supplyId);

                        const latest = planMissingToolSupplies(
                            bot.inventory.items(), table
                        ).find(item => item.name === request.name);

                        const item = bot.registry.itemsByName[request.name];

                        if (!latest || !item ||
                            bot.inventory.emptySlotCount() <= 4
                        ) return;

                        const current = bot.inventory.items()
                            .filter(item => item.name === request.name)
                            .reduce((sum, item) => sum + item.count, 0);

                        const amount = Math.min(
                            request.amount,
                            latest.amount,
                            entry.counts[request.name] || 0,
                            Math.max(
                                0,
                                storageReserve(request.name) - current
                            )
                        );

                        if (amount <= 0) return;

                        assertCurrent(supplyId);

                        try {
                            await container.withdraw(
                                item.id, null, amount, null
                            );

                            console.log(
                                '[Crafting] Retrieved ' +
                                amount + ' ' + request.name
                            );
                        } finally {
                            refresh();
                        }
                    }
                );

                assertCurrent(supplyId);

            } catch (err) {
                if (
                    supplyId === runId &&
                    err.message !== 'FARM_CANCELLED'
                ) {
                    entry.retryAfter = Date.now() + 60000;

                    rememberStorageChest(dimension, entry);

                    console.log(
                        '[Crafting] Supply chest skipped:',
                        err.message
                    );
                }
            } finally {
                if (supplyId === runId) {
                    botState.farming = false;

                    try {
                        bot.pathfinder.setGoal(null);
                    } catch (err) {}
                }

                running = false;
            }

            return;
        }
    }
}
            if (craftPlan) {
                running = true;
                const craftId = ++runId;
                botState.farming = true;

                try {
                    let activeTable = null;

                    if (craftPlan.table) {
                        bot.clearControlStates();
                        bot.pathfinder.setMovements(defaultMove);

                        const p = craftPlan.table.position;

await gotoFarmGoal(
    new goals.GoalNear(
        p.x, p.y, p.z, 2
    ),
    craftId
);

                        assertCurrent(craftId);

                        activeTable = bot.blockAt(p);

                        if (
                            !activeTable ||
                            activeTable.name !== 'crafting_table'
                        ) return;
                    }

                    assertCurrent(craftId);

if (
    bot.farmAutoEating ||
    bot.farmChestBusy ||
    bot.farmRetreating ||
    bot.farmCombatActive
) return;

const hasIngredients = candidate => {
    if (!Array.isArray(candidate.delta)) return false;

    const required = candidate.delta.filter(item =>
        item.id >= 0 && item.count < 0
    );

    if (!required.length) return false;

    const available = bot.inventory.items().map(item => ({
        type: item.type,
        metadata: item.metadata,
        count: item.count
    }));

    for (const ingredient of required) {
        let remaining = -ingredient.count;

        for (const stack of available) {
            if (
                stack.type !== ingredient.id ||
                (
                    ingredient.metadata != null &&
                    ingredient.metadata !== -1 &&
                    stack.metadata !== ingredient.metadata
                )
            ) continue;

            const used = Math.min(stack.count, remaining);
            stack.count -= used;
            remaining -= used;

            if (remaining === 0) break;
        }

        if (remaining > 0) return false;
    }

    return true;
};

const recipe = bot.recipesFor(
    craftPlan.itemId, null, 1, activeTable
).find(hasIngredients);

if (recipe) {
    bot.farmCraftBusy = true;

    try {
        await bot.craft(recipe, 1, activeTable);
} finally {
    bot.farmCraftBusy = false;
}

                        assertCurrent(craftId);

                        console.log(
                            '[Crafting] Crafted ' + craftPlan.name
                        );
                    }

                } catch (err) {
                    if (
                        craftId === runId &&
                        err.message !== 'FARM_CANCELLED'
                    ) {
                        console.log(
                            '[Crafting] Error:', err.message
                        );
                    }

                } finally {
                    if (craftId === runId) {
                        botState.farming = false;

                        try {
                            bot.pathfinder.setGoal(null);
                        } catch (err) {}
                    }

                    running = false;
                }

                return;
            }
        }
        // Automatic empty field repair
if (
    bot.resourceExpedition !== 'scheduled' &&
    bot.food >= 14 &&
    Date.now() - (bot.lastFieldRepairAttempt || 0) >= 16000
) {
            bot.lastFieldRepairAttempt = Date.now();

            const seeds = new Set(
                bot.inventory.items().map(item => item.name)
            );

            function identifyNearbyCrop(position) {
                const soil = bot.blockAt(position);
                const above = bot.blockAt(position.offset(0, 1, 0));

                if (
                    !soil ||
                    !['farmland', 'soul_sand'].includes(soil.name) ||
                    !above ||
                    !['air', 'cave_air', 'void_air'].includes(above.name)
                ) return null;

                const nearbyCrops = new Set();

                for (const [dx, dz] of [
                    [1, 0], [-1, 0], [0, 1], [0, -1]
                ]) {
                    const neighbor = bot.blockAt(
                        position.offset(dx, 1, dz)
                    );

                    const rule = CROP_RULES[neighbor?.name];

                    if (rule && rule.support === soil.name) {
                        nearbyCrops.add(neighbor.name);
                    }
                }

                // Do not guess if different crops are nearby.
                if (nearbyCrops.size !== 1) return null;

                return nearbyCrops.values().next().value;
            }

const emptySoil = bot.findBlock({
    matching: block =>
        ['farmland', 'soul_sand'].includes(block.name),

    useExtraInfo: block => {
        if (!block?.position) return false;

        const name = identifyNearbyCrop(block.position);

        return Boolean(
            name && seeds.has(CROP_RULES[name].seed)
        );
    },

    maxDistance: 16
});

            if (emptySoil) {
                const position = emptySoil.position;
                const cropName = identifyNearbyCrop(position);

                if (cropName) {
                    running = true;
                    const repairId = ++runId;
                    botState.farming = true;

                    try {
                        bot.clearControlStates();
                        bot.pathfinder.setMovements(defaultMove);

await gotoFarmGoal(
    new goals.GoalNear(
        position.x, position.y + 1, position.z, 2
    ),
    repairId
);

                        assertCurrent(repairId);

                        if (identifyNearbyCrop(position) === cropName) {
                            bot.farmHarvestBusy = true;

                            await replantCrop(
                                cropName,
                                position.offset(0, 1, 0),
                                repairId
                            );

                            assertCurrent(repairId);

                            if (
                                bot.blockAt(position.offset(0, 1, 0))?.name === cropName
                            ) {
                                console.log('[Farming] Repaired empty field: ' + cropName);
                            }
                        }

                    } catch (err) {
                        if (
                            repairId === runId &&
                            err.message !== 'FARM_CANCELLED'
                        ) {
                            console.log('[Farming] Field repair skipped:', err.message);
                        }
                    } finally {
                        bot.farmHarvestBusy = false;

                        if (repairId === runId) {
                            botState.farming = false;
                            try { bot.pathfinder.setGoal(null); } catch (err) {}
                        }

                        running = false;
                    }

                    return;
                }
            }
        }
        const crop = findNearestCrop();



        // Smart inventory management
        const freeSlots =
            typeof bot.inventory.emptySlotCount === 'function'
                ? bot.inventory.emptySlotCount()
                : Infinity;

const hasSurplus = storageItemNames().some(
    itemName => surplusAmount(itemName) > 0
);

if (
    bot.resourceExpedition !== 'scheduled' &&
    hasSurplus &&
    (!crop || freeSlots <= 4) &&
            Date.now() - (bot.lastInventoryUnload || 0) >= 30000
        ) {
            const storageChest = findNearestChest();

            if (storageChest) {
                running = true;
                const storageId = ++runId;
                botState.farming = true;
                bot.lastInventoryUnload = Date.now();

                try {
                    console.log('[Inventory] Sorting surplus crops.');
bot.harvestBatchCount = 0;
const sortedCount = await depositSortedFarmItems(storageId);

assertCurrent(storageId);

console.log(`[Inventory] Stored ${sortedCount} surplus items.`);
                } catch (err) {
                    if (
                        storageId === runId &&
                        err.message !== 'FARM_CANCELLED'
                    ) {
                        console.log(
                            '[Inventory] Storage error:',
                            err.message  
                        );
                    }

                } finally {
                    if (chestWindow) {
                        const windowToClose = chestWindow;
                        chestWindow = null;

                        try {
                            await windowToClose.close();
                        } catch (err) {}
                    }

                    if (storageId === runId) {
                        botState.farming = false;

                        try {
                            bot.pathfinder.setGoal(null);
                        } catch (err) {}
                    }

                    running = false;
                }

                return;
            }
        }
if (
    freeSlots <= 4 &&
    Date.now() - (botState.lastResourceRequestAt || 0) >= 300000
) {
    const nearbyPlayer = Object.values(bot.players)
        .filter(player =>
            player.username !== bot.username &&
            player.entity?.position &&
            bot.entity.position.distanceTo(player.entity.position) <= 8
        )
        .sort((a, b) =>
            bot.entity.position.distanceTo(a.entity.position) -
            bot.entity.position.distanceTo(b.entity.position)
        )[0];

    if (nearbyPlayer) {
        botState.lastResourceRequestAt = Date.now();

        bot.chat(nearbyPlayer.username +
            ', my inventory is nearly full. Can you help me unload?');
    }
}
        if (freeSlots === 0) {
            if (
                Date.now() -
                (bot.lastInventoryNotice || 0) >= 60000
            ) {
                console.log('[Inventory] Full. Farming paused.');
                bot.lastInventoryNotice = Date.now();
            }


        }




if (
    bot.resourceExpedition === 'scheduled' ||
    !crop ||
freeSlots === 0 ||
(freeSlots <= 4 && bot.food >= 14) ||
    (bot.food >= 14 && !findNearestChest())
) {
const dimension = String(bot.game?.dimension)
    .replace(/^minecraft:/, '');

const remote = bot.remoteSurvivalHome?.dimension === dimension;

if (bot.food < (
    remote || bot.resourceExpedition === 'scheduled' ? 8 : 14
)) return;

const home = remote ? bot.remoteSurvivalHome : config.home;

if (!home?.enabled) return;

const x = Number(home.x);
const y = Number(home.y);
const z = Number(home.z);

if (![x, y, z].every(Number.isFinite)) return;

if (dimension !== String(home.dimension || 'overworld')
    .replace(/^minecraft:/, '')) return;

const foodTrip =
    foodCount + rawChickenCount < 32 &&
    bot.health > 10 &&
    bot.food >= (
        remote && bot.resourceExpedition === 'food' ? 8 : 14
    ) &&
    (
        remote ||
        bot.inventory.items().some(item =>
            /_(sword|axe)$/.test(item.name)
        )
    );

const needsCookingFuel =
    bot.inventory.items().some(item =>
        ['beef', 'porkchop', 'chicken', 'mutton',
         'rabbit', 'cod', 'salmon'].includes(item.name)
    ) &&
    !bot.inventory.items().some(item =>
        ['coal', 'charcoal'].includes(item.name) ||
        /^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak)_(log|planks)$/.test(item.name) ||
        item.name === 'bamboo_planks'
    );

const fuelTrip =
    !foodTrip &&
    (bot.resourceExpedition === 'fuel' || needsCookingFuel) &&
    (foodCount >= 4 || bot.food >= 18) &&
    bot.health > 10 &&
    bot.food >= 14;

const woodTrip =
    !foodTrip &&
    !fuelTrip &&
    (foodCount >= 4 || bot.food >= 18) &&
    woodCount < 8 &&
    plankCount < 8 &&
    bot.health > 10 &&
    bot.food >= 14;

const scheduledTrip = bot.resourceExpedition === 'scheduled';

const gatheringTrip =
    freeSlots > 4 &&
    (scheduledTrip || foodTrip || (!remote && (fuelTrip || woodTrip)));

const radius = gatheringTrip ? 290 : 100;

const interval = Math.max(
    8000, Number(home['patrol-interval']) || 10000
);

const pos = bot.entity.position;
const fromHome = Math.hypot(pos.x - x, pos.z - z);

if (
    freeSlots === 0 ||
    bot.cookingJob ||
    fromHome >= 300 ||
    (!gatheringTrip && fromHome > 100) ||
    Date.now() - (bot.lastPatrolAttempt || 0) < interval
) return;

bot.lastPatrolAttempt = Date.now();

if (gatheringTrip && !scheduledTrip) {
    bot.resourceExpedition = foodTrip
        ? 'food'
        : fuelTrip
            ? 'fuel'
            : 'wood';
}
let target = null;

for (let attempt = 0; attempt < 8 && !target; attempt++) {
    const angle = Math.random() * Math.PI * 2;
    const distance = 8 + Math.random() * 8;

    const tx = Math.floor(pos.x + Math.cos(angle) * distance);
    const tz = Math.floor(pos.z + Math.sin(angle) * distance);

    const targetFromHome = Math.hypot(tx - x, tz - z);

    if (
        targetFromHome > radius ||
        Math.hypot(tx - pos.x, tz - pos.z) < 2 ||
        (gatheringTrip && fromHome < 110 &&
            targetFromHome <= fromHome + 1) ||
        (gatheringTrip && fromHome >= 100 &&
            targetFromHome < 100)
    ) continue;
    for (const dy of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
        const ty = Math.floor(pos.y) + dy;

        const p = pos.offset(
            tx - pos.x,
            ty - pos.y,
            tz - pos.z
        );

        const floor = bot.blockAt(p.offset(0, -1, 0));
        const feet = bot.blockAt(p);
        const head = bot.blockAt(p.offset(0, 1, 0));

        if (
            floor?.boundingBox === 'block' &&
            !resourceMove.liquids.has(floor.type) &&
            floor.getProperties?.()?.waterlogged !== true &&
            !/lava|magma_block|campfire|cactus|powder_snow|fire/.test(floor.name) &&
            ['air', 'cave_air', 'void_air'].includes(feet?.name) &&
            ['air', 'cave_air', 'void_air'].includes(head?.name)
        ) {
            target = p;
            break;
        }
    }
}

if (!target) return;

running = true;
const patrolId = ++runId;
botState.farming = true;
  bot.resourcePatrolling = true;

try {
    bot.clearControlStates();
    bot.pathfinder.setMovements(resourceMove);

        console.log('[Patrol] Walking around home.');

const navigatePatrol = async () => {
    bot.pathfinder.setMovements(resourceMove);

    await gotoFarmGoal(
        new GoalBlock(target.x, target.y, target.z),
        patrolId
    );

    assertCurrent(patrolId);

    const p = bot.entity.position;

    if (
        Math.hypot(p.x - target.x, p.z - target.z) > 1.5 ||
        Math.abs(p.y - target.y) > 1.5
    ) {
        throw new Error('Patrol arrival not confirmed');
    }
};

try {
    await navigatePatrol();

} catch (err) {
    assertCurrent(patrolId);

    if (
        !/no path|too? long|timed out|timeout|patrol arrival not confirmed/i
            .test(err.message) ||
        Date.now() - (bot.lastAutonomousEntranceAttempt || 0) < 20000
    ) throw err;

    bot.lastAutonomousEntranceAttempt = Date.now();

    const entrances = findAutonomousEntrances(target);
    let passed = false;

    for (const entrance of entrances) {
        assertCurrent(patrolId);

        try {
            if (await passAutonomousEntrance(entrance, patrolId)) {
                passed = true;
                break;
            }
        } catch (entranceError) {
            assertCurrent(patrolId);
        }
    }

    if (!passed) throw err;

    await navigatePatrol();
}

    } catch (err) {
        if (
            patrolId === runId &&
            err.message !== 'FARM_CANCELLED'
        ) {
            console.log('[Patrol] Skipped:', err.message);
        }
} finally {
    bot.resourcePatrolling = false;

    if (patrolId === runId) {
            botState.farming = false;

            try {
                bot.pathfinder.setGoal(null);
            } catch (err) {}
        }

        running = false;
  if (bot.patrolLootPending) {
    bot.patrolLootPending = false;

    runFarmCycle().catch(err => {
        console.log('[Patrol] Task recovery error:', err.message);
    });
}
    }

    return;
}

if (bot.food >= 14 && !findNearestChest()) {
            if (Date.now() - lastNoChestNotice > 60000) {
                console.log(
                    '[Farming] No nearby chest. Skipping harvest.'
                );

                lastNoChestNotice = Date.now();
            }

            return;
        }

        running = true;

        const id = ++runId;
        botState.farming = true;

        try {
            bot.clearControlStates();
            bot.pathfinder.setMovements(defaultMove);

await gotoFarmGoal(
    new goals.GoalNear(
        crop.position.x,
        crop.position.y,
        crop.position.z,
        1
    ),
    id
);

            assertCurrent(id);

            const currentCrop = bot.blockAt(crop.position);

            if (!isMatureCrop(currentCrop)) return;

            const cropName = currentCrop.name;
            const cropPosition = currentCrop.position;

bot.farmHarvestBusy = true;

try {
    await selectToolForBlock(currentCrop, id);
    assertCurrent(id);

    await bot.dig(currentCrop, true);
    await wait(800);

    assertCurrent(id);

    await replantCrop(cropName, cropPosition, id);

    assertCurrent(id);

} finally {
    bot.farmHarvestBusy = false;
}

if (bot.food < 18 && hasEdibleFood()) {
    console.log('[Food] Harvest finished. Eating takes priority.');
    return;
}


            // Craft up to 3 bread for food.
            const wheatCount = bot.inventory.items()
                .filter(item => item.name === 'wheat')
                .reduce((sum, item) => sum + item.count, 0);

            const breadCount = bot.inventory.items()
                .filter(item => item.name === 'bread')
                .reduce((sum, item) => sum + item.count, 0);

            const breadToCraft = Math.min(
                Math.max(0, 3 - breadCount),
                Math.floor(wheatCount / 3)
            );

            if (breadToCraft > 0) {
                const table = bot.findBlock({
                    matching: block => block.name === 'crafting_table',
                    maxDistance: 16
                });

                if (table) {
                    try {
await gotoFarmGoal(
    new goals.GoalNear(
        table.position.x,
        table.position.y,
        table.position.z,
        2
    ),
    id
);

                        assertCurrent(id);

                        const currentTable = bot.blockAt(table.position);

                        if (currentTable?.name === 'crafting_table') {
                            const breadId = bot.registry.itemsByName.bread.id;

                            for (let i = 0; i < breadToCraft; i++) {
                                assertCurrent(id);

                                const recipe = bot.recipesFor(
                                    breadId, null, 1, currentTable
                                )[0];

                                if (!recipe) break;

bot.farmCraftBusy = true;

try {
    await bot.craft(recipe, 1, currentTable);
} finally {
    bot.farmCraftBusy = false;
};

                                assertCurrent(id);

                                console.log('[Farming] Crafted bread.');
                            }
                        }

                    } catch (err) {
                        assertCurrent(id);

                        console.log(
                            '[Farming] Bread crafting skipped:',
                            err.message
                        );
                    }
                }
            }

            assertCurrent(id);

bot.harvestBatchCount = (bot.harvestBatchCount || 0) + 1;

const freeAfterHarvest = bot.inventory.emptySlotCount?.() ?? 0;

if (
    bot.harvestBatchCount < 8 &&
    freeAfterHarvest > 4 &&
    findNearestCrop()
) {
    console.log(
        `[Farming] Harvest batch: ${bot.harvestBatchCount}/8. Continuing.`
    );

    return;
}

bot.harvestBatchCount = 0;

const sortedCount = await depositSortedFarmItems(id);

assertCurrent(id);

console.log(
    `[Farming] Harvested ${cropName}; stored ${sortedCount} surplus items.`
);

        } catch (err) {
            if (id === runId && err.message !== 'FARM_CANCELLED') {
                console.log('[Farming] Error:', err.message);
            }

        } finally {
            if (chestWindow) {
                const windowToClose = chestWindow;
                chestWindow = null;

                try {
                    await windowToClose.close();
                } catch (err) {}
            }

            if (id === runId) {
                botState.farming = false;

                try {
                    bot.pathfinder.setGoal(null);
                } catch (err) {}
            }

            running = false;
        }
    }
function findPatrolLoot() {
    const counts = Object.create(null);
    let foodCount = 0;

    for (const item of bot.inventory.items()) {
        counts[item.name] =
            (counts[item.name] || 0) + item.count;

        if (
            COLLECTABLE_FOOD.has(item.name) ||
            item.name === 'chicken'
        ) {
            foodCount += item.count;
        }
    }

    const dimension = String(bot.game?.dimension)
        .replace(/^minecraft:/, '');

    const home =
        bot.remoteSurvivalHome?.dimension === dimension
            ? bot.remoteSurvivalHome
            : config.home;

    if (!home?.enabled) return null;

    for (const entity of Object.values(bot.entities)) {
        if (
            entity.name !== 'item' ||
            !entity.position ||
            typeof entity.getDroppedItem !== 'function' ||
            Date.now() < (entity.foodRetryAfter || 0) ||
            Date.now() < (entity.patrolInterruptAfter || 0) ||
bot.entity.position.distanceTo(entity.position) >
    (bot.remoteSurvivalHome?.dimension === dimension ? 16 : 8) ||
            Math.hypot(
                entity.position.x - Number(home.x),
                entity.position.z - Number(home.z)
            ) >= 300
        ) continue;

        const wet = block =>
            !block ||
            resourceMove.liquids.has(block.type) ||
            block.getProperties?.()?.waterlogged === true;

        if (
            wet(bot.blockAt(entity.position)) ||
            wet(bot.blockAt(entity.position.offset(0, -0.5, 0)))
        ) continue;

        try {
            const item = entity.getDroppedItem();

            if (!item) continue;

            const needsFood = foodCount < 32 && (
                COLLECTABLE_FOOD.has(item.name) ||
                (
                    item.name === 'chicken' &&
                    (counts.chicken || 0) < 8
                )
            );

const needsMaterial =
Object.hasOwn(RESOURCE_TARGETS, item.name) &&
(
    bot.inventory.emptySlotCount() > 4 ||
    !STORAGE_BLOCKS.has(item.name)
) &&
    (
        bot.resourceExpedition === 'scheduled' &&
        /_log$/.test(item.name)
            ? Object.entries(counts).reduce(
                (sum, [name, count]) =>
                    /_log$/.test(name) ? sum + count : sum,
                0
            ) < 32
            : (counts[item.name] || 0) <
                RESOURCE_TARGETS[item.name]
    );

const needsTool =
    bot.inventory.emptySlotCount() > 4 &&
    needsDroppedTool(item);

if (needsFood || needsMaterial || needsTool) {
                return { entity, item };
            }
        } catch (err) {}
    }

    return null;
}
  let lastPatrolLootScan = 0;
let lastPatrolLootInterrupt = 0;

bot.checkPatrolInterrupt = () => {
    const now = Date.now();

    if (
        !running ||
        !bot.resourcePatrolling ||
        !botState.connected ||
        !botState.farming ||
        botState.manualCommandActive ||
        bot.farmCombatActive ||
        bot.farmAutoEating ||
        bot.farmRetreating ||
        bot.isSleeping ||
        bot.inventory.emptySlotCount() <= 0 ||
        now - lastPatrolLootScan < 1000 ||
        now - lastPatrolLootInterrupt < 15000
    ) return;

    lastPatrolLootScan = now;

    const loot = findPatrolLoot();

    if (!loot) return;

    lastPatrolLootInterrupt = now;
    loot.entity.patrolInterruptAfter = now + 30000;
    bot.patrolLootPending = true;

    console.log(
        '[Patrol] Paused for nearby ' + loot.item.name
    );

    cancelFarming();
};
let movementWatch = null;
let retryFarmAfter = 0;

const farmingInterval = addInterval(() => {
    const now = Date.now();
    const position = bot.entity?.position;
    const goal = bot.pathfinder?.goal;

    const watching =
        running &&
        botState.connected &&
        botState.farming &&
        !botState.manualCommandActive &&
        !bot.farmCombatActive &&
        !bot.farmRetreating &&
        !bot.farmAutoEating &&
        !bot.isSleeping &&
        position &&
        goal &&
bot.pathfinder.isMoving();

    if (!watching) {
        movementWatch = null;

    } else if (
        !movementWatch ||
        movementWatch.goal !== goal ||
        position.distanceTo(movementWatch.position) >= 0.75
    ) {
        movementWatch = {
            goal,
            position: position.clone(),
            since: now
        };

    } else if (now - movementWatch.since >= 24000) {
        console.log('[Movement] Stuck. Cancelling task and retrying later.');

        movementWatch = null;
        retryFarmAfter = now + 30000;

        cancelFarming();
        return;
    }

    if (now < retryFarmAfter) return;

    runFarmCycle().catch(err => {
        console.log('[Farming] Scan error:', err.message);
    });
}, 8000);

    bot.once('end', () => {
        cancelFarming();
        clearInterval(farmingInterval);

        if (botState.cancelFarming === cancelFarming) {
            botState.cancelFarming = null;
        }
    });

    console.log(
        '[Farming] Automatic crop detection enabled (16-block scan).'
    );
}


function chatModule(bot, defaultMove) {
  const memory = new Map();

  let lastReply = 0;
  let activity = 'Idle';
  let actionTimer = null;
  let practiceTimer = null;
  let resumePracticeTimeout = null;
let followActionId = 0;
let doorwayBusy = false;
let doorwayCheckAt = 0;
let doorwayLastPosition = null;
let doorwayRestore = null;
 function findOpenFollowDoor(player) {
    const pos = bot.entity?.position;
    const playerPos = player?.position;

    if (!pos || !playerPos || pos.distanceTo(playerPos) > 8) {
        return null;
    }

    const woodenDoor =
        /^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|bamboo|crimson|warped|pale_oak)_door$/;

    function usableDoor(block) {
        const props = block?.getProperties?.();

        return (
            block?.name.endsWith('_door') &&
            props?.half === 'lower' &&
            (props.open === true || woodenDoor.test(block.name))
        );
    }

    const doors = bot.findBlocks({
        matching: usableDoor,
        maxDistance: 3,
        count: 4
    });

    const isAir = block =>
        ['air', 'cave_air', 'void_air'].includes(block?.name);

    for (const doorPosition of doors) {
        const door = bot.blockAt(doorPosition);
        const props = door?.getProperties?.();

        if (
            !usableDoor(door) ||
            !['north', 'south', 'east', 'west'].includes(props.facing)
        ) continue;
        const axis = ['east', 'west'].includes(props.facing)
            ? 'x'
            : 'z';

        const sideAxis = axis === 'x' ? 'z' : 'x';
        const center = doorPosition.offset(0.5, 0, 0.5);

        const botSide = pos[axis] - center[axis];
        const playerSide = playerPos[axis] - center[axis];

        if (
            botSide * playerSide >= 0 ||
            Math.abs(playerSide) < 0.6 ||
            Math.abs(pos[sideAxis] - center[sideAxis]) > 0.7 ||
            Math.abs(playerPos[sideAxis] - center[sideAxis]) > 1.5 ||
            Math.abs(pos.y - center.y) > 0.7 ||
            Math.abs(playerPos.y - center.y) > 1
        ) continue;

        const direction = Math.sign(playerSide);

        const exit = doorPosition.offset(
            axis === 'x' ? direction : 0,
            0,
            axis === 'z' ? direction : 0
        );

        const floor = bot.blockAt(exit.offset(0, -1, 0));
        const doorFloor = bot.blockAt(
            doorPosition.offset(0, -1, 0)
        );

        const safeFloor = block =>
            block?.boundingBox === 'block' &&
            !/lava|magma_block|campfire|cactus|powder_snow|fire/.test(block.name);

        if (
            !isAir(bot.blockAt(exit)) ||
            !isAir(bot.blockAt(exit.offset(0, 1, 0))) ||
            !safeFloor(floor) ||
            !safeFloor(doorFloor)
        ) continue;

        return {
            doorPosition: doorPosition.clone(),
            target: exit.offset(0.5, 0, 0.5),
            axis,
            center: center[axis],
            direction
        };
    }

    return null;
}
  function doorwayCanMove() {
    return (
        botState.connected &&
        bot.entity?.position &&
        botState.manualCommandActive &&
        activity.startsWith('Following ') &&
        !botState.farming &&
        !bot.farmCombatActive &&
        !bot.farmAutoEating &&
        !bot.farmRetreating &&
        !bot.isSleeping
    );
}

function resumeDoorwayFollow() {
    const pending = doorwayRestore;

    if (!pending) return;

    if (
        pending.id !== followActionId ||
        activity !== 'Following ' + pending.username
    ) {
        doorwayRestore = null;
        return;
    }

    if (!doorwayCanMove()) return;

    const player = bot.players[pending.username]?.entity;

    if (!player?.position) return;

    bot.pathfinder.setMovements(defaultMove);
    bot.pathfinder.setGoal(
        new goals.GoalFollow(player, 2), true
    );

    doorwayRestore = null;
    doorwayLastPosition = null;
    doorwayCheckAt = Date.now();
}

async function passFollowDoor(player, passage) {
    const id = followActionId;
    const username = activity.slice('Following '.length);

    doorwayBusy = true;
    doorwayRestore = { id, username };

    try {
        bot.pathfinder.setGoal(null);
        bot.clearControlStates();

        console.log('[Follow] Doorway assistance active.');
const startDoor = bot.blockAt(passage.doorPosition);
const doorProps = startDoor?.getProperties?.();

if (!startDoor?.name.endsWith('_door')) return;

if (doorProps?.open !== true) {
    const woodenDoor =
        /^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|bamboo|crimson|warped|pale_oak)_door$/;

    if (
        !woodenDoor.test(startDoor.name) ||
        doorProps?.half !== 'lower' ||
        !doorwayCanMove()
    ) return;

    await bot.activateBlock(startDoor);

    for (let i = 0; i < 10; i++) {
        if (
            id !== followActionId ||
            !doorwayCanMove()
        ) return;

        const current = bot.blockAt(
            passage.doorPosition
        );

        if (current?.name !== startDoor.name) return;

        if (current.getProperties?.()?.open === true) {
            passage.openedByBot = true;
            console.log('[Follow] Opened wooden door.');
            break;
        }

        await bot.waitForTicks(1);
    }

    if (!passage.openedByBot) return;
}
        await bot.lookAt(
            passage.target.offset(0, 1.6, 0), true
        );

        const exit = passage.target.offset(-0.5, 0, -0.5);

        const isAir = block =>
            ['air', 'cave_air', 'void_air'].includes(block?.name);

        for (let tick = 0; tick < 40; tick++) {
            if (
                id !== followActionId ||
                !doorwayCanMove() ||
                !player.position ||
                bot.players[username]?.entity !== player
            ) break;

            const door = bot.blockAt(passage.doorPosition);

            if (
                !door?.name.endsWith('_door') ||
                door.getProperties?.()?.open !== true ||
                !isAir(bot.blockAt(exit)) ||
                !isAir(bot.blockAt(exit.offset(0, 1, 0)))
            ) break;

            const floor = bot.blockAt(exit.offset(0, -1, 0));

            if (
                floor?.boundingBox !== 'block' ||
                /lava|magma_block|campfire|cactus|powder_snow|fire/.test(floor.name)
            ) break;

            const pos = bot.entity.position;

if (
    (pos[passage.axis] - passage.center) *
    passage.direction >=
        (passage.openedByBot ? 0.95 : 0.65)
) break;

if (
    (player.position[passage.axis] - passage.center) *
    passage.direction <= 0.5
) break;

bot.setControlState('forward', true);
await bot.waitForTicks(1);
}

if (
    passage.openedByBot &&
    id === followActionId &&
    doorwayCanMove() &&
    (bot.entity.position[passage.axis] - passage.center) *
        passage.direction >= 0.95
) {
    bot.setControlState('forward', false);

    const door = bot.blockAt(passage.doorPosition);
    const center = passage.doorPosition.offset(0.5, 0, 0.5);

    const occupied = Object.values(bot.entities).some(entity =>
        entity.id !== bot.entity.id &&
        entity.name !== 'item' &&
        entity.position &&
        Math.abs(entity.position.x - center.x) < 0.9 &&
        Math.abs(entity.position.z - center.z) < 0.9 &&
        Math.abs(entity.position.y - center.y) < 2
    );

    if (
        !occupied &&
        door?.name === startDoor.name &&
        door.getProperties?.()?.open === true
    ) {
        await bot.activateBlock(door);
        await bot.waitForTicks(3);

        if (
            bot.blockAt(passage.doorPosition)
                ?.getProperties?.()?.open === false
        ) {
            console.log('[Follow] Closed wooden door.');
        }
    }
}

    } catch (err) {
        console.log(
            '[Follow] Doorway assistance stopped:',
            err.message
        );

    } finally {
        if (id === followActionId && botState.connected) {
            try {
                bot.setControlState('forward', false);
            } catch (err) {}
        }

        doorwayBusy = false;
        resumeDoorwayFollow();
    }
}
function clearCurrentAction() {
  followActionId++;
      bot.defendPlayer = null;
    bot.defendMovement = null;

doorwayLastPosition = null;
doorwayCheckAt = 0;
doorwayRestore = null;
    if (
        botState.farming &&
        typeof botState.cancelFarming === 'function'
    ) {
        botState.cancelFarming();
    }

    botState.manualCommandActive = false;
    clearTimeout(actionTimer);
    actionTimer = null;

    clearTimeout(resumePracticeTimeout);
    resumePracticeTimeout = null;

    if (practiceTimer) {
      clearInterval(practiceTimer);
      practiceTimer = null;
    }

    try {
      bot.pathfinder.setGoal(null);
      bot.clearControlStates();
    } catch (err) {
      console.log('[Companion] Cleanup error:', err.message);
    }

    if (activity !== 'Offline') activity = 'Idle';
  }

  function schedulePracticeResume(delay = 1000) {
    clearTimeout(resumePracticeTimeout);

    resumePracticeTimeout = setTimeout(() => {
      resumePracticeTimeout = null;

      if (
        bot &&
        botState.connected &&
        activity === 'Idle' &&
        !practiceTimer
      ) {
if (
    botState.farming ||
    bot.farmCombatActive ||
    bot.farmAutoEating ||
    bot.farmRetreating ||
    bot.farmChestBusy ||
    bot.farmCraftBusy ||
    bot.farmHarvestBusy
) {
    schedulePracticeResume();
    return;
}

startPractice();
      }
    }, delay);
  }

  function stopAction() {
    clearCurrentAction();
    schedulePracticeResume();
  }
bot.on('death', () => {
    clearCurrentAction();
    console.log('[Bot] Died. Previous task cleared.');
});

bot.on('spawn', () => {
    if (!botState.connected) return;

    bot.lastPatrolAttempt = 0;
    stopAction();
    console.log('[Bot] Respawned. Resuming automatic activities.');
});
  function startPractice(targetUsername = null) {
    if (targetUsername) {
      const target = bot.players[targetUsername]?.entity;

      if (
        !target ||
        !target.position ||
        target.position.distanceTo(bot.entity.position) > 10
      ) {
        targetUsername = null;
      }
    }

    clearCurrentAction();
    activity = 'Practicing';

    let sneaking = false;
    let practiceBusy = false;

    practiceTimer = setInterval(async () => {
if (
  !bot ||
  !botState.connected ||
  botState.farming ||
  botState.manualCommandActive ||
  bot.farmCombatActive ||
bot.farmAutoEating ||
bot.farmRetreating ||
bot.farmChestBusy ||
bot.farmCraftBusy ||
bot.farmHarvestBusy ||
bot.food < 14 ||
  activity !== 'Practicing' ||
  practiceBusy
) return;

      practiceBusy = true;

      try {
        if (targetUsername) {
          const nearby = bot.players[targetUsername]?.entity;

          if (
            !nearby ||
            !nearby.position ||
            nearby.position.distanceTo(bot.entity.position) > 10
          ) {
            console.log('[Companion] Player unavailable. Continuing solo practice.');
            targetUsername = null;
          }
        }

        await bot.look(
          bot.entity.yaw + (Math.random() - 0.5),
          bot.entity.pitch
        );

if (
  !bot ||
  !botState.connected ||
  botState.farming ||
  botState.manualCommandActive ||
  bot.farmCombatActive ||
bot.farmAutoEating ||
bot.farmRetreating ||
bot.farmChestBusy ||
bot.farmCraftBusy ||
bot.farmHarvestBusy ||
bot.food < 14 ||
activity !== 'Practicing'
) return;

bot.setControlState('sneak', false);

      } catch (err) {
        console.log('[Companion] Practice error:', err.message);
if (activity !== 'Offline' && botState.connected) {
    stopAction();
}

      } finally {
        practiceBusy = false;
      }

    }, 5000);

    console.log('[Companion] Continuous practice started.');
    return true;
  }

bot.cleanupCompanion = () => {
    activity = 'Offline';
    followActionId++;

    clearTimeout(actionTimer);
    clearTimeout(resumePracticeTimeout);
    clearInterval(practiceTimer);

    actionTimer = null;
    resumePracticeTimeout = null;
    practiceTimer = null;
};

bot.once('end', bot.cleanupCompanion);

bot.on('physicsTick', () => {
    if (doorwayBusy || !botState.connected) return;

    try {
        const now = Date.now();

        if (doorwayRestore) {
            if (now - doorwayCheckAt >= 1000) {
                doorwayCheckAt = now;
                resumeDoorwayFollow();
            }

            return;
        }

        if (!doorwayCanMove()) {
            doorwayLastPosition = null;
            return;
        }

        if (now - doorwayCheckAt < 2000) return;

        doorwayCheckAt = now;

        const position = bot.entity.position.clone();
        const previous = doorwayLastPosition;

        doorwayLastPosition = position;

        if (
            !previous ||
            position.distanceTo(previous) >= 0.4
        ) return;

        const username = activity.slice('Following '.length);
        const player = bot.players[username]?.entity;

        if (
            !player?.position ||
            position.distanceTo(player.position) <= 2.5
        ) return;

        const passage = findOpenFollowDoor(player);

        if (!passage) return;

        passFollowDoor(player, passage).catch(err => {
            console.log('[Follow] Doorway error:', err.message);
        });

    } catch (err) {
        console.log('[Follow] Doorway check error:', err.message);
    }
});
  // Start autonomous practice immediately.
  startPractice();

  bot.on('chat', async (username, message) => {
    if (username === bot.username) return;

    if (!/\b(mingmingramsey|ai_bot|ai)\b/i.test(message)) return;

let q = message
    .replace(/\b(mingmingramsey|ai_bot|ai)\b/gi, ' ')
    .toLowerCase()
    .replace(/[.,:!?;_-]/g, ' ')
    .replace(/\b(please|kindly)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

q = q
    .replace(/^(hey|hello|hi)\s+/, '')
    .replace(/^(can|could|would|will)\s+you\s+/, '')
    .replace(/\s+(right now|now|thanks|thank you|for me)$/, '')
    .trim();

const aliases = {
    follow: 'follow me',
    followme: 'follow me',
    startfollowing: 'follow me',
    startfollowingme: 'follow me',

    defend: 'defend me',
    defendme: 'defend me',
    protect: 'defend me',
    protectme: 'defend me',
    guard: 'defend me',
    guardme: 'defend me',
    bodyguard: 'defend me',

    come: 'come here',
    comehere: 'come here',
    cometome: 'come here',
    comeover: 'come here',
    comecloser: 'come here',

    look: 'look at me',
    lookatme: 'look at me',
    faceme: 'look at me',

    attackzombie: 'attack zombie',
    attackthezombie: 'attack zombie',

    stop: 'stop',
    cancel: 'stop',
    stopmoving: 'stop',
    stopfollowing: 'stop',
    stopfollowingme: 'stop',
    stopdefending: 'stop',
    stopdefendingme: 'stop',
    stopattacking: 'stop',

    practice: 'practice',
    practise: 'practice',
    startpractice: 'practice',
    resumepractice: 'practice',

    status: 'status',
    checkstatus: 'status',
    whatareyoudoing: 'status',
    settings: 'settings',

    control: 'controls',
    controls: 'controls',
    command: 'controls',
    commands: 'controls',
    showcommands: 'controls',
    listcommands: 'controls',
    help: 'help',
    helpme: 'help'
};

const compact = q.replace(/\s+/g, '');

if (Object.hasOwn(aliases, compact)) {
    q = aliases[compact];
}

    if (q === 'stop') {
      stopAction();
      bot.chat('Stopped. I will resume autonomous practice while idle.');
      return;
    }
const taskCommands = [
    'follow me', 'defend me', 'come here',
    'look at me', 'attack zombie', 'practice'
];

if (taskCommands.includes(q)) {
const urgentTask = bot.farmRetreating
    ? 'escaping danger'
    : bot.farmCombatActive
        ? 'defending myself'
        : bot.farmAutoEating
            ? 'eating'
            : bot.farmChestBusy
                ? 'using storage or a furnace'
                : bot.farmCraftBusy
                    ? 'crafting or changing equipment'
                    : bot.farmHarvestBusy
                        ? 'finishing a resource task'
                        : null;

    if (urgentTask) {
        if (Date.now() - lastReply < 3000) return;
        lastReply = Date.now();

        bot.chat(
            'I am ' + urgentTask + '. Please try again shortly.'
        );
        return;
    }
}
    if (Date.now() - lastReply < 3000) return;
    lastReply = Date.now();

    const player = bot.players[username]?.entity;
    let reply = '';
    let topic = '';

    try {
if (q === 'sleep') {
    if (bot.isSleeping) {
        bot.chat('I am already sleeping.');
        return;
    }

    if (
        bot.health <= 0 ||
        bot.farmCombatActive ||
        bot.farmRetreating ||
        bot.farmAutoEating ||
        bot.farmChestBusy ||
        bot.farmCraftBusy ||
        bot.farmHarvestBusy
    ) {
        bot.chat('I am busy or it is unsafe to sleep.');
        return;
    }

    if (
        String(bot.game?.dimension).replace(/^minecraft:/, '') !==
        'overworld'
    ) {
        bot.chat('I can only use a bed in the Overworld.');
        return;
    }

    const bed = bot.findBlock({
        matching: block => block.name.endsWith('_bed'),
        maxDistance: 16
    });

    if (!bed) {
        bot.chat('No nearby bed found.');
        return;
    }

    clearCurrentAction();

    const sleepId = followActionId;
    activity = 'Going to bed';
    botState.manualCommandActive = true;

    try {
        bot.pathfinder.setMovements(defaultMove);

let navigationTimer;

try {
    await Promise.race([
        bot.pathfinder.goto(
            new goals.GoalNear(
                bed.position.x,
                bed.position.y,
                bed.position.z,
                2
            )
        ),
        new Promise((resolve, reject) => {
            navigationTimer = setTimeout(() => {
                reject(new Error('Bed navigation timed out'));
            }, 30000);
        })
    ]);
} finally {
    clearTimeout(navigationTimer);
}

        if (sleepId !== followActionId || !botState.connected) return;

        if (bot.farmCombatActive || bot.farmAutoEating) {
            throw new Error('Unsafe to sleep');
        }

        const currentBed = bot.blockAt(bed.position);

        if (!currentBed || !bot.isABed(currentBed)) {
            throw new Error('Bed unavailable');
        }

        await bot.sleep(currentBed);

        if (sleepId !== followActionId) {
            if (bot.isSleeping) await bot.wake();
            return;
        }

        if (!bot.isSleeping) {
            stopAction();
            reply = 'I am awake.';
        } else {
            activity = 'Sleeping';

            bot.once('wake', () => {
                if (
                    sleepId === followActionId &&
                    activity === 'Sleeping'
                ) stopAction();
            });

            reply = 'Sleeping now.';
        }

    } catch (err) {
        if (sleepId === followActionId) {
            stopAction();
            reply = 'Could not sleep: ' + err.message;
        }
    }

} else if (q === 'wake' || q === 'wake up') {
    if (bot.isSleeping) {
        await bot.wake();
    }

    if (
        activity === 'Sleeping' ||
        activity === 'Going to bed'
    ) {
        stopAction();
    }

    reply = 'I am awake.';

} else if (q === 'follow me' || q === 'defend me') {
        if (!player) {
          bot.chat('I cannot see you.');
          return;
        }

        clearCurrentAction();

        bot.pathfinder.setMovements(defaultMove);
        bot.pathfinder.setGoal(
          new goals.GoalFollow(player, 2), true
        );

activity = 'Following ' + username;
botState.manualCommandActive = true;
bot.defendPlayer = q === 'defend me' ? username : null;

reply = bot.defendPlayer
    ? 'Defend mode selected. Following you.'
    : 'I will follow you until you tell me to stop!';

      } else if (q === 'come here') {
        if (!player) {
          bot.chat('I cannot see you.');
          return;
        }

        clearCurrentAction();

        const p = player.position;

        bot.pathfinder.setMovements(defaultMove);
        bot.pathfinder.setGoal(
          new goals.GoalNear(
            Math.floor(p.x),
            Math.floor(p.y),
            Math.floor(p.z),
            2
          )
        );

activity = 'Walking';
botState.manualCommandActive = true;
        actionTimer = setTimeout(stopAction, 30000);
        reply = 'Coming to you!';

      } else if (q === 'look at me') {
        if (!player) {
          bot.chat('I cannot see you.');
          return;
        }

        clearCurrentAction();
activity = 'Looking';
botState.manualCommandActive = true;

        await bot.lookAt(
          player.position.offset(0, 1.6, 0)
        );

        if (activity === 'Looking') {
          activity = 'Idle';
          schedulePracticeResume();
        }

        reply = 'I am looking at you.';

      } else if (q === 'attack zombie') {
        clearCurrentAction();
activity = 'Attacking';
botState.manualCommandActive = true;

        const zombie = bot.nearestEntity(e =>
          e.name === 'zombie' &&
          e.position &&
          e.position.distanceTo(bot.entity.position) <= 3
        );

        if (!zombie) {
          activity = 'Idle';
          schedulePracticeResume();
          bot.chat('No nearby zombie.');
          return;
        }

        await bot.lookAt(
          zombie.position.offset(0, 1, 0)
        );

        const target = bot.entityAtCursor(3.5);

        if (
          target &&
          target.id === zombie.id &&
          target.type !== 'player'
        ) {
          bot.attack(zombie);
          reply = 'Attacked the zombie!';
        } else {
          reply = 'Attack cancelled. Target is not clear.';
        }

        if (activity === 'Attacking') {
          activity = 'Idle';
          schedulePracticeResume();
        }

      } else if (q === 'practice') {
        startPractice(player ? username : null);
        reply = 'Continuous practice started.';

      } else if (q.includes('status')) {
let task = activity;

if (bot.health <= 0) {
    task = 'Waiting to respawn';
} else if (bot.farmRetreating) {
    task = 'Emergency retreat';
} else if (bot.farmAutoEating) {
    task = 'Eating';
} else if (bot.farmCombatActive) {
    task = 'Hostile nearby - self-defense';
} else if (bot.isSleeping) {
    task = 'Sleeping';
} else if (bot.resourceReturningHome) {
    task = 'Returning home';
} else if (bot.resourceHunting) {
    task = 'Hunting for food';
} else if (bot.resourceWoodcutting) {
    task = 'Harvesting wood';
} else if (doorwayBusy) {
    task = 'Passing through door';
} else if (botState.manualCommandActive) {
    task = bot.defendPlayer
        ? 'Defending ' + bot.defendPlayer
        : activity;
} else if (bot.farmHarvestBusy) {
    task = 'Harvesting or replanting';
} else if (bot.farmCraftBusy) {
    task = 'Crafting or equipping';
} else if (bot.farmChestBusy) {
    task = 'Organizing or checking chest';
} else if (bot.autonomousDoorwayMoving) {
    task = 'Passing through entrance';
} else if (bot.resourcePatrolling) {
    task = bot.resourceExpedition
        ? 'Gathering expedition: ' + bot.resourceExpedition
        : 'Patrolling';
} else if (botState.farming) {
    task = 'Automatic work';
} else if (bot.food < 14) {
    task = 'Low food - practice paused';
} else if (bot.cookingJob) {
    task = 'Waiting for furnace';
}

const health = Math.round(bot.health * 10) / 10;
const food = bot.food;
const slots = bot.inventory.emptySlotCount();
const held = bot.heldItem?.name || 'empty hand';
const p = bot.entity?.position;

const location = p
    ? 'X ' + Math.floor(p.x) +
      ' Y ' + Math.floor(p.y) +
      ' Z ' + Math.floor(p.z)
    : 'Unknown';

const mode =
    bot.remoteSurvivalHome?.dimension ===
        String(bot.game?.dimension).replace(/^minecraft:/, '')
        ? 'Remote survival'
        : 'Normal';

reply =
    'Mode: ' + mode +
    ' | Task: ' + task +
    ' | HP: ' + health + '/20' +
    ' | Hunger: ' + food + '/20' +
    ' | Free slots: ' + slots +
    ' | Holding: ' + held +
    ' | ' + location;
const awareness = bot.hostileAwareness;

reply += awareness
    ? ' | Hostile: ' + awareness.name +
      ' (' + Math.round(awareness.distance) + 'b)' +
      (
          Number.isFinite(awareness.playerDistance)
              ? ' Player: ' +
                Math.round(awareness.playerDistance) + 'b'
              : ''
      )
    : ' | Hostiles: None';

  if (mode === 'Remote survival') {
    const camp = bot.remoteSurvivalHome;
    const distance = p
        ? Math.round(Math.hypot(p.x - camp.x, p.z - camp.z))
        : 'Unknown';

    bot.chat(
        'Remote camp: X ' + camp.x +
        ' Y ' + camp.y +
        ' Z ' + camp.z +
        ' | Distance: ' + distance + ' blocks' +
        ' | Expedition: ' + (bot.resourceExpedition || 'None')
    );
}
      } else if (q.includes('settings')) {
        reply = 'Chat: ON | Command controls: ON | Autonomous practice: Continuous while idle';

      } else if (
        q.includes('controls') ||
        q.includes('commands') ||
        q.includes('help')
      ) {
reply = 'Commands: follow, defend, protect, come, stop, look, attack zombie, practice, sleep, wake up, status, settings, help.';

      } else if (/\b(hi|hello|hey)\b/.test(q)) {
        reply = `Hello, ${username}!`;

      } else if (q.includes('your name')) {
        reply = 'My name is mingmingramsey!';

      } else if (q.includes('how are you')) {
        reply = 'All systems operational!';

      } else if (q.includes('diamond')) {
        topic = 'diamond';
        reply = 'Try mining near Y=-59 for diamonds.';

      } else if (q.includes('iron')) {
        topic = 'iron';
        reply = 'Try mining around Y=16 for iron.';

      } else if (q.includes('nether')) {
        reply = 'Build an obsidian portal and light it.';

      } else if (q.includes('food')) {
        reply = 'Grow crops or cook food to restore hunger.';

      } else if (q.includes('coordinates')) {
        reply = 'Press F3 to see your coordinates.';

      } else if (q.includes('thank')) {
        reply = 'You are welcome!';

      } else if (
        q.includes('how') &&
        memory.get(username) === 'diamond'
      ) {
        reply = 'Use an iron pickaxe or better.';

      } else {
        reply = 'I have not learned that answer yet.';
      }

      if (topic) {
        if (!memory.has(username) && memory.size >= 20) {
          memory.delete(memory.keys().next().value);
        }

        memory.set(username, topic);
      }

      if (reply) bot.chat(reply);

    } catch (err) {
      console.log('[Companion] Error:', err.message);

      if (activity !== 'Offline') {
        stopAction();
      }
    }
  });
}

function sendDiscordWebhook(content, color = 0x0099ff) {
  if (!config.discord?.enabled || !config.discord?.webhookUrl || config.discord.webhookUrl.includes('YOUR_DISCORD')) return;

  const now = Date.now();
  if (now - lastDiscordSend < DISCORD_RATE_LIMIT_MS) {
    console.log('[Discord] Rate limited - skipping webhook');
    return;
  }
  lastDiscordSend = now;

  const protocol = config.discord.webhookUrl.startsWith('https') ? https : http;
  const urlParts = new URL(config.discord.webhookUrl);

  const payload = JSON.stringify({
    username: config.name,
    embeds: [{
      description: content,
      color: color,
      timestamp: new Date().toISOString(),
      footer: { text: config.name }
    }]
  });

  const options = {
    hostname: urlParts.hostname,
    port: 443,
    path: urlParts.pathname + urlParts.search,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',

      'Content-Length': Buffer.byteLength(payload, 'utf8')
    }
  };

  const req = protocol.request(options, (res) => {
    res.resume();
  });

  req.on('error', (e) => {
    console.log(`[Discord] Webhook error: ${e.message}`);
  });

  req.write(payload);
  req.end();
}

process.on('uncaughtException', (err) => {
  const msg = err.message || 'Unknown';
  console.log(`[FATAL] Uncaught Exception: ${msg}`);
  if (err?.stack) {
    console.error(err.stack);
}
  pushError({ type: 'uncaught', message: msg, time: Date.now() });

  const isNetworkError = msg.includes('PartialReadError') || msg.includes('ECONNRESET') ||
    msg.includes('EPIPE') || msg.includes('ETIMEDOUT') || msg.includes('timed out') ||
    msg.includes('write after end') || msg.includes('This socket has been ended');

  clearAllIntervals();
  botState.connected = false;
  try {
    bot?.cleanupCompanion?.();
} catch (cleanupError) {
    console.log('[Cleanup] Companion:', cleanupError.message);
}

try {
    if (bot && typeof botState.cancelFarming === 'function') {
        botState.cancelFarming();
    }
} catch (cleanupError) {
    console.log('[Cleanup] Farming:', cleanupError.message);
}

botState.manualCommandActive = false;
botState.farming = false;

  if (isReconnecting) {
    console.log('[FATAL] isReconnecting was stuck - resetting');
    isReconnecting = false;
    if (reconnectTimeoutId) { clearTimeout(reconnectTimeoutId); reconnectTimeoutId = null; }
  }

  setTimeout(() => scheduleReconnect(), isNetworkError ? 5000 : 10000);
});

process.on('unhandledRejection', (reason) => {
  console.log(`[FATAL] Unhandled Rejection: ${reason}`);
  pushError({ type: 'rejection', message: String(reason), time: Date.now() });
});

process.once('SIGTERM', () => process.exit(0));
process.once('SIGINT', () => process.exit(0));

console.log('='.repeat(50));
console.log('  Minecraft AFK Bot - Fixed Edition');
console.log('='.repeat(50));
console.log(`Server:         ${config.server.ip}:${config.server.port}`);
console.log(`Bot Username:   ${process.env.BOT_USERNAME || config['bot-account'].username}`);
console.log(`Auto-Reconnect: ${config.utils['auto-reconnect'] ? 'Enabled' : 'Disabled'}`);
console.log('='.repeat(50));

createBot();
