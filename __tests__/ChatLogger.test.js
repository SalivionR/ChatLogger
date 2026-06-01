const { join } = require('path');
const fs = require('fs');

// ── BdApi global mock ──────────────────────────────────────────────
const PLUGINS_FOLDER = '/mock/plugins';

global.BdApi = {
  Plugins: { folder: PLUGINS_FOLDER },
  Patcher: {
    instead: jest.fn(),
    unpatchAll: jest.fn(),
  },
  Webpack: {
    getModule: jest.fn(),
  },
};

// ── fs mocks (per-test control via mockImplementation) ─────────────
jest.mock('fs', () => ({
  existsSync: jest.fn(),
  mkdirSync: jest.fn(),
  writeFileSync: jest.fn(),
  readFileSync: jest.fn(),
}));

// ── helpers ────────────────────────────────────────────────────────
const ChatLogger = require('../ChatLogger.plugin.js');

const expectedLogDir = join(PLUGINS_FOLDER, '..', 'PluginData', 'ChatLogger');

function makeChannel(id = '123', name = 'general') {
  return { id, name };
}

function makeUser(username = 'TestUser', id = 'u1') {
  return { username, id };
}

// ────────────────────────────────────────────────────────────────────
// constructor
// ────────────────────────────────────────────────────────────────────
describe('constructor', () => {
  beforeEach(() => jest.clearAllMocks());

  test('initialises an empty logs Map', () => {
    fs.existsSync.mockReturnValue(true);
    const logger = new ChatLogger();
    expect(logger.logs).toBeInstanceOf(Map);
    expect(logger.logs.size).toBe(0);
  });

  test('sets logDirectory relative to BdApi.Plugins.folder', () => {
    fs.existsSync.mockReturnValue(true);
    const logger = new ChatLogger();
    expect(logger.logDirectory).toBe(expectedLogDir);
  });

  test('creates log directory when it does not exist', () => {
    fs.existsSync.mockReturnValue(false);
    new ChatLogger();
    expect(fs.mkdirSync).toHaveBeenCalledWith(expectedLogDir, { recursive: true });
  });

  test('skips mkdirSync when directory already exists', () => {
    fs.existsSync.mockReturnValue(true);
    new ChatLogger();
    expect(fs.mkdirSync).not.toHaveBeenCalled();
  });
});

// ────────────────────────────────────────────────────────────────────
// logMessage
// ────────────────────────────────────────────────────────────────────
describe('logMessage', () => {
  let logger;

  beforeEach(() => {
    jest.clearAllMocks();
    fs.existsSync.mockReturnValue(true);
    logger = new ChatLogger();
  });

  test('creates a log entry with correct shape', () => {
    const channel = makeChannel();
    const user = makeUser();
    logger.logMessage(channel, user, 'hello');

    const entries = logger.logs.get('123');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual(
      expect.objectContaining({
        user: 'TestUser',
        content: 'hello',
        channel: 'general',
      }),
    );
    expect(entries[0].timestamp).toBeDefined();
  });

  test('appends to existing channel entries', () => {
    const channel = makeChannel();
    const user = makeUser();
    logger.logMessage(channel, user, 'msg1');
    logger.logMessage(channel, user, 'msg2');

    expect(logger.logs.get('123')).toHaveLength(2);
  });

  test('keeps entries for different channels separate', () => {
    logger.logMessage(makeChannel('a', 'ch-a'), makeUser(), 'x');
    logger.logMessage(makeChannel('b', 'ch-b'), makeUser(), 'y');

    expect(logger.logs.get('a')).toHaveLength(1);
    expect(logger.logs.get('b')).toHaveLength(1);
  });

  test('triggers save when entry count reaches 10', () => {
    const channel = makeChannel();
    const user = makeUser();
    // Stub writeFileSync to avoid real IO; existsSync returns false (no prior file)
    fs.existsSync.mockReturnValue(false);
    fs.writeFileSync.mockImplementation(() => {});

    for (let i = 0; i < 10; i++) {
      logger.logMessage(channel, user, `m${i}`);
    }

    expect(fs.writeFileSync).toHaveBeenCalled();
    // After save, buffer should be cleared
    expect(logger.logs.get('123')).toEqual([]);
  });

  test('triggers save when content length exceeds 100', () => {
    fs.existsSync.mockReturnValue(false);
    fs.writeFileSync.mockImplementation(() => {});

    const longContent = 'a'.repeat(101);
    logger.logMessage(makeChannel(), makeUser(), longContent);

    expect(fs.writeFileSync).toHaveBeenCalled();
  });

  test('does not trigger save for short messages below threshold', () => {
    logger.logMessage(makeChannel(), makeUser(), 'short');
    // Only 1 entry, content <= 100 → no save
    expect(fs.writeFileSync).not.toHaveBeenCalled();
    expect(logger.logs.get('123')).toHaveLength(1);
  });
});

// ────────────────────────────────────────────────────────────────────
// saveChannelLog
// ────────────────────────────────────────────────────────────────────
describe('saveChannelLog', () => {
  let logger;

  beforeEach(() => {
    jest.clearAllMocks();
    fs.existsSync.mockReturnValue(true);
    logger = new ChatLogger();
  });

  test('does nothing when channel has no entries', () => {
    logger.saveChannelLog('nonexistent');
    expect(fs.writeFileSync).not.toHaveBeenCalled();
  });

  test('does nothing when channel entries array is empty', () => {
    logger.logs.set('empty', []);
    logger.saveChannelLog('empty');
    expect(fs.writeFileSync).not.toHaveBeenCalled();
  });

  test('writes new JSON file when no prior log exists', () => {
    const entries = [{ user: 'u', timestamp: 't', content: 'c', channel: 'ch' }];
    logger.logs.set('100', [...entries]);

    // existsSync: first call for constructor (true), then for log file (false)
    fs.existsSync.mockReturnValueOnce(false);

    logger.saveChannelLog('100');

    const expectedPath = join(expectedLogDir, 'channel_100.json');
    expect(fs.writeFileSync).toHaveBeenCalledWith(
      expectedPath,
      JSON.stringify(entries, null, 2),
    );
    // buffer cleared
    expect(logger.logs.get('100')).toEqual([]);
  });

  test('merges with existing log file data', () => {
    const existing = [{ user: 'old', timestamp: 't0', content: 'old', channel: 'ch' }];
    const newEntry = [{ user: 'new', timestamp: 't1', content: 'new', channel: 'ch' }];
    logger.logs.set('200', [...newEntry]);

    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue(JSON.stringify(existing));

    logger.saveChannelLog('200');

    const written = JSON.parse(fs.writeFileSync.mock.calls[0][1]);
    expect(written).toHaveLength(2);
    expect(written[0].user).toBe('old');
    expect(written[1].user).toBe('new');
  });

  test('handles JSON parse error gracefully (logs to console.error)', () => {
    logger.logs.set('300', [{ user: 'u', timestamp: 't', content: 'c', channel: 'ch' }]);
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue('NOT_VALID_JSON');

    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    logger.saveChannelLog('300');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  test('handles writeFileSync error gracefully', () => {
    logger.logs.set('400', [{ user: 'u', timestamp: 't', content: 'c', channel: 'ch' }]);
    fs.existsSync.mockReturnValueOnce(false); // no prior file
    fs.writeFileSync.mockImplementation(() => {
      throw new Error('disk full');
    });

    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    logger.saveChannelLog('400');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

// ────────────────────────────────────────────────────────────────────
// saveAllLogs
// ────────────────────────────────────────────────────────────────────
describe('saveAllLogs', () => {
  let logger;

  beforeEach(() => {
    jest.clearAllMocks();
    fs.existsSync.mockReturnValue(true);
    logger = new ChatLogger();
  });

  test('calls saveChannelLog for every channel in the map', () => {
    logger.logs.set('c1', [{ user: 'u', timestamp: 't', content: 'a', channel: 'ch1' }]);
    logger.logs.set('c2', [{ user: 'u', timestamp: 't', content: 'b', channel: 'ch2' }]);

    // For file-existence check inside saveChannelLog
    fs.existsSync.mockReturnValue(false);

    logger.saveAllLogs();

    // writeFileSync called twice (once per channel)
    expect(fs.writeFileSync).toHaveBeenCalledTimes(2);
  });

  test('is a no-op when no channels are tracked', () => {
    logger.saveAllLogs();
    expect(fs.writeFileSync).not.toHaveBeenCalled();
  });
});

// ────────────────────────────────────────────────────────────────────
// log (console helper)
// ────────────────────────────────────────────────────────────────────
describe('log', () => {
  test('writes a styled message to console.log', () => {
    fs.existsSync.mockReturnValue(true);
    const logger = new ChatLogger();
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {});

    logger.log('test message');

    expect(spy).toHaveBeenCalledWith(
      '%c[ChatLogger]%c test message',
      'color: #3a71c1; font-weight: 700;',
      '',
    );
    spy.mockRestore();
  });
});

// ────────────────────────────────────────────────────────────────────
// stop
// ────────────────────────────────────────────────────────────────────
describe('stop', () => {
  test('saves all logs and unpatches BdApi', () => {
    fs.existsSync.mockReturnValue(true);
    const logger = new ChatLogger();
    const saveSpy = jest.spyOn(logger, 'saveAllLogs');

    logger.stop();

    expect(saveSpy).toHaveBeenCalled();
    expect(BdApi.Patcher.unpatchAll).toHaveBeenCalledWith('ChatLogger');
  });
});

// ────────────────────────────────────────────────────────────────────
// start (async — tests BdApi.Webpack & Patcher wiring)
// ────────────────────────────────────────────────────────────────────
describe('start', () => {
  let logger;

  const mockMessageActions = { sendMessage: jest.fn(), editMessage: jest.fn() };
  const mockChannelStore = { getChannel: jest.fn() };
  const mockUserStore = {
    getCurrentUser: jest.fn(() => makeUser()),
    getUser: jest.fn((id) => makeUser('User_' + id, id)),
  };
  const mockDispatcher = { dispatch: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    fs.existsSync.mockReturnValue(true);
    logger = new ChatLogger();

    BdApi.Webpack.getModule
      .mockResolvedValueOnce(mockMessageActions) // sendMessage/editMessage
      .mockResolvedValueOnce(mockChannelStore)   // getChannel
      .mockResolvedValueOnce(mockUserStore)       // getCurrentUser/getUser
      .mockResolvedValueOnce(mockDispatcher);     // dispatch
  });

  test('registers a sendMessage patcher', async () => {
    await logger.start();

    expect(BdApi.Patcher.instead).toHaveBeenCalledWith(
      'ChatLogger',
      mockMessageActions,
      'sendMessage',
      expect.any(Function),
    );
  });

  test('registers a dispatch patcher when dispatcher is available', async () => {
    await logger.start();

    expect(BdApi.Patcher.instead).toHaveBeenCalledWith(
      'ChatLogger',
      mockDispatcher,
      'dispatch',
      expect.any(Function),
    );
  });

  test('sendMessage patcher logs the message and calls original', async () => {
    await logger.start();

    // Extract the patcher callback for sendMessage
    const sendPatcherCall = BdApi.Patcher.instead.mock.calls.find(
      (c) => c[2] === 'sendMessage',
    );
    const patcherFn = sendPatcherCall[3];

    const channel = makeChannel('999', 'test-ch');
    mockChannelStore.getChannel.mockReturnValue(channel);

    const original = jest.fn();
    const args = ['999', { content: 'hi there' }];

    patcherFn(args, original);

    expect(original).toHaveBeenCalledWith(...args);
    expect(logger.logs.get('999')).toBeDefined();
    expect(logger.logs.get('999')[0].content).toBe('hi there');
  });

  test('dispatch patcher logs MESSAGE_CREATE and calls original', async () => {
    await logger.start();

    const dispatchPatcherCall = BdApi.Patcher.instead.mock.calls.find(
      (c) => c[2] === 'dispatch',
    );
    const patcherFn = dispatchPatcherCall[3];

    const channel = makeChannel('888', 'dispatch-ch');
    mockChannelStore.getChannel.mockReturnValue(channel);
    mockUserStore.getUser.mockReturnValue(makeUser('DispatchUser'));

    const original = jest.fn();
    const action = {
      type: 'MESSAGE_CREATE',
      message: {
        channel_id: '888',
        author: { id: 'u2' },
        content: 'dispatched msg',
      },
    };

    patcherFn([action], original);

    expect(original).toHaveBeenCalledWith(action);
    expect(logger.logs.get('888')).toBeDefined();
    expect(logger.logs.get('888')[0].content).toBe('dispatched msg');
  });

  test('dispatch patcher ignores non-MESSAGE_CREATE actions', async () => {
    await logger.start();

    const dispatchPatcherCall = BdApi.Patcher.instead.mock.calls.find(
      (c) => c[2] === 'dispatch',
    );
    const patcherFn = dispatchPatcherCall[3];

    const original = jest.fn();
    patcherFn([{ type: 'SOME_OTHER_ACTION' }], original);

    expect(original).toHaveBeenCalled();
    // No new channel logs should have been created
    expect(logger.logs.size).toBe(0);
  });

  test('sendMessage patcher skips logging when content is empty', async () => {
    await logger.start();

    const sendPatcherCall = BdApi.Patcher.instead.mock.calls.find(
      (c) => c[2] === 'sendMessage',
    );
    const patcherFn = sendPatcherCall[3];

    mockChannelStore.getChannel.mockReturnValue(makeChannel());

    const original = jest.fn();
    // message.content is falsy
    patcherFn(['123', { content: '' }], original);

    expect(original).toHaveBeenCalled();
    expect(logger.logs.size).toBe(0);
  });

  test('skips dispatch patching when dispatcher is null', async () => {
    jest.resetAllMocks();
    fs.existsSync.mockReturnValue(true);
    logger = new ChatLogger();

    BdApi.Webpack.getModule
      .mockResolvedValueOnce(mockMessageActions)
      .mockResolvedValueOnce(mockChannelStore)
      .mockResolvedValueOnce(mockUserStore)
      .mockResolvedValueOnce(null); // no dispatcher

    await logger.start();

    // Only the sendMessage patcher should have been registered
    const dispatchCalls = BdApi.Patcher.instead.mock.calls.filter(
      (c) => c[2] === 'dispatch',
    );
    expect(dispatchCalls).toHaveLength(0);
  });
});
