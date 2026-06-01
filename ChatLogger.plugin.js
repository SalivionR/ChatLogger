/**
 * @name ChatLogger
 * @version 1.1.0
 * @description Log chat in JSON file
 * @author Simuss
 * @source https://github.com/SalivionR/ChatLogger
 */

const { join } = require('path');
const { existsSync, mkdirSync, writeFileSync, readFileSync } = require('fs');

module.exports = class ChatLogger {
  constructor() {
    this.logs = new Map();
    this.logDirectory = join(BdApi.Plugins.folder, '..', 'PluginData', 'ChatLogger');
    this.ensureDirectory(this.logDirectory);
  }

  // --- Shared Utilities ---

  ensureDirectory(dirPath) {
    if (!existsSync(dirPath)) {
      mkdirSync(dirPath, { recursive: true });
    }
  }

  readJsonFile(filePath) {
    if (!existsSync(filePath)) return [];
    try {
      return JSON.parse(readFileSync(filePath, 'utf8'));
    } catch {
      return [];
    }
  }

  writeJsonFile(filePath, data) {
    writeFileSync(filePath, JSON.stringify(data, null, 2));
  }

  getChannelLogs(channelId) {
    if (!this.logs.has(channelId)) {
      this.logs.set(channelId, []);
    }
    return this.logs.get(channelId);
  }

  patchMessageAction(target, method, extractMessageData) {
    BdApi.Patcher.instead('ChatLogger', target, method, (args, original) => {
      const data = extractMessageData(args);
      if (data) {
        this.logMessage(data.channel, data.user, data.content);
      }
      return original(...args);
    });
  }

  // --- Core Logic ---

  async start() {
    const MessageActions = await BdApi.Webpack.getModule(['sendMessage', 'editMessage']);
    const ChannelStore = await BdApi.Webpack.getModule(['getChannel']);
    const UserStore = await BdApi.Webpack.getModule(['getCurrentUser', 'getUser']);

    this.patchMessageAction(MessageActions, 'sendMessage', ([channelId, message]) => {
      const channel = ChannelStore.getChannel(channelId);
      const user = UserStore.getCurrentUser();
      if (channel && message?.content) {
        return { channel, user, content: message.content };
      }
      return null;
    });

    const MessageDispatcher = await BdApi.Webpack.getModule(['dispatch']);
    if (MessageDispatcher?.dispatch) {
      this.patchMessageAction(MessageDispatcher, 'dispatch', ([action]) => {
        if (action.type === 'MESSAGE_CREATE' && action.message) {
          const channel = ChannelStore.getChannel(action.message.channel_id);
          const user = UserStore.getUser(action.message.author.id);
          if (channel && user && action.message.content) {
            return { channel, user, content: action.message.content };
          }
        }
        return null;
      });
    }

    this.log('Плагин ChatLogger запущен');
  }

  stop() {
    this.saveAllLogs();
    BdApi.Patcher.unpatchAll('ChatLogger');
  }

  logMessage(channel, user, content) {
    const logEntry = {
      user: user.username,
      timestamp: new Date().toISOString(),
      content,
      channel: channel.name
    };

    const channelLogs = this.getChannelLogs(channel.id);
    channelLogs.push(logEntry);

    if (channelLogs.length >= 10 || content.length > 100) {
      this.saveChannelLog(channel.id);
    }
  }

  saveChannelLog(channelId) {
    const channelLogs = this.getChannelLogs(channelId);
    if (channelLogs.length === 0) return;

    const logFilePath = join(this.logDirectory, `channel_${channelId}.json`);

    try {
      const existingLogs = this.readJsonFile(logFilePath);
      const updatedLogs = [...existingLogs, ...channelLogs];
      this.writeJsonFile(logFilePath, updatedLogs);
      this.logs.set(channelId, []);
      this.log(`Логи для канала ${channelId} сохранены (${updatedLogs.length} записей)`);
    } catch (error) {
      console.error('Ошибка при сохранении логов:', error);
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