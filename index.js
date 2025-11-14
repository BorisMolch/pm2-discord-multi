'use strict';
var pm2 = require('pm2');
var pmx = require('pmx');
var request = require('request');
var stripAnsi = require('strip-ansi');

// Get the configuration from PM2
var conf = pmx.initModule();

// Parse process_webhooks JSON string if provided
var processWebhooks = {};
if (conf.process_webhooks) {
  try {
    processWebhooks = JSON.parse(conf.process_webhooks);
  } catch (e) {
    console.error("Error parsing process_webhooks JSON:", e.message);
  }
}

// initialize buffer and queue_max opts
// buffer seconds can be between 1 and 5
conf.buffer_seconds = (conf.buffer_seconds > 0 && conf.buffer_seconds < 5) ? conf.buffer_seconds : 1;

// queue max can be between 10 and 100
conf.queue_max = (conf.queue_max > 10 && conf.queue_max <= 100) ? conf.queue_max : 100;

// create the message queue
var messages = [];

// create the suppressed object for sending suppression messages
var suppressed = {
  isSuppressed: false,
  date: new Date().getTime()
};


// Function to send event to Discord's Incoming Webhook
function sendToDiscord(message) {

  var description = message.description;
  var webhookUrl = message.webhookUrl;

  // If a Discord URL is not set, we do not want to continue and nofify the user that it needs to be set
  if (!webhookUrl) {
    return console.error("There is no Discord URL set for process: " + message.name);
  }

  // Discord has a 2000 character limit for content
  var maxLength = 1950; // Leave some room for safety
  var truncatedDescription = description;
  if (description.length > maxLength) {
    truncatedDescription = description.substring(0, maxLength) + "\n\n... (message truncated)";
  }

  // The JSON payload to send to the Webhook
  var payload = {
    "content" : truncatedDescription
  };

  // Options for the post request
  var options = {
    method: 'post',
    body: payload,
    json: true,
    url: webhookUrl
  };

  // Finally, make the post request to the Discord Incoming Webhook
  request(options, function(err, res, body) {
    if (err) {
      return console.error("Discord webhook request error:", err);
    }
    /* A successful POST to Discord's webhook responds with a 204 NO CONTENT */
    if (res.statusCode !== 204) {
      console.error("Discord webhook error - Status:", res.statusCode, "Body:", body, "URL:", webhookUrl.substring(0, 50) + "...");
    }
  });
}

// Function to get the next buffer of messages (buffer length = 1s)
function bufferMessage() {
  var nextMessage = messages.shift();

  if (!conf.buffer) { return nextMessage; }

  nextMessage.buffer = [nextMessage.description];

  // continue shifting elements off the queue while they are the same event and 
  // timestamp so they can be buffered together into a single request
  while (messages.length && 
    (messages[0].timestamp >= nextMessage.timestamp && 
      messages[0].timestamp < (nextMessage.timestamp + conf.buffer_seconds)) && 
    messages[0].event === nextMessage.event) {

    // append description to our buffer and shift the message off the queue and discard it
    nextMessage.buffer.push(messages[0].description);
    messages.shift();
  }

  // join the buffer with newlines
  nextMessage.description = nextMessage.buffer.join("\n");

  // delete the buffer from memory
  delete nextMessage.buffer;

  return nextMessage;
}

// Function to process the message queue
function processQueue() {

  // If we have a message in the message queue, removed it from the queue and send it to discord
  if (messages.length > 0) {
    sendToDiscord(bufferMessage());
  }

  // If there are over conf.queue_max messages in the queue, send the suppression message if it has not been sent and delete all the messages in the queue after this amount (default: 100)
  if (messages.length > conf.queue_max) {
    if (!suppressed.isSuppressed) {
      suppressed.isSuppressed = true;
      suppressed.date = new Date().getTime();
      var webhookUrl = conf.discord_url || Object.values(processWebhooks)[0];
      if (webhookUrl) {
        sendToDiscord({
            name: 'pm2-discord-multi',
            event: 'suppressed',
            description: 'Messages are being suppressed due to rate limiting.',
            webhookUrl: webhookUrl
        });
      }
    }
    messages.splice(conf.queue_max, messages.length);
  }

  // If the suppression message has been sent over 1 minute ago, we need to reset it back to false
  if (suppressed.isSuppressed && suppressed.date < (new Date().getTime() - 60000)) {
    suppressed.isSuppressed = false;
  }

  // Wait 10 seconds and then process the next message in the queue
  setTimeout(function() {
    processQueue();
  }, 10000);
}

// Function to get webhook URL for a process
function getWebhookForProcess(processName) {
  // First check if there's a per-process webhook configured
  if (processWebhooks[processName]) {
    return processWebhooks[processName];
  }
  // Fall back to the default discord_url
  return conf.discord_url;
}

function createMessage(data, eventName, altDescription) {
  // we don't want to output pm2-discord-multi's logs
  if (data.process.name === 'pm2-discord-multi' || data.process.name === 'pm2-discord') {
    return;
  }

  var processName = data.process.name;

  // if a specific process name was specified then we check to make sure only
  // that process gets output
  if (conf.process_name !== null && processName !== conf.process_name) {
    return;
  }

  // Check if this process has a webhook configured (either per-process or default)
  var webhookUrl = getWebhookForProcess(processName);
  if (!webhookUrl) {
    // Skip if no webhook is configured for this process
    return;
  }

  var msg = altDescription || data.data;
  if (typeof msg === "object") {
    msg = JSON.stringify(msg);
  }

  messages.push({
    name: processName,
    event: eventName,
    description: stripAnsi(msg),
    timestamp: Math.floor(Date.now() / 1000),
    webhookUrl: webhookUrl
  });
}

// Start listening on the PM2 BUS
pm2.launchBus(function(err, bus) {

    // Listen for process logs
    if (conf.log) {
      bus.on('log:out', function(data) {
        createMessage(data, 'log');
      });
    }

    // Listen for process errors
    if (conf.error) {
      bus.on('log:err', function(data) {
        createMessage(data, 'error');
      });
    }

    // Listen for PM2 kill
    if (conf.kill) {
      bus.on('pm2:kill', function(data) {
        // For PM2 kill events, use the first available webhook
        var webhookUrl = conf.discord_url || Object.values(processWebhooks)[0];
        if (webhookUrl) {
          messages.push({
            name: 'PM2',
            event: 'kill',
            description: data.msg,
            timestamp: Math.floor(Date.now() / 1000),
            webhookUrl: webhookUrl
          });
        }
      });
    }

    // Listen for process exceptions
    if (conf.exception) {
      bus.on('process:exception', function(data) {
        createMessage(data, 'exception');
      });
    }

    // Listen for PM2 events
    bus.on('process:event', function(data) {
      if (!conf[data.event]) { return; }
      var msg = 'The following event has occured on the PM2 process ' + data.process.name + ': ' + data.event;
      createMessage(data, data.event, msg);
    });

    // Start the message processing
    processQueue();

});
