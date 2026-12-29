# scroll-demos

Four scroll-story pages in plain HTML, CSS and JavaScript. No build step.

| Page | What the scroll does |
|---|---|
| `site/burger/` | A burger is built, opened into layers and lands on the menu |
| `site/coffee/` | Espresso pours, the camera dives in, then a ring of coffee bags |
| `site/freight/` | A container is loaded onto a truck, then the services slide past |
| `site/fibres/` | Fibres of light, drawn in code |

All brands are invented.

## Run it

```
python3 -m http.server 8080 -d site
```

Then open http://localhost:8080. Opening the files directly does not work, because the film is fetched.

## Put it live

Import this repository in Vercel and deploy. `vercel.json` already points it at the `site` folder.

How the film scrubbing works, and what is still to test on real phones: [HANDOFF.md](HANDOFF.md). Licences: [THIRD_PARTY.md](THIRD_PARTY.md).
