/**
 * @name ChatLogger
 * @version 1.0.1
 * @description Log chat in JSON file
 * @author Simuss
 * @source https://github.com/SalivionR/ChatLogger
 */

const { join } = require('path');
const { existsSync, mkdirSync, writeFileSync, readFileSync } = require('fs');

module.exports = class ChatLogger {
  constructor() {
    this.logs = new Map();
    
    // Правильный путь для BetterDiscord
    this.logDirectory = join(BdApi.Plugins.folder, '..', 'PluginData', 'ChatLogger');
    
    try {
      if (!existsSync(this.logDirectory)) {
        mkdirSync(this.logDirectory, { recursive: true });
      }
    } catch (error) {
      BdApi.UI.showToast('ChatLogger: failed to create log directory', { type: 'error' });
      console.error('[ChatLogger] Failed to create log directory:', error);
    }
  }

  async start() {
    try {
      const MessageActions = await BdApi.Webpack.getModule(['sendMessage', 'editMessage']);
      const ChannelStore = await BdApi.Webpack.getModule(['getChannel']);
      const UserStore = await BdApi.Webpack.getModule(['getCurrentUser', 'getUser']);

      if (!MessageActions || !ChannelStore || !UserStore) {
        const missing = [
          !MessageActions && 'MessageActions',
          !ChannelStore && 'ChannelStore',
          !UserStore && 'UserStore',
        ].filter(Boolean).join(', ');
        BdApi.UI.showToast(`ChatLogger: required modules not found (${missing})`, { type: 'error' });
        console.error(`[ChatLogger] Required modules not found: ${missing}`);
        return;
      }

      this._patchSendMessage(MessageActions, ChannelStore, UserStore);
      this._patchDispatcher(ChannelStore, UserStore);

      this.log('Плагин ChatLogger запущен');
    } catch (error) {
      BdApi.UI.showToast('ChatLogger: failed to start', { type: 'error' });
      console.error('[ChatLogger] Failed to start:', error);
    }
  }

  _patchSendMessage(MessageActions, ChannelStore, UserStore) {
    BdApi.Patcher.instead('ChatLogger', MessageActions, 'sendMessage', (args, original) => {
      try {
        const [channelId, message] = args;
        const channel = ChannelStore.getChannel(channelId);
        const user = UserStore.getCurrentUser();
        
        if (channel && user && message && message.content) {
          this.logMessage(channel, user, message.content);
        }
      } catch (error) {
        console.error('[ChatLogger] Error in sendMessage patch:', error);
      }
      
      return original(...args);
    });
  }

  async _patchDispatcher(ChannelStore, UserStore) {
    try {
      const MessageDispatcher = await BdApi.Webpack.getModule(['dispatch']);
      if (!MessageDispatcher || !MessageDispatcher.dispatch) {
        return;
      }

      BdApi.Patcher.instead('ChatLogger', MessageDispatcher, 'dispatch', (args, original) => {
        try {
          const [action] = args;
          
          if (action.type === 'MESSAGE_CREATE' && action.message
              && action.message.author && action.message.content) {
            const channel = ChannelStore.getChannel(action.message.channel_id);
            const user = UserStore.getUser(action.message.author.id);
            
            if (channel && user) {
              this.logMessage(channel, user, action.message.content);
            }
          }
        } catch (error) {
          console.error('[ChatLogger] Error in dispatch patch:', error);
        }
        
        return original(...args);
      });
    } catch (error) {
      console.error('[ChatLogger] Failed to patch dispatcher:', error);
    }
  }

  stop() {
    try {
      this.saveAllLogs();
    } catch (error) {
      console.error('[ChatLogger] Error saving logs during stop:', error);
    }

    try {
      BdApi.Patcher.unpatchAll('ChatLogger');
    } catch (error) {
      console.error('[ChatLogger] Error unpatching during stop:', error);
    }
  }

  logMessage(channel, user, content) {
    try {
      const timestamp = new Date().toISOString();
      const logEntry = {
        user: user.username,
        timestamp,
        content,
        channel: channel.name || String(channel.id),
      };

      if (!this.logs.has(channel.id)) {
        this.logs.set(channel.id, []);
      }
      
      this.logs.get(channel.id).push(logEntry);
      
      if (this.logs.get(channel.id).length >= 10 || content.length > 100) {
        this.saveChannelLog(channel.id);
      }
    } catch (error) {
      console.error('[ChatLogger] Error logging message:', error);
    }
  }

  saveChannelLog(channelId) {
    if (!this.logs.has(channelId) || this.logs.get(channelId).length === 0) {
      return;
    }

    const channelLogs = this.logs.get(channelId);
    const logFileName = join(this.logDirectory, `channel_${channelId}.json`);
    
    let existingLogs = [];
    try {
      if (existsSync(logFileName)) {
        const data = readFileSync(logFileName, 'utf8');
        existingLogs = JSON.parse(data);
        if (!Array.isArray(existingLogs)) {
          console.warn(`[ChatLogger] Corrupted log file for channel ${channelId}, starting fresh`);
          existingLogs = [];
        }
      }
    } catch (error) {
      console.error(`[ChatLogger] Failed to read existing logs for channel ${channelId}:`, error);
      existingLogs = [];
    }

    try {
      const updatedLogs = [...existingLogs, ...channelLogs];
      writeFileSync(logFileName, JSON.stringify(updatedLogs, null, 2));
      this.logs.set(channelId, []);
      this.log(`Логи для канала ${channelId} сохранены (${updatedLogs.length} записей)`);
    } catch (error) {
      BdApi.UI.showToast(`ChatLogger: failed to write logs for channel ${channelId}`, { type: 'error' });
      console.error(`[ChatLogger] Failed to write logs for channel ${channelId}:`, error);
    }
  }

  saveAllLogs() {
    for (const [channelId] of this.logs) {
      try {
        this.saveChannelLog(channelId);
      } catch (error) {
        console.error(`[ChatLogger] Failed to save logs for channel ${channelId}:`, error);
      }
    }
  }

  log(message) {
    console.log(`%c[ChatLogger]%c ${message}`, 'color: #3a71c1; font-weight: 700;', '');
  }
};
