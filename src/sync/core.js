// Portable sync core for runtimes without Node built-ins (mobile clients).
//
// Re-exports the pure merge rules: chat prefix fast-forward and the 3-way
// settings merge. Everything here accepts and returns Uint8Array and uses
// only TextEncoder/TextDecoder, so it can be bundled for an Android/JNI shell
// or any other JS runtime. The transport, scanner and state layers stay
// Node-only.
export {
    isChatPath,
    splitChatLines,
    joinChatLines,
    chatPrefixMerge,
    planMerge,
} from './merge.js';
export {
    SETTINGS_PATH,
    DEVICE_LOCAL_KEYS,
    mergeSettingsBuffers,
} from './settings-merge.js';
