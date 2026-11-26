import { contextBridge, ipcRenderer } from 'electron';
import { API_METHODS, channel, type ApiMethod, type GameHubApi } from '../shared/ipc';

// Compile-time guard: every API method must be listed in API_METHODS.
type Missing = Exclude<keyof GameHubApi, ApiMethod>;
const _allListed: Missing extends never ? true : Missing = true;
void _allListed;

const api = Object.fromEntries(
  API_METHODS.map((method) => [method, (...args: unknown[]) => ipcRenderer.invoke(channel(method), ...args)]),
) as unknown as GameHubApi;

contextBridge.exposeInMainWorld('gamehub', api);
