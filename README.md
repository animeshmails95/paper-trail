# Paper Trail: an AI scrapbook journal

Drop in your photos and photos of your handwritten notes. Claude (an AI) looks at them, reads your handwriting, and writes captions, journal notes, labels and sticker ideas. The site then lays it all out as an open two-page scrapbook spread with taped polaroids, torn labels and stickers. You can drag things around, tilt them, edit the words, shuffle the layout, and print or save it as a PDF.

## What's in this folder

| File | What it is (in plain words) |
|---|---|
| `index.html` | The skeleton: what's on the page (buttons, upload boxes, the book). |
| `style.css` | The outfit: colours, fonts, paper texture, tape, polaroids. |
| `app.js` | The brain: shrinks your pictures, asks the AI, places everything, handles dragging. |

No build tools, no installs. Open `index.html` in a browser and it works.

## How the AI part stays safe on a free static site

GitHub Pages can only serve files. It can't keep a secret (like an AI key) hidden. So instead of putting a key in the code, each visitor pastes **their own** Claude API key in **⚙︎ AI key**. It's saved only in their own browser and sent only to Anthropic. Without a key the site runs in **demo mode** with made-up captions, so anyone can still try it, and **See an example** shows a finished spread instantly.

## Put it online (GitHub Pages)

1. Create a public repository on GitHub and upload these 3 files.
2. Go to **Settings → Pages**, pick **Deploy from a branch**, branch `main`, folder `/ (root)`, and save.
3. After a minute your site is live at `https://<your-username>.github.io/<repo-name>/`.
