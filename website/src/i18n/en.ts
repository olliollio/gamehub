/*
 * All text of the website in English, the source every translation follows.
 * Keep the shape identical in every language file (TypeScript checks it).
 *
 * Titles use two marks (see Rich.astro): `|` starts a new line, `*word*` is drawn in the accent colour.
 * Only write what is true for the current build.
 */
export const en = {
  meta: {
    title: 'GameHub – server browser for DayZ, Rust, 7 Days to Die, SCUM, Project Zomboid and ARK',
    description: 'Find servers for DayZ, Rust, 7 Days to Die, SCUM, Project Zomboid and ARK, see what they need and join in one click. Free for Windows.',
  },
  nav: {
    features: 'Features',
    compare: 'Compare',
    safety: 'Safety',
    games: 'Games',
    faq: 'FAQ',
    download: 'Download',
    cta: 'Get GameHub',
    sections: 'Sections',
    backToTop: 'GameHub, back to top',
    language: 'Language',
  },
  hero: {
    eyebrow: 'Server browser for 6 survival games',
    // Placeholder numbers; later filled live from the server API
    servers: { n: '14,325', label: 'servers' },
    players: { n: '113,877', label: 'players online' },
    lines: ['Find it.', 'Load it.', 'Play it.'],
    lead: 'Every populated server of DayZ, Rust, 7 Days to Die, SCUM, Project Zomboid and ARK in one app. GameHub shows what a server needs and how long until you can join, gets DayZ mods through Steam and puts you in the game with one click.',
    seeHow: 'See how it works',
    alt: 'GameHub server browser: the six games with their players online at the top, a search bar, tabs for all servers, favourites, played servers, friends and direct connect, the DayZ server list and the details of the selected server with its player numbers over time and the mods still to download.',
  },
  downloadButton: {
    label: 'Download for Windows',
    checking: 'Checking the latest version…',
    comingSoon: 'Coming soon · Windows 10 and 11',
    // {version} and {date} are filled in by the page
    version: 'Version {version}{date} · Windows 10 and 11',
    hint: 'New and not yet signed, so your browser or Windows may warn once. Chrome: open Downloads and choose “Download anyway”. Windows: “More info” → “Run anyway”.',
  },
  marquee: { label: 'Maps and server styles' },
  statement: {
    eyebrow: 'Why GameHub',
    // Words wrapped in *stars* light up in the accent colour.
    text: 'No more hunting for mod lists. No more failed joins. Pick a server and *GameHub* *does* *the* *rest:* mods, updates, launch.',
  },
  features: {
    eyebrow: 'What it does',
    title: 'Built|for *the*|grind.',
    scroll: 'Scroll',
    items: [
      {
        title: 'Six games. One app.',
        text: 'DayZ, Rust, 7 Days to Die, SCUM, Project Zomboid and ARK. Pick your game when GameHub starts, or let it open your game right away. The top bar shows how many people play each game right now, and one click switches.',
        tags: ['6 games', 'Players per game', 'Remember my choice'],
        alt: 'Start screen asking "What do you play today?" with DayZ, Rust, 7 Days to Die, SCUM, Project Zomboid and ARK: Survival Ascended.',
      },
      {
        title: 'Filters for every game.',
        text: 'Thousands of servers per game, sorted by players, with the ping of every one. Each game gets the filters its players care about: wipe, team size and gather rate in Rust, map and 1PP or 3PP in DayZ, XP and blood moon in 7 Days to Die, play style in SCUM, PvE or PvP and whitelist in Project Zomboid, map, official or community and crossplay in ARK. In DayZ, fake servers and bot farms are hidden too.',
        tags: ['Wipe', 'Team size', 'Map', 'Region', 'Ping'],
        alt: 'Rust server list with filters for mode, wipe, wipe cycle, team size, gather rate, region and ping. The selected server shows its last wipe, weekly wipe cycle, team size, gather rate and map.',
      },
      {
        title: 'Know the server first.',
        text: 'Open a server and see what matters in its game before you join: the day and the next blood moon in 7 Days to Die, the map with seed and size in Rust, the time of day in SCUM, the last wipe and the mods in Project Zomboid, the in-game day, cluster and platforms in ARK, the mods and DLC in DayZ.',
        tags: ['Server details', 'Blood moon', 'Map preview', 'Time of day', 'Last wipe'],
        alt: '7 Days to Die server list with the day each world is on, XP and loot. The selected server is on day 1,145, PvE, with a blood moon every 7 days, the next one on day 1,148.',
      },
      {
        title: 'DayZ mods, handled.',
        text: 'DayZ is where GameHub does the most. It knows which mods a server needs and which you already have, and every server shows how long until you can play. Missing or outdated mods download through Steam, with progress and time left. Fix all brings everything up to date, Clean up frees space, and after you play GameHub checks the mods you used and offers a repair if one is broken.',
        tags: ['Steam Workshop', 'Time to join', 'Fix all', 'Repair'],
        alt: 'Mods page: installed DayZ mods with status, size, last use and the servers they are used on. Two need an update, and a download runs in the top bar at 32 %.',
      },
      {
        title: 'One click to join.',
        text: 'Press Join and GameHub hands the server to Steam, which starts the game and connects you. SCUM and ARK cannot be sent to a server from outside, so there GameHub starts the game and copies the address or console command for you. In DayZ it goes further: right before joining it asks the server again whether its mods changed, whether it wants a password and whether you own the DLC it needs, and Download & join starts the game the moment the mods are ready.',
        tags: ['Join server', 'Download & join', 'DLC check', 'Password'],
        alt: 'Project Zomboid server list with mode, mods, last wipe, ping and players. The selected server shows PvP, 12 mods, open to everyone, wiped 9 days ago, and a Join server button.',
      },
      {
        title: 'Play with friends.',
        text: 'Turn it on and the Friends tab shows which of your Steam friends play right now, and on which server, in every game. Pick their server and join them. Want someone to join you in DayZ? Share a link that shows up as a server card in Discord.',
        tags: ['Friends tab', 'Share link', 'Opt-in'],
        alt: 'Friends tab: the DayZ servers your Steam friends play on right now, with a friend count on each. The selected server shows "2 friends" and the mods still to download before joining them.',
      },
      {
        title: 'Make it yours.',
        text: 'Favourites and the servers you played have their own tab in every game. Right-click a server for quick actions, keep a note on it, choose dark or light, and use GameHub in 9 languages. Coming from DZSA Launcher? GameHub imports your DayZ favourites and recently played servers.',
        tags: ['Favourites', 'DZSA import', '9 languages', 'Light / Dark'],
        alt: 'GameHub in the light theme with SCUM servers: favourites are starred, and a right-click menu offers to join, show details, remove the server from favourites or copy its address.',
      },
      {
        title: 'Your colour.',
        text: 'Pick an accent colour and all of GameHub follows, from the buttons to the player graph. Take one of eight colours or any shade in between. Give a game its own colour, or switch on the official game colours: DayZ in red, SCUM in orange, ARK in green.',
        tags: ['Accent colour', 'Colour per game', 'Official game colours'],
        alt: 'GameHub cut into five diagonal strips, each in a different accent colour: green, blue, violet, orange and red.',
      },
    ],
  },
  stats: {
    labels: ['Servers with players, in 6 games', 'Players online at the same time', 'Free. No account, no subscription'],
  },
  compare: {
    eyebrow: 'Compare',
    title: 'Pick your|*launcher.*',
    caption: 'GameHub compared with DZSA Launcher and the official DayZ Launcher',
    feature: 'Feature',
    notes: ['This one', 'Community launcher', 'Comes with the game'],
    rows: [
      'All public DayZ servers in one list',
      'Filter by map, 1PP / 3PP, ping and mods',
      'Missing mods download before you join',
      'Join with the right mods in one click',
      'Clean up mods by size and last use',
      'Queue info before you join',
      'Hides fake servers, and says why',
      'Notes on servers',
      'Import favourites from DZSA Launcher',
      'More games than DayZ',
      'Free, no account',
    ],
    words: { yes: 'Yes', no: 'No', partial: 'Partly', games: '6 games', na: 'n/a' },
    fine: 'As of December 2026. "Partly" means it works, but not for every server or not every time. "?" means we could not check it for sure.',
  },
  trust: {
    eyebrow: 'Plays fair',
    title: 'No strings|*attached.*',
    points: [
      { title: 'No account', text: 'Install it and play. No sign-up, no login, no e-mail address.' },
      { title: 'Your stuff stays home', text: 'Favourites, notes, settings and your friends list stay on your own PC.' },
      { title: 'Mods from Steam', text: 'Mods come straight from the Steam Workshop, the same way DayZ itself gets them.' },
      { title: 'Always up to date', text: 'New versions download quietly in the background and install when you close GameHub.' },
    ],
  },
  safety: {
    eyebrow: 'Is it safe?',
    title: 'Check it|*yourself.*',
    checkTitle: 'Check the installer',
    virusScan: 'Virus scan',
    cleanHead: 'No detection by',
    // {count}, {of}, {names}, {date} come from the scan values in Safety.astro
    flagged: '{count} of {of} scanners flag it: {names}. As of {date}.',
    flaggedNames: 'Arctic Wolf, SecureAge and Trapmine',
    scanDate: '23 December 2026',
    report: 'Full VirusTotal report for {version}',
    reportPending: 'The VirusTotal report for this version follows shortly.',
    whyTitle: 'Why do a few scanners flag it?',
    whyIntro: 'These engines did not find a known virus. They guess with machine learning, from what a file looks like and what it does. A new game launcher hits three of their warning signs:',
    whyPoints: [
      { b: 'New and not signed yet.', t: 'The installer has no code signature and no history, so it has no reputation. Files signed by a known publisher are trusted much more.' },
      { b: 'A common installer type.', t: 'GameHub uses NSIS, a free installer that malware uses too, so some models distrust every NSIS installer.' },
      { b: 'Launcher behaviour.', t: 'GameHub starts other programs (Steam and your games), downloads files (mods, updates), asks many servers for their status and updates itself. To a model, that looks like a "dropper".' },
    ],
    whyEnd: 'The results give it away: "Unsafe" and "Malicious" are blanket verdicts, not the name of a found virus. Microsoft Defender, built into Windows, and the other big names find nothing. To be sure you have the real file, compare the checksum below.',
    whySign: { b: 'So why not sign it?', t: 'GameHub is a free hobby project in an early test phase, a test balloon. Signing costs about 10 € a month, and with the server and a domain of its own that is at least 20 € a month for something nobody pays for. Once it is clear that GameHub keeps going, the installer gets signed.' },
    checksumPending: 'The checksum follows with the first public installer.',
    how: 'Compare it with your download: open PowerShell in your Downloads folder and run {cmd}. Both values must match exactly.',
    talksTitle: 'Who GameHub talks to',
    hosts: [
      { who: 'GameHub server', what: 'The server list and app updates. GameHub also shares the mod lists it reads from servers, so everyone sees them: only the server address and its mods, nothing about you.' },
      { who: 'LauncherDB (gamehubdb.io)', what: 'The server lists of DayZ, SCUM, Project Zomboid and ARK. If it is unreachable, the GameHub server takes over.' },
      { who: 'Facepunch and RustMaps', what: 'The map picture of a Rust server, only when you open one.' },
      { who: 'Steam', what: 'DayZ Workshop mods, their details and preview images.' },
      { who: 'Game servers', what: 'Ping, player count and server details, asked directly like the games do.' },
      { who: 'Cloudflare', what: 'One quick speed test for the "time to join" estimate, only until a real mod download has been measured.' },
    ],
    talksEnd: 'That is all. Discord or Steam pages only open when you click them.',
    facts: [
      { title: 'No account, no tracking', text: 'Nothing about you or your PC is sent anywhere. No analytics, no ads.' },
      { title: 'Not signed yet', text: 'The installer is not code-signed yet, so Windows SmartScreen asks once ("More info", then "Run anyway"). It will be once GameHub leaves the test phase.' },
      { title: 'Easy to remove', text: 'Uninstall it like any other Windows app. Your games and your mods stay as they are.' },
    ],
  },
  games: {
    eyebrow: 'Six games, one app',
    title: 'One hub.|*Six* worlds.',
    intro: 'Every game gets its own filters and its own way to join. Pick a game to see what GameHub does for it.',
    states: { available: 'Available', planned: 'Planned' },
    // {game} is the game's name
    more: 'All about GameHub for {game}',
    items: {
      dayz: {
        pitch: 'The full package: every server, the mods it needs and one-click join.',
        points: ['Mods through Steam', 'Time to join', 'DLC check', 'DZSA import'],
      },
      rust: {
        pitch: 'Last wipe, wipe cycle, team size, gather rate and the map, before you join.',
        points: ['Last wipe', 'Wipe cycle', 'Team size', 'Map preview'],
      },
      '7dtd': {
        pitch: 'PvE or PvP, the day the world is on, XP, loot and the next blood moon.',
        points: ['World day', 'Blood moon', 'XP and loot', 'World cleanup'],
      },
      scum: {
        pitch: 'Official or community, play style, fresh wipes and the time of day on the server.',
        points: ['Play style', 'Official servers', 'Fresh wipe', 'In-game time'],
      },
      pz: {
        pitch: 'PvE or PvP, how many mods, whitelist or open, build and last wipe.',
        points: ['PvE / PvP', 'Mod count', 'Whitelist', 'Build'],
      },
      asa: {
        pitch: 'Official or community, PvE or PvP, the in-game day, cluster and who can join from which platform.',
        points: ['Official servers', 'In-game day', 'Crossplay', 'Cluster'],
      },
    },
    plannedNote: 'Planned next: Arma 3.',
  },
  faq: {
    eyebrow: 'FAQ',
    title: 'Good|*questions.*',
    items: [
      { q: 'Is GameHub free?', a: 'Yes. Download it, use it, no subscription and no account.' },
      { q: 'I use DZSA Launcher. Can I switch?', a: 'Yes. On first start GameHub finds DZSA Launcher and offers to import your favourite and recently played servers. DZSA Launcher stays installed and unchanged, so you can use both.' },
      { q: 'Where do the mods come from?', a: 'From the Steam Workshop, through your own Steam. GameHub tells Steam which mods a server needs and waits until they are ready. Nothing is downloaded from anywhere else.' },
      { q: 'Windows shows a warning when I install it. Is it safe?', a: 'The installer is not code-signed yet, so Windows SmartScreen asks once before the first install ("More info", then "Run anyway"). Updates after that install without a prompt. Signing is on the list. Under "Is it safe?" you find the virus scan, the checksum and everything GameHub talks to.' },
      { q: 'What do I need?', a: 'Windows 10 or 11, Steam and at least one of the six games. GameHub uses your existing installation.' },
      { q: 'Does GameHub download mods for every game?', a: 'Only DayZ needs that: GameHub gets the mods of a DayZ server through Steam. Rust, 7 Days to Die, SCUM, Project Zomboid and ARK get what a server needs by themselves, so there GameHub finds the server and starts the game.' },
      { q: 'Can I join a server by IP, or one on my own PC?', a: 'In DayZ, yes. The Direct connect tab takes any address, and it finds DayZ servers running on your PC. If you allow it, it also looks in your home network.' },
      { q: 'Can I see where my friends play?', a: 'Yes, once you turn it on in Settings. GameHub reads your Steam friends from the Steam client on your PC and shows who plays which game and on which server. Nothing about your friends leaves your PC.' },
      { q: 'Which languages does GameHub speak?', a: 'English, German, French, Spanish, Portuguese (Brazil), Polish, Czech, Russian and Ukrainian. It follows your Windows language, and the globe at the top right changes it.' },
      { q: 'I run a server. How do I get listed?', a: 'You do not have to do anything. Every public server that Steam or LauncherDB knows about shows up in GameHub automatically. In ARK that means the official servers and the community servers hosted at Nitrado.' },
      { q: 'Which games are next?', a: 'DayZ, Rust, 7 Days to Die, SCUM, Project Zomboid and ARK are in GameHub now. Arma 3 is planned.' },
    ],
  },
  // The page of each game (gamehubdb.io/rust/ and so on). {game} is the game's name.
  gamePage: {
    eyebrow: 'Server browser for {game}',
    allGames: 'All games',
    featuresTitle: 'What GameHub does for {game}',
    joinTitle: 'How joining works',
    othersTitle: 'More games in GameHub',
  },
  gamePages: {
    dayz: {
      title: 'GameHub for DayZ – server browser and mod launcher',
      description: 'Find DayZ servers, get their mods through Steam and join in one click. Free for Windows.',
      lead: 'Every populated DayZ server in one list. GameHub knows which mods a server needs, gets them through Steam and starts DayZ with exactly those mods.',
      features: [
        { title: 'Filters that know DayZ', text: 'Map, 1PP or 3PP, modded or vanilla, ping, region and servers that need a certain mod. Fake servers, bot farms and copycats are hidden, and a hover tells you why.' },
        { title: 'Mods, handled', text: 'Missing or outdated mods download through Steam, with progress and time left. The Mods page shows size and last use, fixes everything at once and cleans up what you no longer play.' },
        { title: 'Time to join', text: 'Every server shows how long until you can play: now, or the minutes its missing mods need on your own connection.' },
        { title: 'Bring your servers', text: 'Coming from DZSA Launcher? GameHub imports your favourite and recently played servers. Direct connect takes any address and finds servers on your own PC.' },
      ],
      join: 'Press Join and GameHub asks the server once more: did its mods change, does it want a password, do you own the DLC it needs? Then DayZ starts with exactly the right mods, straight onto the server. Mods missing? Download & join gets them first.',
      alts: [
        'DayZ server list in GameHub with the filters open and the details of a server that needs 4 mods, 5.5 GB, about 4 minutes.',
        'DayZ server list filtered to Livonia and servers that are not full, with the region menu open.',
      ],
    },
    rust: {
      title: 'GameHub for Rust – server browser with wipe filters',
      description: 'Find Rust servers by wipe, team size, gather rate and region, see the map and join in one click. Free for Windows.',
      lead: 'Thousands of Rust servers, sorted by players, with the filters Rust players care about: when a server wiped, how often it wipes, team size and gather rate.',
      features: [
        { title: 'Wipe first', text: 'See when every server last wiped and how often it wipes: weekly, every two weeks or monthly. Fresh wipes are one filter away.' },
        { title: 'Your team, your rate', text: 'Solo, duo, trio or no limit, 1x or 10x. Filter by team size, gather rate, vanilla or modded, region and ping.' },
        { title: 'See the map', text: 'Open a server and GameHub shows its map with seed and size, so you see the island before you load in.' },
        { title: 'Queues at a glance', text: 'Full servers show their queue right in the list. Hide full or queued servers with one click.' },
      ],
      join: 'Rust gets what a server needs by itself. Press Join and GameHub hands the address to Steam, which starts Rust and connects you.',
      alts: [
        'Rust server list in GameHub with last wipe, team size and gather rate, and the details of a server with its map.',
        'Rust filters in GameHub: mode, wipe, wipe cycle, team size, gather rate, region, ping and players, next to the details of a server.',
      ],
    },
    '7dtd': {
      title: 'GameHub for 7 Days to Die – server browser',
      description: 'Find 7 Days to Die servers by mode, world age, XP, loot and blood moon, and join in one click. Free for Windows.',
      lead: 'Every populated 7 Days to Die server with the settings that shape a run: PvE or PvP, the day the world is on, XP and loot and when the next blood moon comes.',
      features: [
        { title: 'Know the world first', text: 'Day, day length, blood moon and the next one, XP, loot, max zombies and land claims, straight from the server.' },
        { title: 'Your kind of run', text: 'PvE or PvP, fresh world, XP and loot, version, region, ping and players. No password and not full are one click each.' },
        { title: 'Clean up old worlds', text: 'Every server you join leaves its world on your disk, and the game never deletes one. GameHub lists them with size and last use and frees the space you choose.' },
        { title: 'Friends and favourites', text: 'See which servers your Steam friends play on right now, keep favourites and find the servers you played before.' },
      ],
      join: '7 Days to Die needs nothing from GameHub to join. Press Join and GameHub hands the address to Steam, which starts the game and connects you.',
      alts: [
        '7 Days to Die server list in GameHub with day, mode, XP and loot, and the details of a server with its blood moon.',
        'Worlds page in GameHub: the 7 Days to Die worlds on this PC with server, version, size and last use.',
      ],
    },
    scum: {
      title: 'GameHub for SCUM – server browser',
      description: 'Find SCUM servers by play style, official or community, wipe and region. Free for Windows.',
      lead: 'Official and community SCUM servers in one list, with play style, the time of day on the server, wipe and region at a glance.',
      features: [
        { title: 'PvE, PvP or both', text: 'Filter by the play style a server sets: PvE, PvP or PvPvE. Official servers from the makers of SCUM are marked.' },
        { title: 'Fresh wipes and loot', text: 'Find servers that wiped in the last days, and see the loot a server promises in its name.' },
        { title: 'Day or night', text: 'Every server shows its time of day, so you know before you join if you start in the dark.' },
        { title: 'Friends and favourites', text: 'See which servers your Steam friends play on right now, keep favourites and find the servers you played before.' },
      ],
      join: 'SCUM cannot be told to join a server from outside the game. Press Join and GameHub starts SCUM and copies the address. In the game, open Multiplay, paste it into the IP field and press Enter.',
      alts: ['SCUM server list in GameHub with play style and time of day, and the details of a PvE server.'],
    },
    pz: {
      title: 'GameHub for Project Zomboid – server browser',
      description: 'Find Project Zomboid servers by PvE or PvP, mods, whitelist, build and wipe, and join in one click. Free for Windows.',
      lead: 'Project Zomboid servers with what matters before you start a new life: PvE or PvP, how many mods, open or whitelist, build and last wipe.',
      features: [
        { title: 'Open or whitelist', text: 'On whitelist servers you need an account from the server team first. GameHub marks them, and one filter hides them.' },
        { title: 'Vanilla or modded', text: 'See how many Workshop mods a server runs. The game downloads them by itself when you join.' },
        { title: 'The right build', text: 'Project Zomboid only joins servers on its own build. Filter by build, and GameHub tells you where Steam switches it.' },
        { title: 'Friends and favourites', text: 'See which servers your Steam friends play on right now, keep favourites and find the servers you played before.' },
      ],
      join: 'Press Join and GameHub hands the address to Steam, which starts Project Zomboid and connects you. The game downloads the server’s mods by itself.',
      alts: ['Project Zomboid server list in GameHub with mode, mods and last wipe, and the details of a PvP server.'],
    },
    asa: {
      title: 'GameHub for ARK: Survival Ascended – server browser',
      description: 'Find ARK: Survival Ascended servers by map, PvE or PvP, official or community, mods and crossplay. Free for Windows.',
      lead: 'ARK: Survival Ascended servers in one list: all official servers and the community servers hosted at Nitrado, with map, mode, in-game day and who can join at a glance.',
      features: [
        { title: 'Official or community', text: 'Filter by map, PvE or PvP, official or community servers, with or without mods, version, region and ping. Not full and no password are one click each.' },
        { title: 'Crossplay and clusters', text: 'See which platforms can join a server (Steam, the Xbox app, Xbox, PlayStation), whether it belongs to a cluster and whether BattlEye is on. Servers only consoles can join are left out.' },
        { title: 'Young worlds', text: 'Every server shows its in-game day, and the list sorts by it: a low day means a young world. Fresh wipe finds them with one click.' },
        { title: 'Friends and favourites', text: 'See which servers your Steam friends play on right now, keep favourites and find the servers you played before.' },
      ],
      join: 'ARK cannot be told to join a server from outside the game. Press Join and GameHub starts ARK and copies a console command. In the main menu, open the console with Tab, paste it and press Enter. The game downloads the server’s mods by itself.',
      alts: ['ARK: Survival Ascended community servers in GameHub with map, mode, in-game day and players, and the details of a PvP server with its console command.'],
    },
  },
  download: {
    eyebrow: 'Free for Windows',
    titleA: 'Ready',
    titleB: 'to play?',
    facts: ['Small download', 'No account needed', 'Updates itself in the background', 'In 9 languages', 'Steam and one of the six games required'],
  },
  footer: {
    disclaimer: 'GameHub is not affiliated with Bohemia Interactive, Facepunch, The Fun Pimps, Gamepires, Jagex, The Indie Stone, Studio Wildcard, Snail Games or Valve.',
  },
};

/** The shape every language file has to follow. */
export type Text = typeof en;
