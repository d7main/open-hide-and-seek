<p align="center">
  <a href="https://d7main.github.io/open-hide-and-seek/"><img src="docs/social.png" alt="Open Hide and Seek: hide anywhere on Earth, your friends hunt you down in Street View" width="880"></a>
</p>

<h1 align="center">Open Hide and Seek</h1>

<p align="center">
  <b>Hide anywhere on Earth. Your friends hunt you down in Street View.</b><br>
  A free, open-source multiplayer browser game. No sign-up, no ads, no API keys, no install.
</p>

<p align="center">
  <a href="https://d7main.github.io/open-hide-and-seek/"><img alt="Play now" src="https://img.shields.io/badge/%E2%96%B6%20Play%20now-free%20in%20your%20browser-ff6a3d?style=for-the-badge"></a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/d7main/open-hide-and-seek?color=14b8a6"></a>
  <a href="https://github.com/d7main/open-hide-and-seek/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/d7main/open-hide-and-seek?style=flat&color=ffc23d"></a>
  <img alt="No build step" src="https://img.shields.io/badge/build%20step-none-7c5cff">
  <img alt="Languages" src="https://img.shields.io/badge/UI-English%20%C2%B7%20Deutsch%20%C2%B7%20%D0%A3%D0%BA%D1%80%D0%B0%D1%97%D0%BD%D1%81%D1%8C%D0%BA%D0%B0-3a8bff">
  <a href="CONTRIBUTING.md"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-16a34a"></a>
</p>

<p align="center">
  <a href="#-how-it-plays">How it plays</a> ·
  <a href="#-features">Features</a> ·
  <a href="#-run-your-own-copy">Run your own</a> ·
  <a href="#-contributing">Contributing</a> ·
  <a href="README.uk.md">Українською</a>
</p>

<p align="center">
  <img src="docs/demo.gif" alt="Demo: pick a spot, seek in Street View, see the results" width="820">
</p>

---

## 🎲 How it plays

Like geo-guessing games, but your friends are the places.

1. **Hide.** Click anywhere on the world map. The game snaps you to the nearest Street View panorama: a back street in Tokyo, a farm road in Argentina, your own neighbourhood.
2. **Seek.** Everyone drops into someone else's hiding spot with nothing but the view. Read the signs, the language, the cars, the trees, then put a pin on the map.
3. **Score.** Up to 5,000 points per search: the closer the better. Hiders earn a bonus when nobody finds them, and **they watch the seekers' pins move live** while they're being hunted.

Send a 5-letter room code (or a link) to your friends and you're playing in under a minute. Nobody needs an account.

<table>
  <tr>
    <td width="50%"><img src="docs/seek.jpg" alt="Seeking in Street View with the minimap"><br><sub><b>Seek:</b> look around in Street View, pin your guess on the minimap.</sub></td>
    <td width="50%"><img src="docs/watch.png" alt="The hider watches seekers' pins live"><br><sub><b>Hide:</b> watch everyone's pins close in on you, live.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/result.png" alt="Round result on the map"><br><sub><b>Reveal:</b> see how close everyone got, with a running scoreboard.</sub></td>
    <td width="50%"><img src="docs/final.png" alt="Final screen with league points"><br><sub><b>Win:</b> climb the league from Rookie to Legend.</sub></td>
  </tr>
</table>

## ✨ Features

**Game modes**

| Mode | Players | What happens |
| --- | --- | --- |
| 🫣 **Classic hide and seek** | 2+ online | Everyone hides at once, then the whole room hunts each hider in turn. |
| 🔎 **Everyone seeks** | 1+ online | The game hides a spot and everyone races to find it. |
| ⚡ **Quick game** | solo | 5 random places, up to 25,000 points. |
| 📅 **Daily hunt** | solo | The same 5 places for everyone today. Compare with friends. |
| 🔥 **Streak** | solo | Places in a row, and every target has to be closer than the last. |

**Built for playing with friends**

- 👀 **Watch them hunt you.** Seekers' pins move live on the hider's map, and a hider can ask a seeker to share their screen to watch them search.
- 🏆 **League.** Your personal rank goes from Rookie to Bronze, Silver, Gold, Platinum, Diamond and Legend. Every game moves your league points, and your badge shows next to your name in rooms. Each room also keeps a running table of wins.
- 🔄 **Survives a reload.** If the host refreshes, the room comes back with the same code and scores while everyone waits. Players who refresh rejoin on their own.
- 💬 Chat, kick, auto-advance between rounds, and reconnecting with your score intact.
- 🗺️ **9 regions:** the whole world, Europe, USA, Ukraine, Czechia, and city maps of Prague, Kyiv, Lviv and Liberec.
- 🌍 English, German and Ukrainian UI; kilometres or miles; light and dark themes; works on phones.

<p align="center">
  <img src="docs/lobby.png" alt="Room lobby with room code, league badges and room standings" width="49%">
  <img src="docs/home-dark.png" alt="Home screen in dark mode" width="49%">
</p>

## 🚀 Run your own copy

It's a static site: plain HTML, CSS and JavaScript, with no build step and no backend.

```sh
git clone https://github.com/d7main/open-hide-and-seek.git
cd open-hide-and-seek
python -m http.server 8000     # or any static server, then open http://localhost:8000
```

Opening `index.html` directly works too, but room links (`…/#ABCDE`) need http or https.

**Host it free on GitHub Pages:** fork the repo, then Settings → Pages → *Deploy from a branch* → `main` / root. A minute later it's live at `https://<you>.github.io/open-hide-and-seek/`.

## 🔧 How it works

| Part | How |
| --- | --- |
| Maps | [Leaflet](https://leafletjs.com) with Google map tiles |
| Finding panoramas | Google Maps JavaScript API `StreetViewService`, loaded without a key |
| Showing panoramas | The Google Maps embed, by panorama ID |
| Multiplayer | Peer-to-peer WebRTC through [PeerJS](https://peerjs.com). The host's browser is the server: it holds the game state and sends each player only what they're allowed to see, so nobody can peek at other hiding spots. |
| Live screens | WebRTC screen sharing between players (opt-in, desktop browsers) |
| Storage | `localStorage` for your name, settings, records and league; `sessionStorage` so a room survives a reload |

```
index.html      markup for every screen
css/style.css   all styles; design tokens at the top
js/game.js      game logic: solo modes, league, multiplayer, rendering
js/i18n.js      English and German strings, keyed by the Ukrainian source text
docs/           README images
```

## 🤝 Contributing

Contributions are very welcome. There's no toolchain to set up: edit a file, refresh the browser. See **[CONTRIBUTING.md](CONTRIBUTING.md)** for the details.

Good first ideas:

- 🌐 **Translate the game** into your language. It's one block in `js/i18n.js` plus two lines.
- 🗺️ **Add a region**, such as your country or city. Regions are a few bounding boxes in `js/game.js`.
- 🧩 New modes: teams, a "hot and cold" hint, or a fixed set of places a friend can challenge you with.
- 📱 Install as an app (PWA) and other mobile polish.
- 🔊 Optional sound effects and music.

## ⚠️ Limitations

- **The host's tab is the server.** Reloading it is fine; closing it ends the room after about a minute.
- **Google services are used without a key**, which is unofficial. If Google changes them, parts of the game can stop working. When the panorama lookup can't load, the game falls back to famous city spots.
- Peer-to-peer connections can fail on some strict corporate or mobile networks (no TURN relay is configured).
- The league lives in your browser. With no server it's for bragging rights, not prizes.

## 📜 License

[MIT](LICENSE) © [d7main](https://github.com/d7main) (Demian Zaiats).
Map data and imagery © Google. This project is not affiliated with or endorsed by Google.

<p align="center"><sub>If this made you smile, a ⭐ helps other people find it.</sub></p>
