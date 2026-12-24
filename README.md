# Pitlane Studio

A local web prototype for car customization studios. Load the client's car, pick parts in **Customize** (paint, wheels, body kit, stance), then render the proposed build from the client's own photos: the main photo edited in place, the car in a clean studio, or every photo in one studio sheet. An optional decision model reads the photos, fills the car's make, model family and body style from the FIPE catalog, and compares each render with its source photo.

[Compare a source sheet and its live MAI final](examples/photographed-views-comparison.jpg): the two blue views on the left are demo inputs; the green views on the right are the requested paint change. The earlier [MAI Image 2.7](examples/mai-image-2.7-studio-sheet.jpg) and [GPT Image 2](examples/studio-sheet.jpg) examples extrapolated four angles from one drawing.

## Open the design bay

Requires **Node.js 22.9+**. From the repository directory, install the locked dependencies and start the studio:

```sh
npm ci
npm start
```

Open **http://127.0.0.1:3000**. You can load photos and try the build menu right away. Rendering needs an image service, in one of two ways:

- **Shared Foundry relay (default, no `.env`):** enter your name in the access panel and request access. Give the displayed request ID to the owner, who approves this workstation. Renders and vehicle recognition then use the shared deployments, with a daily allowance per device. No Azure account or API key is needed.
- **Your own credentials:** see [Bring your own provider](#bring-your-own-provider-optional).

**Manage Foundry access (owner):** sign in with `az login`, then use `npm run access -- list` and `npm run access -- approve <requestId>`, `deny <requestId>` or `revoke <requestId>`. Match the request ID with the tester before approving. See [relay operations](foundry-relay/README.md).

## Use it

- **Photos:** load one to four photos of the same car (JPEG, PNG, WebP or HEIC). Photos over 8 MB are scaled down in the browser and HEIC is converted by the studio server. Click a tile to make it the **Main** photo; the x removes it; **Replace all** starts another car. Every photo is sent upright, and JPEGs lose their camera and GPS tags first.
- **Camera angle:** each tile carries its angle. The decision model reads it, a file name such as `traseira.jpg` is the fallback, and you can always change it.
- **Vehicle details:** loading a photo fills **Make and model** and **Body style** when the model is confident. A close call offers the candidates instead of a guess. A set that shows two different cars blocks rendering until you fix it or choose **They are the same car**.
- **Customize:** pick a group, then open a part. A click picks an option and moves to the next part (a part with an extra checkbox stays open); with the keyboard, the arrow keys choose and Enter moves on. **Undo** and **Redo** (Ctrl+Z, Ctrl+Shift+Z) step through part changes. Only the parts you change are requested.
- **Use my product:** in **Wheels** and **Body kit**, upload photos of the real parts the client picked, one photo per part. In Body kit the decision model suggests which part each photo shows; an amber row still needs a part and is not rendered. Product photos share the image service's input limit with the car photos. Shop links cannot be loaded: save the image and upload it.

### Final render

One control picks what the client receives. Only options that make sense for the number of photos are shown.

| Option | Photos | Result |
| --- | --- | --- |
| **Edit photo** (default) | 1 to 4 | The main photo in its own scene and framing. Only the mods change. |
| **Studio** | 1 to 4 | The main photo in a clean studio. The other photos guide the details. |
| **Sheet** | 2 to 4 | Every photo in one studio sheet. With three photos, the missing fourth angle is drawn and a notice names it. |
| **Studio shoot** | 3 or 4 | A new four-angle studio shoot, redrawn by the model from your photos. |

Each press of **Generate render** makes **one image edit**, which the image service bills. The result is a PNG at the size the model returns. **Edit photo** is matched to the photo's aspect ratio when the difference is under 2%, and is never stretched beyond that.

- **Original**, **Source views** and **Render** switch the image on screen; **Compare** slides between the source and the render; **Fill** crops to the frame; **Present** shows the image full screen.
- After a part change the render stays on screen, labeled **earlier build**; after a photo change it reads **other photos**.
- **Render history** keeps the newest 40 renders in this browser, on this address. **Apply build** puts a saved build back in the studio.

### Inspection

When a decision model is available, each render is compared with the image it was made from and with the build. The panel lists what looks wrong (a missing or wrong part, an unrequested change, a plate, the framing), and you decide: **Correct this render** makes one more edit, **Ignore** closes the list. If the check could not run, the panel says so. A correction is not checked again.

Check identifying details (tailgate, lamps, badges, wheels) before showing a concept to a client:

- A generative edit redraws the whole image, so even photographed angles can drift.
- The angle a three-photo **Sheet** draws and every angle in a **Studio shoot** are the model's estimate.
- Exhaust tips only show where a view shows the rear; a rear diffuser never shows from straight ahead. The studio marks parts the chosen view cannot show and leaves them out of the request.
- Small size steps (**Tire size**, **Wheel diameter**) are not followed reliably.

## Bring your own provider (optional)

Copy `.env.example` to `.env` next to `server.js`, fill in one provider and restart.

- **MAI Image on Microsoft Foundry:** set `AZURE_MAI_RESOURCE` to the resource subdomain. The deployment defaults to `MAI-Image-2.7`; set `AZURE_MAI_DEPLOYMENT` for a custom name. Use `AZURE_MAI_API_KEY`, or leave it blank and run `az login` with an identity that has inference access. See the [MAI image edits API](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-mai-image).
- **GPT Image on Azure OpenAI:** leave the MAI fields blank and set `AZURE_OPENAI_RESOURCE`, `AZURE_OPENAI_DEPLOYMENT` and, optionally, `AZURE_OPENAI_API_KEY`.
- **GPT Image on OpenAI:** leave the Azure fields blank and set `OPENAI_API_KEY`. `OPENAI_IMAGE_MODEL` defaults to `gpt-image-2`.

`IMAGE_QUALITY` applies only to GPT Image and defaults to `low`. GPT Image takes up to sixteen input images per edit, the other engines up to five; extra photos are bundled into one detail sheet.

To find an Azure resource and its deployments:

```sh
az cognitiveservices account show -g <resource-group> -n <resource-name> --query properties.customSubDomainName -o tsv
az cognitiveservices account deployment list -g <resource-group> -n <resource-name> --query "[].{Deployment:name,Model:properties.model.name}" -o table
```

### Vehicle recognition

Recognition, product suggestions and the inspection use one decision model.

- **OpenCode Go:** set `OPENCODE_API_KEY`. `VEHICLE_DECISION_MODEL` defaults to `jev-1.14`.
- **Azure:** set `AZURE_DECISION_RESOURCE`, then `AZURE_DECISION_MS_DEPLOYMENT` for [Microsoft-Decision-1.1](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-microsoft-decision) or `AZURE_DECISION_LUNA_DEPLOYMENT` for [GPT-6 Luna](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/decisions), and name that model in `VEHICLE_DECISION_MODEL`. Use `AZURE_DECISION_API_KEY` or `az login`.

Photos go to the configured decision endpoint. A full read takes three or four requests, and each inspection one or two.

Makes and models come from the Brazilian [FIPE](https://deividfortuna.github.io/fipe/) catalog (free, no key), with [BrasilAPI](https://brasilapi.com.br/docs#tag/FIPE) as the fallback. `npm run refresh-catalog` saves a local snapshot to `.cache/fipe-catalog.json`; it names any make it could not read and exits with an error so you can run it again.

## Dev page and Model lab

**http://127.0.0.1:3000/dev.html** is the same design bay with a **DEV** pill: **Reuse last build** loads the parts of the newest render in history, **Preview loading** shows the generating effect without rendering, and **Models** opens the Model lab. **Copy log**, next to Download, copies the original, the render and the build as one image.

The lab picks the image model, the GPT quality and the car detection model for this page only, and shows time and estimated list cost. It is available through the shared relay, or with your own credentials by setting `PITLANE_MODEL_LAB=1` and listing model IDs in `PITLANE_LAB_MODELS`. Azure deployment names must match the model IDs. Ideogram models need `IDEOGRAM_API_KEY`. Text-to-image-only models are listed but cannot edit a photo.

## Edit the prompt

All prompt wording lives in [`prompt/specs.json`](prompt/specs.json); the next render uses the saved file without a restart. `prompt/build-ir.js` turns the build sheet into one model-neutral description, dropping parts the view cannot show and locks that would contradict a selected edit. Each file in `prompt/profiles/` then writes it in the form its model family follows best (GPT, MAI, FLUX, Ideogram). Every option in the catalog needs wording: `npm test` fails when one is missing.

Parts, body styles and view angles live in [`public/catalog.js`](public/catalog.js) and also reload without a restart. Upload limits and other server modules need `npm start` again.

## Project layout

- `public/index.html`, `public/app.js`, `public/studio.css` - the design bay. Its parts are separate modules: `photo-intake.js`, `product-uploads.js`, `vehicle-combobox.js`, `stage-chrome.js`, `render-inspection.js`, `render-history.js`, `engine-mode.js`.
- `public/views.js` - DOM-free helpers: angle guessing, final options, the four-view plan and the tile grid.
- `public/dev.html`, `public/local-tools.js` - the dev page.
- `prompt/` - prompt wording, build description and one compiler per model family.
- `server.js` - local HTTP server: serves `public/`, validates the build sheet and photos, and calls the image service.
- `image-model-lab.js`, `decision-models.js`, `azure-auth.js`, `foundry-access.js` - model lists and prices, decision services, Azure sign-in and relay pairing.
- `vehicle.js` - vehicle recognition, the render check and the FIPE catalog.
- `foundry-relay/` - the shared relay, a separate Azure Functions deployment.

## Test

```sh
npm test
```

The tests run the server against stand-in image, decision and relay services: no network, nothing billed. The relay has its own tests in `foundry-relay/`.

The prototype runs on loopback for one studio workstation. A render is a visual proposal; wheel fitment, ride-height clearance and paint matching still need to be checked by the shop.
