/*
 * The privacy notice (gamehubdb.io/privacy/), in English and German. The other languages show the
 * English one and say so. Change both versions together, and UPDATED with them.
 *
 * It describes what the website, the launcher, the update service and LauncherDB really do: when one of
 * them starts to keep or send something else, this text has to change first.
 * In the texts, **words** are bold and [words](address) is a link.
 */
import type { Operator } from './operator';

export const UPDATED = '2026-12-30';

export type Block = string | { list: string[] } | { head: string[]; rows: string[][] };
export interface Section {
  id: string;
  title: string;
  blocks: Block[];
}

const EMAIL = '[contact@gamehubdb.io](mailto:contact@gamehubdb.io)';

function en(o: Operator): Section[] {
  const who =
    o.names.length > 1
      ? `${o.names.join(' and ')} run GameHub together and are jointly responsible for your data.`
      : o.names.length
        ? `${o.names[0]} runs GameHub and is responsible for your data.`
        : 'GameHub is run by two people together. We are jointly responsible for your data.';
  return [
    {
      id: 'responsible',
      title: 'Who is responsible',
      blocks: [
        who,
        ...(o.address.length ? [o.address.join(', ')] : []),
        `E-mail: ${EMAIL}. You can write to us there about anything in this notice.`,
        ...(o.names.length === 1
          ? []
          : ['One of us looks after the server database, the owner accounts and the server they run on. The other looks after the website, the launcher, its update service and our e-mail.']),
        'This notice covers the website www.gamehubdb.io, the GameHub launcher and the server database at api.gamehubdb.io (LauncherDB).',
      ],
    },
    {
      id: 'website',
      title: 'When you visit the website',
      blocks: [
        'Your browser sends your IP address, as with any website, so that we can send you the page. It reaches us through Cloudflare, which protects and delivers the site. Our own web server does not store it.',
        'Pages with a download button also ask our update service at app.gamehubdb.io for the newest version. It runs on our own server and does not store your IP address.',
        'If you open a server list, look up a server or use a “Join with GameHub” page, your browser loads the public server list from api.gamehubdb.io. We do not record what you search for.',
        'The website remembers your language in your browser. That setting stays on your device and is not sent to us.',
        'Legal reason: our legitimate interest in showing you a working and safe website.',
      ],
    },
    {
      id: 'launcher',
      title: 'When you use the launcher',
      blocks: [
        'The launcher has no account and does not send us your name, your Steam ID, your favourites or the servers you play on. When you open a server’s details, it asks us for that server’s player history. We do not record who asked.',
        {
          list: [
            '**Server lists, updates and share links.** The launcher asks our servers for these, which shows them your IP address. We use it to limit too many requests. For that we keep it only in memory, not in our database. Launcher versions up to 0.1.15 use the older update and share-link service at Mittwald in Germany. Its access logs keep your full IP address for 7 days and a shortened one for up to 60 days, with the time, the address requested and the name of the app or browser.',
            '**Counting downloads and use.** We count downloads and how many copies check for updates each day. To count each connection once, the IP address is turned into a code that cannot be traced back and that changes daily. Only the totals are stored.',
            '**Mod lists.** When the launcher reads a DayZ server, it sends us the server’s address, its mods and whether it has a password. Nothing about you is included. We delete these reports after 30 days.',
            '**Friends.** If you turn this on, the launcher reads from Steam on your PC which friends are playing. This stays on your PC.',
          ],
        },
        'The launcher also contacts others directly, and they see your IP address: game servers, Steam, Cloudflare for a short speed test, and Facepunch or RustMaps when you open a Rust map picture.',
        'Legal reason: our legitimate interest in running the launcher, keeping it up to date and protecting it from misuse. The friends feature only runs if you turn it on.',
      ],
    },
    {
      id: 'owners',
      title: 'When you sign in as a server owner',
      blocks: [
        'You only need this to prove that a game server is yours. You sign in on Steam’s own website. We never see your password.',
        {
          head: ['What we keep', 'Why', 'How long'],
          rows: [
            ['Your Steam ID', 'To recognise you', 'Until you delete your data'],
            ['When your account was made and when you last signed in', 'To run the account and notice misuse', 'Until you delete your data'],
            ['Which servers you proved, and when', 'To show they are yours', 'Until you remove them or delete your data'],
            ['Codes waiting to be found in a server’s name', 'To check the proof', '7 days'],
            ['Your sign-in, stored as a code we cannot turn back', 'To keep you signed in', '30 days, or until you sign out'],
          ],
        },
        'We do not ask Steam for your name, e-mail address or friends.',
        'We use two cookies, both only for signing in: one that keeps you signed in for 30 days, and one that protects the sign-in itself for 15 minutes. The service cannot work without them, so we do not ask for consent.',
        'You can delete all of this at any time with “Delete my data” on the page My servers. Your Steam account is not affected.',
        'Legal reason: we need this data to provide the service you asked for.',
      ],
    },
    {
      id: 'mail',
      title: 'When you write to us',
      blocks: [
        'If you send us an e-mail, we use your address and what you write to answer you. Only the two of us can read it, in our mailboxes and in our private team hub, which runs on our own server. We delete the messages one year after your question is settled, unless a law makes us keep them longer.',
        'Legal reason: our legitimate interest in answering you.',
      ],
    },
    {
      id: 'game-servers',
      title: 'Data about game servers',
      blocks: [
        'GameHub lists public game servers. The information comes from Steam, from the games’ own server lists and from the servers themselves, which publish it so that players can find them.',
        'We store the server’s address, name, description, map, mods, settings, player numbers, online times and hosting company. We also store its public website and Discord link, with the name and size of that Discord community. The country comes from the IP address (data powered by [IPinfo](https://ipinfo.io)).',
        'This is normally not about a person. It can be if you run a server from home, or if your name is in the server’s name or description.',
        'We do not store the names or Steam IDs of the players on a server. When a server sends us its player list, we only count the entries.',
        'We keep single player counts for up to 90 days. Daily figures and the history of a server are kept for longer, because they show how servers develop.',
        'If you run a server and do not want it listed, or something in its entry is wrong, write to us.',
        'Legal reason: our legitimate interest, and that of players, in an honest overview of public game servers.',
      ],
    },
    {
      id: 'others',
      title: 'Who else is involved',
      blocks: [
        'We do not sell personal data. These companies work for us or are part of the service:',
        {
          head: ['Company', 'What it does'],
          rows: [
            ['Hostinger', 'Runs our server, in Manchester, United Kingdom'],
            ['Cloudflare', 'Delivers and protects the website and the server lists, and stores our backups, in Western Europe'],
            ['Mittwald (Germany)', 'Runs our e-mail, and the older update and share-link service for launcher versions up to 0.1.15'],
            ['Valve (Steam)', 'Confirms who you are when you sign in. Valve’s own privacy policy applies there'],
          ],
        },
        'Our server is in the United Kingdom. The European Commission has [decided that personal data may flow freely from the EU to the UK](https://europa.eu/newsroom/ecpc-failover/pdf/ip-25-3059_en.pdf).',
        'Cloudflare and Valve are US companies, so data can reach the USA. Both take part in the EU-US Data Privacy Framework and its UK extension, which set rules for protecting it there.',
      ],
    },
    {
      id: 'backups',
      title: 'Backups',
      blocks: ['We back up the database every night. Deleted data stays in these backups for up to 30 more days and is then gone. We only use backups to repair the service.'],
    },
    {
      id: 'rights',
      title: 'Your rights',
      blocks: [
        'You can ask us at any time to:',
        {
          list: [
            'tell you what we keep about you and give you a copy',
            'correct it',
            'delete it',
            'use it less, or not at all while a question is open',
            'hand over the data you gave us in a common file format',
          ],
        },
        '**You can also object** when we rely on our legitimate interest. Tell us why, and we stop unless we have strong reasons not to.',
        `Write to ${EMAIL}. We answer within a month. We may ask you to sign in with Steam, to be sure the account is yours.`,
        'We make no automated decisions about people.',
      ],
    },
    {
      id: 'complaints',
      title: 'Complaints',
      blocks: [
        `If you think we handle your data wrongly, write to ${EMAIL}. We confirm that we received your complaint within 30 days, look into it and tell you the result.`,
        'You can also complain to the authority where you live. In the UK that is the [Information Commissioner’s Office](https://ico.org.uk/make-a-complaint/), in Germany the data protection authority of your state.',
      ],
    },
    { id: 'changes', title: 'Changes', blocks: ['We update this notice when GameHub changes. The date at the top says when that last happened.'] },
  ];
}

function de(o: Operator): Section[] {
  const who =
    o.names.length > 1
      ? `${o.names.join(' und ')} betreiben GameHub zusammen und sind gemeinsam für deine Daten verantwortlich.`
      : o.names.length
        ? `${o.names[0]} betreibt GameHub und ist für deine Daten verantwortlich.`
        : 'GameHub wird von zwei Personen zusammen betrieben. Wir sind gemeinsam für deine Daten verantwortlich.';
  return [
    {
      id: 'responsible',
      title: 'Wer verantwortlich ist',
      blocks: [
        who,
        ...(o.address.length ? [o.address.join(', ')] : []),
        `E-Mail: ${EMAIL}. Dort kannst du uns zu allem schreiben, was hier steht.`,
        ...(o.names.length === 1
          ? []
          : ['Einer von uns kümmert sich um die Serverdatenbank, die Konten der Serverbetreiber und den Server, auf dem beides läuft. Der andere kümmert sich um die Website, den Launcher, dessen Update-Dienst und unsere E-Mails.']),
        'Diese Erklärung gilt für die Website www.gamehubdb.io, den GameHub Launcher und die Serverdatenbank unter api.gamehubdb.io (LauncherDB).',
      ],
    },
    {
      id: 'website',
      title: 'Wenn du die Website besuchst',
      blocks: [
        'Dein Browser schickt wie bei jeder Website deine IP-Adresse mit, damit wir dir die Seite senden können. Sie erreicht uns über Cloudflare. Das Unternehmen schützt die Website und liefert sie aus. Unser eigener Webserver speichert sie nicht.',
        'Seiten mit einem Download-Button fragen außerdem unseren Update-Dienst unter app.gamehubdb.io nach der neuesten Version. Er läuft auf unserem eigenen Server und speichert deine IP-Adresse nicht.',
        'Wenn du eine Serverliste öffnest, einen Server suchst oder eine Seite „Join with GameHub“ nutzt, lädt dein Browser die öffentliche Serverliste von api.gamehubdb.io. Wonach du suchst, zeichnen wir nicht auf.',
        'Die Website merkt sich deine Sprache in deinem Browser. Diese Einstellung bleibt auf deinem Gerät und wird uns nicht geschickt.',
        'Rechtsgrundlage: unser berechtigtes Interesse daran, dir eine funktionierende und sichere Website zu zeigen (Art. 6 Abs. 1 Buchst. f DSGVO).',
      ],
    },
    {
      id: 'launcher',
      title: 'Wenn du den Launcher nutzt',
      blocks: [
        'Der Launcher hat kein Konto. Er schickt uns weder deinen Namen noch deine Steam-ID, deine Favoriten oder die Server, auf denen du spielst. Wenn du die Details eines Servers öffnest, fragt er uns nach dessen Spielerverlauf. Wer gefragt hat, zeichnen wir nicht auf.',
        {
          list: [
            '**Serverlisten, Updates und Links zum Teilen.** Der Launcher holt sie von unseren Servern, die dabei deine IP-Adresse sehen. Wir nutzen sie, um zu viele Anfragen zu begrenzen. Dafür behalten wir sie nur im Arbeitsspeicher, nicht in unserer Datenbank. Launcher-Versionen bis 0.1.15 nutzen den älteren Dienst für Updates und Links bei Mittwald in Deutschland. Dessen Zugriffsprotokolle enthalten deine volle IP-Adresse für 7 Tage und eine gekürzte für bis zu 60 Tage, dazu die Uhrzeit, die aufgerufene Adresse und den Namen der App oder des Browsers.',
            '**Zählen von Downloads und Nutzung.** Wir zählen Downloads und wie viele Launcher am Tag nach Updates fragen. Damit jede Verbindung nur einmal zählt, wird aus der IP-Adresse ein Code, der sich nicht zurückverfolgen lässt und täglich wechselt. Gespeichert werden nur die Summen.',
            '**Mod-Listen.** Wenn der Launcher einen DayZ-Server ausliest, schickt er uns die Adresse des Servers, seine Mods und ob er ein Passwort hat. Über dich steht nichts darin. Wir löschen diese Meldungen nach 30 Tagen.',
            '**Freunde.** Wenn du das einschaltest, liest der Launcher auf deinem PC aus Steam, welche Freunde gerade spielen. Das bleibt auf deinem PC.',
          ],
        },
        'Der Launcher verbindet sich auch direkt mit anderen, die dabei deine IP-Adresse sehen: mit Spielservern, mit Steam, mit Cloudflare für einen kurzen Geschwindigkeitstest und mit Facepunch oder RustMaps, wenn du ein Kartenbild von Rust öffnest.',
        'Rechtsgrundlage: unser berechtigtes Interesse daran, den Launcher zu betreiben, aktuell zu halten und vor Missbrauch zu schützen (Art. 6 Abs. 1 Buchst. f DSGVO). Die Freunde-Funktion läuft nur, wenn du sie einschaltest.',
      ],
    },
    {
      id: 'owners',
      title: 'Wenn du dich als Serverbetreiber anmeldest',
      blocks: [
        'Das brauchst du nur, um zu zeigen, dass ein Spielserver dir gehört. Du meldest dich auf der Website von Steam an. Dein Passwort sehen wir nie.',
        {
          head: ['Was wir speichern', 'Wofür', 'Wie lange'],
          rows: [
            ['Deine Steam-ID', 'Um dich zu erkennen', 'Bis du deine Daten löschst'],
            ['Wann dein Konto angelegt wurde und wann du dich zuletzt angemeldet hast', 'Um das Konto zu führen und Missbrauch zu bemerken', 'Bis du deine Daten löschst'],
            ['Welche Server du bestätigt hast und wann', 'Um zu zeigen, dass sie dir gehören', 'Bis du sie entfernst oder deine Daten löschst'],
            ['Codes, die noch im Namen eines Servers gefunden werden müssen', 'Um den Nachweis zu prüfen', '7 Tage'],
            ['Deine Anmeldung, gespeichert als Code, den wir nicht zurückrechnen können', 'Damit du angemeldet bleibst', '30 Tage oder bis du dich abmeldest'],
          ],
        },
        'Wir fragen Steam nicht nach deinem Namen, deiner E-Mail-Adresse oder deinen Freunden.',
        'Wir verwenden zwei Cookies, beide nur für die Anmeldung: Eines hält dich 30 Tage angemeldet, eines schützt 15 Minuten lang die Anmeldung selbst. Ohne sie funktioniert der Dienst nicht, deshalb fragen wir nicht nach einer Einwilligung.',
        'Du kannst das alles jederzeit mit „Meine Daten löschen“ auf der Seite „Meine Server“ löschen. Dein Steam-Konto ist davon nicht betroffen.',
        'Rechtsgrundlage: Wir brauchen diese Daten für den Dienst, den du nutzen möchtest (Art. 6 Abs. 1 Buchst. b DSGVO).',
      ],
    },
    {
      id: 'mail',
      title: 'Wenn du uns schreibst',
      blocks: [
        'Wenn du uns eine E-Mail schickst, nutzen wir deine Adresse und deinen Text, um dir zu antworten. Lesen können sie nur wir beide, in unseren Postfächern und in unserem privaten Team-Bereich, der auf unserem eigenen Server läuft. Wir löschen die Nachrichten ein Jahr, nachdem deine Frage geklärt ist, außer ein Gesetz verpflichtet uns, sie länger aufzubewahren.',
        'Rechtsgrundlage: unser berechtigtes Interesse daran, dir zu antworten (Art. 6 Abs. 1 Buchst. f DSGVO).',
      ],
    },
    {
      id: 'game-servers',
      title: 'Daten über Spielserver',
      blocks: [
        'GameHub listet öffentliche Spielserver auf. Die Angaben kommen von Steam, aus den Serverlisten der Spiele und von den Servern selbst, die sie veröffentlichen, damit Spieler sie finden.',
        'Wir speichern Adresse, Namen, Beschreibung, Karte, Mods, Einstellungen, Spielerzahlen, Online-Zeiten und Hosting-Anbieter des Servers. Dazu kommen seine öffentliche Website und sein Discord-Link, mit Namen und Größe dieser Discord-Community. Das Land ergibt sich aus der IP-Adresse (Daten von [IPinfo](https://ipinfo.io)).',
        'Das betrifft normalerweise keine Person. Es kann aber so sein, wenn du einen Server zu Hause betreibst oder dein Name im Namen oder in der Beschreibung des Servers steht.',
        'Namen oder Steam-IDs der Spieler auf einem Server speichern wir nicht. Schickt uns ein Server seine Spielerliste, zählen wir nur die Einträge.',
        'Einzelne Spielerzahlen behalten wir bis zu 90 Tage. Tageswerte und den Verlauf eines Servers behalten wir länger, weil sie zeigen, wie sich Server entwickeln.',
        'Wenn du einen Server betreibst und er nicht aufgelistet werden soll oder etwas in seinem Eintrag nicht stimmt, schreib uns.',
        'Rechtsgrundlage: unser berechtigtes Interesse und das der Spieler an einem ehrlichen Überblick über öffentliche Spielserver (Art. 6 Abs. 1 Buchst. f DSGVO).',
      ],
    },
    {
      id: 'others',
      title: 'Wer noch beteiligt ist',
      blocks: [
        'Wir verkaufen keine personenbezogenen Daten. Diese Unternehmen arbeiten für uns oder gehören zum Dienst:',
        {
          head: ['Unternehmen', 'Was es macht'],
          rows: [
            ['Hostinger', 'Betreibt unseren Server in Manchester, Vereinigtes Königreich'],
            ['Cloudflare', 'Liefert die Website und die Serverlisten aus, schützt sie und bewahrt unsere Backups in Westeuropa auf'],
            ['Mittwald (Deutschland)', 'Betreibt unsere E-Mail und den älteren Dienst für Updates und Links der Launcher-Versionen bis 0.1.15'],
            ['Valve (Steam)', 'Bestätigt bei der Anmeldung, wer du bist. Dort gilt die Datenschutzerklärung von Valve'],
          ],
        },
        'Unser Server steht im Vereinigten Königreich. Die Europäische Kommission hat [entschieden, dass personenbezogene Daten frei aus der EU dorthin fließen dürfen](https://europa.eu/newsroom/ecpc-failover/pdf/ip-25-3059_en.pdf) (auf Englisch).',
        'Cloudflare und Valve sind Unternehmen aus den USA, deshalb können Daten dorthin gelangen. Beide nehmen am Datenschutzrahmen zwischen der EU und den USA und an dessen Erweiterung für das Vereinigte Königreich teil. Diese regeln, wie die Daten dort geschützt werden.',
      ],
    },
    {
      id: 'backups',
      title: 'Backups',
      blocks: ['Wir sichern die Datenbank jede Nacht. Gelöschte Daten bleiben noch bis zu 30 Tage in diesen Backups und sind dann weg. Wir nutzen Backups nur, um den Dienst zu reparieren.'],
    },
    {
      id: 'rights',
      title: 'Deine Rechte',
      blocks: [
        'Du kannst jederzeit von uns verlangen, dass wir:',
        {
          list: [
            'dir sagen, was wir über dich speichern, und dir eine Kopie geben',
            'es berichtigen',
            'es löschen',
            'es nur eingeschränkt nutzen oder gar nicht, solange eine Frage offen ist',
            'dir die Daten, die du uns gegeben hast, in einem gängigen Dateiformat geben',
          ],
        },
        '**Du kannst auch widersprechen,** wenn wir uns auf unser berechtigtes Interesse stützen. Sag uns, warum, dann hören wir damit auf, außer wir haben zwingende Gründe dagegen.',
        `Schreib an ${EMAIL}. Wir antworten innerhalb eines Monats. Vielleicht bitten wir dich, dich über Steam anzumelden, damit wir sicher sind, dass das Konto dir gehört.`,
        'Wir treffen keine automatisierten Entscheidungen über Personen.',
      ],
    },
    {
      id: 'complaints',
      title: 'Beschwerden',
      blocks: [
        `Wenn du meinst, dass wir mit deinen Daten falsch umgehen, schreib an ${EMAIL}. Wir bestätigen dir innerhalb von 30 Tagen, dass deine Beschwerde angekommen ist, prüfen sie und sagen dir das Ergebnis.`,
        'Du kannst dich auch bei der Behörde beschweren, die für deinen Wohnort zuständig ist. In Deutschland ist das die Datenschutzbehörde deines Bundeslandes, im Vereinigten Königreich das [Information Commissioner’s Office](https://ico.org.uk/make-a-complaint/).',
      ],
    },
    { id: 'changes', title: 'Änderungen', blocks: ['Wir passen diese Erklärung an, wenn sich GameHub ändert. Das Datum oben zeigt, wann das zuletzt war.'] },
  ];
}

/** The notice in this language, or in English where there is no translation. */
export function privacyNotice(lang: string, operator: Operator): { lang: string; sections: Section[] } {
  return lang === 'de' ? { lang, sections: de(operator) } : { lang: 'en', sections: en(operator) };
}
