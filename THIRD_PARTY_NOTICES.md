# Third-party notices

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
