<p align="center">
  <img src="docs/home.png" alt="Open Hide and Seek — home screen" width="820">
</p>

<h1 align="center">Open Hide and Seek</h1>

<p align="center">
  Hide anywhere on Earth. Your friends hunt for you in Street View.<br>
  A free, open-source browser game: no accounts, no ads, no API keys, no build step.
</p>

<p align="center">
  <a href="https://d7main.github.io/open-hide-and-seek/"><b>▶ Play now</b></a> ·
  <a href="README.uk.md">Українською</a> ·
  <a href="#run-it-yourself">Run it yourself</a>
</p>

---

## How it works

1. **Hide.** Click anywhere on the world map: the game snaps to the nearest Street View panorama and drops you there.
2. **Seek.** Dropped into someone else's hiding spot, read the clues (signs, language, roads, plants) and put a pin on the minimap.
3. **Score.** Up to 5,000 points per search, the closer the better. Hiders earn a bonus when they're hard to find, and they watch the seekers' pins move live.

## Game modes

| Mode | Players | What happens |
| --- | --- | --- |
| **Classic** | 2+ online | Everyone hides at once, then the whole room hunts each hider in turn. |
| **Everyone seeks** | 1+ online | The game hides a spot; everyone races to find it. |
| **Quick game** | solo | 5 random places, up to 25,000 points. |
| **Daily hunt** | solo | The same 5 places for everyone today. |
| **Streak** | solo | Find places in a row; each target needs to be closer than the last. |

Regions: whole world, Europe, USA, Ukraine, Czechia, Prague, Kyiv, Lviv, Liberec.
Interface languages: Ukrainian, English, German. Distances in km or miles. Light and dark themes follow your system.

Multiplayer extras: room codes and links (`…/#ABCDE`), chat, reconnecting after a dropped connection with your score intact, kicking players, auto-advance between rounds, and optional screen sharing so a hider can watch the seeker look for them.

<p align="center"><img src="docs/result.png" alt="Round result: guess and hiding spot on the map" width="720"></p>

## Run it yourself

It's a static site: three files and no build step.

```sh
git clone https://github.com/d7main/open-hide-and-seek.git
cd open-hide-and-seek
# open index.html directly, or serve the folder (room links need http/https):
python -m http.server 8000      # then open http://localhost:8000
```

**Deploy to GitHub Pages:** Settings → Pages → *Deploy from a branch* → `main` / root. A minute later the game is live at `https://<user>.github.io/open-hide-and-seek/`.

## Under the hood

| Part | How |
| --- | --- |
| Maps | [Leaflet](https://leafletjs.com) with Google map tiles |
| Finding panoramas | Google Maps JavaScript API `StreetViewService`, loaded without a key |
| Showing panoramas | Google Maps embed iframe, by panorama ID |
| Multiplayer | WebRTC through [PeerJS](https://peerjs.com) (public broker `0.peerjs.com`). The host's browser owns the game state and sends each player only what they're allowed to see, so nobody can peek at other hiding spots. |
| Storage | `localStorage` for name, settings and records. Nothing leaves your browser except the game itself. |

```
index.html      markup for every screen
css/style.css   all styles (design tokens at the top)
js/game.js      game logic: solo modes, multiplayer, rendering
js/i18n.js      English and German translations, keyed by the Ukrainian source text
docs/           screenshots for this README
```

## Known limitations

- **The host must keep their tab open** until the game ends: their browser is the server.
- **Google services are used without a key**, which is unofficial. If Google changes them, parts of the game can stop working. When the panorama lookup can't load, the game falls back to a list of famous city spots.
- Peer-to-peer connections can fail on some strict corporate or mobile networks (no TURN server is configured).

## Contributing

Issues and pull requests are welcome. A few pointers:

- No build tools on purpose: edit the files, refresh the browser.
- **Adding a language:** add a block to `js/i18n.js`, add its code to `LANGS` and `LOC` in `js/game.js`, and add an `<option>` to `#lang` in `index.html`.
- **Adding a region:** add an entry to `REG` in `js/game.js`: a name, a scoring `scale` in km, a search radius in metres, and one or more `[west, south, east, north]` boxes. Then add the name to `js/i18n.js`.
- Please test both a solo game and a two-tab multiplayer game before sending a PR.

## License

[MIT](LICENSE) © d7main (Demian Zaiats).
Map data and imagery © Google. This project is not affiliated with Google.
