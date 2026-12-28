# Third-party notices

GameHub itself is under the [MIT License](LICENSE). The parts below come from others and keep their own terms.

## GameHub Launcher (original)

Parts of `packages/dayz-core` (Steam library discovery, Workshop scanning, mod load order,
RPT log parsing) are ported from the original GameHub Launcher desktop code.

MIT License, Copyright (c) Nexus AI Systems

Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT
OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## dayzquery (format reference)

The DayZ A2S_RULES mod-list layout decoded in `packages/dayz-core/src/a2s.ts` follows the format
documented by [dayzquery](https://github.com/Yepoleb/dayzquery), MIT License,
Copyright (c) 2022 Gabriel Huber. No code was copied.

## DB-IP IP to City Lite (server regions)

The API service downloads the free "IP to City Lite" database once a month to sort servers into
regions (EU, US East, ...). IP Geolocation by [DB-IP](https://db-ip.com), licensed under
[Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). The database is
not part of the repository or the app; the app shows the attribution in Settings.

## Steamworks SDK (Valve)

`apps/desktop/src-tauri/steam/steam_api64.dll` is part of Valve's Steamworks SDK, Copyright (c) Valve
Corporation, all rights reserved. It is proprietary, not covered by GameHub's MIT License, and only
included so the app can talk to Steam. Valve's Steamworks SDK Access Agreement applies.

## Tauri (installer texts)

`apps/desktop/src-tauri/nsis/English.nsh` is an adapted copy of the English installer texts from
[Tauri](https://github.com/tauri-apps/tauri), Copyright (c) 2017 - Present Tauri Apps Contributors,
used under the MIT License (same wording as above).
