# Contributing to Open Hide and Seek

Thanks for wanting to help! The project is deliberately simple: a static site with no build step, no framework and no backend.

## Getting started

```sh
git clone https://github.com/<you>/open-hide-and-seek.git
cd open-hide-and-seek
python -m http.server 8000     # then open http://localhost:8000
```

Edit a file and refresh the browser. That's the whole workflow.

## Where things live

| File | What's inside |
| --- | --- |
| `index.html` | Markup for every screen (home, lobby, hide, seek, result, final, watch) |
| `css/style.css` | All styles. Colours and sizes are CSS variables at the top. |
| `js/game.js` | Game logic, in sections: regions, settings, translations, Street View, maps, screens, league, solo modes, multiplayer (host side, player side), rendering, reload survival |
| `js/i18n.js` | English and German translations |

## Common changes

### Translate the game

1. Copy the `en` block in `js/i18n.js` and translate the values. The keys are the Ukrainian source strings; leave them as they are. `{0}`, `{1}` are placeholders.
2. Add the language code to `LANGS` and `LOC` near the top of `js/game.js`.
3. Add an `<option>` to the `#lang` select in `index.html`.

### Add a region

Add an entry to `REG` in `js/game.js`:

```js
paris: { n: 'Париж', scale: 3, rad: 300, boxes: [[2.25, 48.81, 2.42, 48.90]] },
```

- `n`: the name (add a translation of it to `js/i18n.js`)
- `scale`: km at which a guess is worth about a third of the points; use roughly the region's size divided by 10
- `rad`: search radius for random panoramas, in metres
- `boxes`: one or more `[west, south, east, north]` boxes where random places are picked

### Change the look

Start with the variables in `:root` at the top of `css/style.css`. Please keep both light and dark themes working; most colours use `light-dark()`.

## Before you open a pull request

- Play a solo **Quick game** to the end.
- Play a **Classic** game with two browser tabs: create a room in one and join it from the other.
- Check a narrow window (about 390 px wide) for the screens you touched.
- Keep the code style: 2-space indent, semicolons, small functions, comments that explain *why*.

## Reporting bugs

Open an issue with what you did, what you expected and what happened. Include your browser, and the console output if there's an error (F12 → Console).
