/**
 * @name ChatLogger
 * @version 1.0.0
 * @description Log chat in JSON file
 * @author Simuss
 * @source https://github.com/SalivionR/ChatLogger
 */

const { join, resolve } = require('path');
const { existsSync, mkdirSync, writeFileSync, readFileSync } = require('fs');

const MAX_ENTRIES_PER_FILE = 10000;

module.exports = class ChatLogger {
  constructor() {
    this.logs = new Map();
    
    // Правильный путь для BetterDiscord
    this.logDirectory = resolve(join(BdApi.Plugins.folder, '..', 'PluginData', 'ChatLogger'));
    
    if (!existsSync(this.logDirectory)) {
      mkdirSync(this.logDirectory, { recursive: true, mode: 0o700 });
    }
  }

  async start() {
    // Используем BdApi вместо прямого импорта
    const MessageActions = await BdApi.Webpack.getModule(['sendMessage', 'editMessage']);
    const ChannelStore = await BdApi.Webpack.getModule(['getChannel']);
    const UserStore = await BdApi.Webpack.getModule(['getCurrentUser', 'getUser']);

    BdApi.Patcher.instead('ChatLogger', MessageActions, 'sendMessage', (args, original) => {
      const [channelId, message] = args;
      const channel = ChannelStore.getChannel(channelId);
      
      if (channel && message && message.content) {
        this.logMessage(channel, UserStore.getCurrentUser(), message.content);
      }
      
      return original(...args);
    });

    const MessageDispatcher = await BdApi.Webpack.getModule(['dispatch']);
    if (MessageDispatcher && MessageDispatcher.dispatch) {
      BdApi.Patcher.instead('ChatLogger', MessageDispatcher, 'dispatch', (args, original) => {
        const [action] = args;
        
        if (action.type === 'MESSAGE_CREATE' && action.message) {
          const channel = ChannelStore.getChannel(action.message.channel_id);
          const user = UserStore.getUser(action.message.author.id);
          
          if (channel && user && action.message.content) {
            this.logMessage(channel, user, action.message.content);
          }
        }
        
        return original(...args);
      });
    }

    this.log('Плагин ChatLogger запущен');
  }

  stop() {
    this.saveAllLogs();
    BdApi.Patcher.unpatchAll('ChatLogger');
  }

  logMessage(channel, user, content) {
    const timestamp = new Date().toISOString();
    const logEntry = {
      user: user.username,
      timestamp,
      content,
      channel: channel.name
    };

    if (!this.logs.has(channel.id)) {
      this.logs.set(channel.id, []);
    }
    
    this.logs.get(channel.id).push(logEntry);
    
    if (this.logs.get(channel.id).length >= 10 || content.length > 100) {
      this.saveChannelLog(channel.id);
    }
  }

  saveChannelLog(channelId) {
    if (!this.logs.has(channelId) || this.logs.get(channelId).length === 0) {
      return;
    }

    // Validate channelId to prevent path traversal (Discord IDs are numeric snowflakes)
    if (!/^\d+$/.test(String(channelId))) {
      console.error(`[ChatLogger] Invalid channelId rejected: ${channelId}`);
      return;
    }

    const channelLogs = this.logs.get(channelId);
    const logFileName = resolve(join(this.logDirectory, `channel_${channelId}.json`));

    // Ensure resolved path stays inside the log directory
    if (!logFileName.startsWith(this.logDirectory)) {
      console.error(`[ChatLogger] Path traversal blocked: ${logFileName}`);
      return;
    }
    
    try {
      let existingLogs = [];
      if (existsSync(logFileName)) {
        const data = readFileSync(logFileName, 'utf8');
        const parsed = JSON.parse(data);
        existingLogs = Array.isArray(parsed) ? parsed : [];
      }
      
      const updatedLogs = [...existingLogs, ...channelLogs].slice(-MAX_ENTRIES_PER_FILE);
      
      writeFileSync(logFileName, JSON.stringify(updatedLogs, null, 2), { mode: 0o600 });
      
      // Only clear buffer after a successful write
      this.logs.set(channelId, []);
      
      this.log(`Логи для канала ${channelId} сохранены (${updatedLogs.length} записей)`);
    } catch (error) {
      console.error('[ChatLogger] Ошибка при сохранении логов:', error);
    }
  }

  saveAllLogs() {
    for (const [channelId] of this.logs) {
      this.saveChannelLog(channelId);
    }
  }

  log(message) {
    console.log(`%c[ChatLogger]%c ${message}`, 'color: #3a71c1; font-weight: 700;', '');
  }
};