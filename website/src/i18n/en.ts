/*
 * All text of the website in English, the source every translation follows.
 * Keep the shape identical in every language file (TypeScript checks it).
 *
 * Titles use two marks (see Rich.astro): `|` starts a new line, `*word*` is drawn in the accent colour.
 * Only write what is true for the current build.
 */
export const en = {
  meta: {
    title: 'GameHub – DayZ server browser and mod launcher',
    description: 'Find DayZ servers, get their mods and join in one click. Free for Windows.',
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
    eyebrow: 'DayZ server browser & mod launcher',
    // Placeholder numbers; later filled live from the server API
    servers: { n: '3,564', label: 'servers' },
    players: { n: '16,308', label: 'players online' },
    lines: ['Find it.', 'Load it.', 'Play it.'],
    lead: 'Every populated DayZ server in one list. GameHub shows which mods a server needs and how long until you can join, gets them through Steam and puts you in the game with one click.',
    seeHow: 'See how it works',
    alt: 'GameHub server browser: search bar, tabs for all servers, favourites, played servers, friends and direct connect, the server list and the details of the selected server with its mods.',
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
        title: 'Every server. Filtered.',
        text: 'Thousands of servers, sorted by players, with the ping of every one. Search, pick a map, a region, 1PP or 3PP, or servers that need a certain mod. Fake servers, bot farms and copycats are hidden, and a hover tells you why.',
        tags: ['Map', 'Region', '1PP / 3PP', 'Needs mod', 'No fake servers'],
        alt: 'Server list filtered to Livonia and servers that are not full, with the region menu open: EU, US East, US West, RU/CIS, Asia, Australia, South America and Africa, each with its number of servers.',
      },
      {
        title: 'Mods, handled.',
        text: 'GameHub knows which mods a server needs and which you already have. Missing or outdated ones download through Steam, with progress and time left. Fix all brings everything up to date, Clean up frees space, and after you play GameHub checks the mods you used and offers a repair if one is broken.',
        tags: ['Steam Workshop', 'Fix all', 'Clean up', 'Repair'],
        alt: 'Mods page: installed mods with status icons, size, last use and the servers they are used on. Two mods need an update; a download runs in the top bar at 33 %.',
      },
      {
        title: 'Know when you are in.',
        text: 'Every server in the list tells you how long until you can play: now, or the minutes its missing mods need. Open one and you see which mods, how big and about how long, measured on your own connection.',
        tags: ['Time to join', 'Missing mods', 'Your speed'],
        alt: 'Server list where every server shows how long until you can join, from "now" to a few minutes. The selected server needs 3 mods, 1.2 GB, about 3 minutes.',
      },
      {
        title: 'One click to join.',
        text: 'Press Join and DayZ starts with exactly the right mods, straight onto the server. Right before that, GameHub asks the server again: did its mods change, does it want a password, do you own the DLC it needs? Mods missing? Download & join gets them first and starts the game the moment they are ready.',
        tags: ['Download & join', 'Live mod check', 'DLC check', 'Password'],
        alt: 'Overlay "DayZ is loading" while DayZ starts and connects to the chosen server.',
      },
      {
        title: 'Play with friends.',
        text: 'Turn it on and the Friends tab shows which of your Steam friends play DayZ right now, and on which server. Pick their server and you join with the right mods. Want someone to join you? Share a link that shows up as a server card in Discord.',
        tags: ['Friends tab', 'Share link', 'Opt-in'],
        alt: 'Friends tab: the servers your Steam friends play on right now, with a friend count on each. The selected server shows "2 friends" and the mods still to download before joining them.',
      },
      {
        title: 'Bring your servers.',
        text: 'Coming from DZSA Launcher? GameHub finds it and imports your favourite and recently played servers. DZSA Launcher itself stays untouched.',
        tags: ['DZSA import', 'Favourites', 'Notes'],
        alt: 'Welcome dialog offering to import 42 favourite and 18 recently played servers from DZSA Launcher.',
      },
      {
        title: 'Make it yours.',
        text: 'Favourites, servers you played and Direct connect each have their own tab. Right-click a server for quick actions, keep a note on it, choose dark or light, and use GameHub in English, German, French, Spanish, Portuguese, Polish, Czech, Russian or Ukrainian.',
        tags: ['Favourites', 'Direct connect', '9 languages', 'Light / Dark'],
        alt: 'GameHub in the light theme: the Favorites tab with a right-click menu open on a server, offering to join, show details, remove it from favourites, copy the address or copy a share link.',
      },
    ],
  },
  stats: {
    labels: ['DayZ servers in the list', 'Players online in the evening', 'Free. No account, no subscription'],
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
    words: { yes: 'Yes', no: 'No', partial: 'Partly', soon: 'Rust next', na: 'n/a' },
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
    flaggedNames: 'Arctic Wolf, Deep Instinct, MaxSecure, SecureAge, Trapmine and the machine-learning engine of Sophos',
    scanDate: '7 December 2026',
    report: 'Full VirusTotal report for {version}',
    reportPending: 'The VirusTotal report for this version follows shortly.',
    whyTitle: 'Why do a few scanners flag it?',
    whyIntro: 'These engines did not find a known virus. They guess with machine learning, from what a file looks like and what it does. A new game launcher hits three of their warning signs:',
    whyPoints: [
      { b: 'New and not signed yet.', t: 'The installer has no code signature and no history, so it has no reputation. Files signed by a known publisher are trusted much more.' },
      { b: 'A common installer type.', t: 'GameHub uses NSIS, a free installer that malware uses too, so some models distrust every NSIS installer.' },
      { b: 'Launcher behaviour.', t: 'GameHub starts other programs (Steam, DayZ), downloads files (mods, updates), asks many servers for their status and updates itself. To a model, that looks like a "dropper".' },
    ],
    whyEnd: 'The names give it away: "susgen" and "low.ml.score" mean "suspicious, generic" and "low machine-learning score", not a found virus. Microsoft Defender, built into Windows, and the other big names find nothing. To be sure you have the real file, compare the checksum below.',
    whySign: { b: 'So why not sign it?', t: 'GameHub is a free hobby project in an early test phase, a test balloon. Signing costs about 10 € a month, and with the server and a domain of its own that is at least 20 € a month for something nobody pays for. Once it is clear that GameHub keeps going, the installer gets signed.' },
    checksumPending: 'The checksum follows with the first public installer.',
    how: 'Compare it with your download: open PowerShell in your Downloads folder and run {cmd}. Both values must match exactly.',
    talksTitle: 'Who GameHub talks to',
    hosts: [
      { who: 'GameHub server', what: 'The server list and app updates. GameHub also shares the mod lists it reads from servers, so everyone sees them: only the server address and its mods, nothing about you.' },
      { who: 'Steam', what: 'Workshop mods, their details and preview images.' },
      { who: 'DayZ servers', what: 'Ping and player count, asked directly like the game does.' },
      { who: 'Cloudflare', what: 'One quick speed test for the "time to join" estimate, only until a real mod download has been measured.' },
    ],
    talksEnd: 'That is all. Discord or Steam pages only open when you click them.',
    facts: [
      { title: 'No account, no tracking', text: 'Nothing about you or your PC is sent anywhere. No analytics, no ads.' },
      { title: 'Not signed yet', text: 'The installer is not code-signed yet, so Windows SmartScreen asks once ("More info", then "Run anyway"). It will be once GameHub leaves the test phase.' },
      { title: 'Easy to remove', text: 'Uninstall it like any other Windows app. Your DayZ and your mods stay as they are.' },
    ],
  },
  games: {
    eyebrow: 'More than one game',
    title: 'One hub.|*Many* worlds.',
    intro: 'GameHub starts with DayZ, but it is built for every game that lives on community servers. Each game gets its own filters, like wipe day and team size for Rust.',
    states: { available: 'Available', dev: 'In development', planned: 'Planned' },
    alt: 'Preview of the Rust server list in GameHub with filters for wipe, team size, rate and region.',
    caption: 'Rust in GameHub, early preview',
  },
  faq: {
    eyebrow: 'FAQ',
    title: 'Good|*questions.*',
    items: [
      { q: 'Is GameHub free?', a: 'Yes. Download it, use it, no subscription and no account.' },
      { q: 'I use DZSA Launcher. Can I switch?', a: 'Yes. On first start GameHub finds DZSA Launcher and offers to import your favourite and recently played servers. DZSA Launcher stays installed and unchanged, so you can use both.' },
      { q: 'Where do the mods come from?', a: 'From the Steam Workshop, through your own Steam. GameHub tells Steam which mods a server needs and waits until they are ready. Nothing is downloaded from anywhere else.' },
      { q: 'Windows shows a warning when I install it. Is it safe?', a: 'The installer is not code-signed yet, so Windows SmartScreen asks once before the first install ("More info", then "Run anyway"). Updates after that install without a prompt. Signing is on the list. Under "Is it safe?" you find the virus scan, the checksum and everything GameHub talks to.' },
      { q: 'What do I need?', a: 'Windows 10 or 11, Steam and DayZ. GameHub uses your existing installation.' },
      { q: 'Can I join a server by IP, or one on my own PC?', a: 'Yes. The Direct connect tab takes any address, and it finds DayZ servers running on your PC. If you allow it, it also looks in your home network.' },
      { q: 'Can I see where my friends play?', a: 'Yes, once you turn it on in Settings. GameHub reads your Steam friends from the Steam client on your PC and shows who plays DayZ and on which server. Nothing about your friends leaves your PC.' },
      { q: 'Which languages does GameHub speak?', a: 'English, German, French, Spanish, Portuguese (Brazil), Polish, Czech, Russian and Ukrainian. It follows your Windows language, and the globe at the top right changes it.' },
      { q: 'I run a server. How do I get listed?', a: 'You do not have to do anything. Every public DayZ server that Steam knows about shows up in GameHub automatically.' },
      { q: 'Which games are next?', a: 'Rust is in development. Arma 3, Project Zomboid and ARK are planned.' },
    ],
  },
  download: {
    eyebrow: 'Free for Windows',
    titleA: 'Ready',
    titleB: 'to play?',
    facts: ['Small download', 'No account needed', 'Updates itself in the background', 'In 9 languages', 'Steam and DayZ required'],
  },
  footer: {
    disclaimer: 'GameHub is not affiliated with Bohemia Interactive, Facepunch or Valve.',
  },
};

/** The shape every language file has to follow. */
export type Text = typeof en;
