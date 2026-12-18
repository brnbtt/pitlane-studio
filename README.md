# Pitlane Studio

A local web prototype for car customization studios. Load the client’s car, pick parts in **Customize** (paint and body, wheels, body kit, stance), then render the proposed build in a consistent neutral-gray studio. A preview uses the preview photo’s angle. A final uses the client’s photos: the main photo edited in place or in the studio, or a studio sheet with every photo, and the model never draws more than one angle nobody photographed. An optional decision model reads the photo and fills the car’s make, model family and body style from the FIPE catalog.

[Compare a source sheet and its live MAI final](examples/photographed-views-comparison.jpg): the two blue views on the left are demo inputs; the green views on the right are the requested paint change. The earlier [MAI Image 2.7](examples/mai-image-2.7-studio-sheet.jpg) and [GPT Image 2](examples/studio-sheet.jpg) examples extrapolated four angles from one drawing.

**Edit the image prompt in [IMAGE_PROMPT.md](IMAGE_PROMPT.md).** Keep the headings intact; each build-sheet option has a `### <category>.<option>` section. The server fills `{{view_count}}`, `{{change_count}}`, `{{panel_list}}` and `{{vehicle}}`, numbers the selected changes and closes with the **Checklist**. The next render uses the saved wording without a restart. Parts, body styles and view angles live in [`public/catalog.js`](public/catalog.js) and also reload without a restart; any other server-side module, and the upload limits, need `npm start` again.

## Open the design bay

Requires **Node.js 22.9+**. From the repository directory, install the locked dependencies and start the studio:

```sh
npm ci
npm start
```

Open **http://127.0.0.1:3000**. You can load JPEG, PNG, WebP or HEIC car photos (over 8 MB, the browser scales them down; HEIC is converted by the server) and test the build menu right away. Choose an engine without creating a `.env`:

- **Local**: on Windows x64, selecting it starts a one-time download of about 13 GB. The setup panel shows download and catalog progress. Allow about 20 GB of free disk space during setup and use a current Vulkan-capable GPU driver. **Quick preview** uses FLUX.2 Klein 4B, **Generate final** uses FLUX.2 Klein Base 4B, and **Detect from photo** uses D3 Vision 2B. Setup includes a FIPE snapshot. After setup, image generation and recognition work offline; there is no per-render API fee. Models are cached for future runs.
- **Foundry**: enter your name and request access from the studio. Give the displayed request ID to the owner so they can approve this workstation. After approval, Flash previews, MAI finals, and vehicle recognition use the shared Foundry deployments. The cloud service receives the photos needed for the request. An Azure account or API key is unnecessary for testers.

Every category starts on **Original**; only selected changes are requested in the edit.

**Manage Foundry access (owner):** sign in with `az login`, then use `npm run access -- list` and `npm run access -- approve <requestId>`, `deny <requestId>`, or `revoke <requestId>`. Match the request ID with the tester before approval. Approval applies to the shared Foundry relay; Local setup does not require approval. See [relay operations](foundry-relay/README.md).

**http://127.0.0.1:3000/dev.html** opens the same design bay with dev tools for testing prompts: a **DEV** pill in the top bar with **Apply last build** and **Models**, and **Copy log** next to Download, which copies one image with the original, the preview and the final and the build written underneath.

### Compare models locally

The **Model lab** on `/dev.html` shows the shared Foundry models. When using your own credentials, set `PITLANE_MODEL_LAB=1` and list the enabled model IDs in `PITLANE_LAB_MODELS`. Foundry deployment names must match the model IDs. The lab looks for MAI and FLUX on `AZURE_MAI_RESOURCE`, GPT Image on `AZURE_OPENAI_RESOURCE`, and Ideogram models using `IDEOGRAM_API_KEY` (Ideogram API v2). The lab has two pickers: **Final render model** and **Preview model**, each starting on the studio default for its button, so a preview can be tried on one model without changing the final. **Final quality** is the GPT effort for the final only; the preview always renders at the lowest GPT quality. Local mode uses its downloaded model set.

- **Image model:** Picker prices are USD examples at [Azure Global Standard list rates](https://azure.microsoft.com/en-us/pricing/details/ai-foundry-models/). The last render shows model, API time, and an estimated cost based on returned usage or FLUX image sizes. When MAI omits usage, the estimate is output-only. Reference images, quality, and native size affect cost; the final export is still 1920 × 1080. Text-to-image-only models cannot edit a client photo.
- **Vehicle decision model:** Choose an Azure or [OpenCode Go](https://opencode.ai/v2/docs/console/go/#decision-models) model, then click **Detect from photo** to compare on the same input. The selection applies to automatic recognition and photo-set checks too. The lab shows the result, API time, and total estimated list cost when token usage is available. If the normal studio has no configured decision service, the lab defaults to the first configured model, preferring Azure.

For Azure, set `AZURE_DECISION_RESOURCE` to the Foundry resource subdomain and set `AZURE_DECISION_MS_DEPLOYMENT` and/or `AZURE_DECISION_LUNA_DEPLOYMENT` to your deployments of [Microsoft-Decision-1.1](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-microsoft-decision) and [GPT-6 Luna](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/decisions). Use `az login` or set `AZURE_DECISION_API_KEY`; the studio reuses `AZURE_MAI_API_KEY` if both use the same resource. Set `OPENCODE_API_KEY` to add Jev 1.14, Gemini Decision 1, and GPT-6 Luna Decision through Go. To use Azure on the regular studio page too, set `VEHICLE_DECISION_MODEL` to `Microsoft-Decision-1.1` or `gpt-6-luna`.

## Bring your own provider credentials (optional)

Copy `.env.example` to `.env` next to `server.js`, then choose a provider.

**MAI Image 2.7 on Microsoft Foundry:** Both render buttons use the [MAI image edits API](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-mai-image). If someone has shared a MAI test configuration with you, save it as **`.env` next to `package.json`** and run `npm start`. With a resource key in the file, you don’t need an Azure account or Azure CLI.

For your own deployment, look up the resource and deployment with Azure CLI:

```sh
az cognitiveservices account show -g <resource-group> -n <resource-name> --query properties.customSubDomainName -o tsv
az cognitiveservices account deployment list -g <resource-group> -n <resource-name> --query "[].{Deployment:name,Model:properties.model.name,ImageEdits:properties.capabilities.imageEdits}" -o table
```

Deploy both models on the same Foundry resource and set `AZURE_MAI_RESOURCE` to its subdomain. **Quick preview** uses `MAI-Image-2.7-Flash` for faster, lower-cost edits; **Generate final** uses `MAI-Image-2.7`. If your deployments have custom names, set `AZURE_MAI_PREVIEW_DEPLOYMENT` for previews and `AZURE_MAI_DEPLOYMENT` for finals.

For authentication, either set `AZURE_MAI_API_KEY` to a key from that resource or leave it blank and run `az login` using an identity with inference access. The server sends the prompt and photos to `https://<resource>.services.ai.azure.com/mai/v1/images/edits`. MAI accepts JPEG and PNG; the browser converts WebP uploads to JPEG locally for rendering. MAI edits return a PNG and do not accept GPT Image’s quality or size settings.

**GPT Image alternative:** Existing `AZURE_OPENAI_RESOURCE`, `AZURE_OPENAI_DEPLOYMENT`, and optional `AZURE_OPENAI_API_KEY` configurations still use Azure OpenAI when the MAI settings are blank. For direct OpenAI, leave all Azure settings blank and set `OPENAI_API_KEY`; `OPENAI_IMAGE_MODEL` defaults to `gpt-image-2`. `IMAGE_QUALITY` applies only to GPT Image and defaults to `low`.

Restart `npm start`, load one to four photos of the same car (JPG, PNG, WebP or HEIC; photos over 8 MB are scaled down in the browser, and HEIC is converted to JPEG by the studio server) and select at least one change.

**Recognize the car (optional):** configure Azure or OpenCode Go as described above. Loading a photo runs detection automatically; **Detect from photo** re-runs it. The model picks a make and model family from the [FIPE](https://deividfortuna.github.io/fipe/) catalog (Brazil, free, no key). The studio fills **Make and model** for a confident match and **Body style** above 70% confidence. For a close match (under 60%, or the runner-up within 15 points), it offers candidates without filling in a guess. Adding a photo checks whether the set still shows one car model; a mismatch blocks rendering until you fix the set or choose **They are the same car**. Both fields stay editable. A full detection takes three requests (car, model family, camera angles), the photo-set check adds its own, and photos go to the configured decision endpoint.

`VEHICLE_DECISION_MODEL` defaults to `jev-1.14`. `VEHICLE_DECISION_URL` overrides the OpenCode Go endpoint. `VEHICLE_CATALOG_URL` and `VEHICLE_CATALOG_FALLBACK_URL` are optional. If the first FIPE catalog returns 429, the studio tries [BrasilAPI](https://brasilapi.com.br/docs#tag/FIPE); both lists are cached in memory. To use a local snapshot instead, run `npm run refresh-catalog`. It writes `.cache/fipe-catalog.json` (gitignored). Refresh it when FIPE changes, or set `VEHICLE_CATALOG_FILE=off` to use the live catalog.

- **Photos:** **Load photos** starts the set; **Add photo** appends to it, up to four, and **Replace all** starts over. Click a tile to make it the **Main** (preview) photo; the × on a tile removes it. [GPT Image](https://developers.openai.com/api/reference/resources/images/methods/edit/) accepts up to sixteen separate inputs per edit; the source layout and any product photo each use one slot. Other engines in Pitlane use up to five inputs. When an edit would exceed its input count, Pitlane bundles overflow photos into a separate detail sheet. Very large uploads to shared Foundry may be resized to fit the relay's request-size limit. Vehicle recognition uses the main photo and up to three additional photos.
- **Customize:** pick a group (**Paint**, **Wheels**, **Body kit**, **Stance**), then open a part to see its options. **Reset** puts the open group back on Original, **Undo** and **Redo** (Ctrl+Z, Ctrl+Shift+Z) step through part changes, and the **Build summary** under the image lists every change; a yellow dot marks a part that no render shows yet.
- **Use my product:** upload photos of the real parts the client picked (JPG, PNG, WebP or HEIC; over 8 MB is scaled down), one photo per part. In **Wheels** the single product card is always the wheel. In **Body kit** drop several photos at once: each gets a row with its part (front splitter, side skirts, rear diffuser, rear spoiler, fenders, hood or exhaust tips). The decision model suggests the part and fills it when that part is still free; otherwise the row stays amber on **Choose part** and is not rendered. Picking a part that already has a photo sends the previous photo back to **Choose part**. The render gets the product photos as its last images, named by position (the last image, the second-to-last image) in the `product.*` wording from IMAGE_PROMPT.md; each part's catalog options lock on Original until its photo is deleted. Products for rear-only parts (diffuser, exhaust) join the rear-only list. Products share the engine's input budget with the car photos. A product link cannot be loaded: save the image from the shop and upload it.
- **Vehicle:** set the **Body style** (or leave it blank to detect it from the photos) and, optionally, the **Make and model**. Both keep the car's shape, especially in generated views. Loading a photo detects both automatically when the make and model field is empty; **Detect from photo** re-runs it.
- **Final render:** one control picks what the client receives. Each option means the same thing at every photo count, only valid options are shown, and a caption under it says what it delivers. The model never draws more than one angle nobody photographed:
  - **Edit photo**: the main photo in its own scene and framing; only the mods change (`scene=original`). The default, because it invents no background and is the cheapest way to check a build.
  - **Studio**: the main photo in a clean studio; the other photos go along as references.
  - **Sheet** (two photos or more): every photo in one studio sheet, nothing drawn with two or four photos; with three, the missing fourth angle is drawn and a notice names it.
  - **Studio shoot** (three photos or more): a new 2×2 studio shoot (Front 3/4, Side, Rear 3/4, Front) redrawn by the model from your photos (`plan=studio`).
  The control groups the first two under **Single view** and the last two under **All views**, so the choice is how much of the car the final shows, not just how many photos were loaded.

  Set each photo's camera angle on its tile in every final mode: the decision model reads it from the photo, and a file-name guess such as `traseira.jpg` is used only when no read was made. The preview always uses the main photo. **Source views** shows the full photos in panel order with angle labels and marks which angles will be generated. **Compare** still uses the original photo or the source sheet for that render.
- **Car model popup:** when Jev does not get the car on the first try (a close call between models, or the make without a model), a popup recommends choosing the model and lists the candidates with their odds; **Type it myself** opens the field and **Not now** keeps the candidates under it.

Then render:

- **Quick preview** edits the main photo at its original angle, with studio lighting and background (on MAI, with `MAI-Image-2.7-Flash`). The other photos go along as detail references.
- **Generate final** delivers a **1920 × 1080 (16:9) PNG** (on MAI, with `MAI-Image-2.7`, or the model `PITLANE_SHARED_FINAL` names). Photos are centered with neutral padding where needed, never cropped, flipped or stretched. With **Edit photo** the final keeps the photographed scene and comes back at the photo's own size instead. The final is always made from the original photos, never from the preview, so it can differ from the preview in details.
- The progress indicator shows the current phase and elapsed time. Local shows sampling steps when the runtime reports them. Foundry shows that the image service is working until it returns the image.
- **Original**, **AI preview** and **Final** switch the image on screen. **Compare** slides between the original photo and the last render opened; **Download** saves the render on screen. **Previous preview** shows the preview a newer one replaced, **Fit** switches between the whole image and a filled frame, and **Present** shows the image full screen.
- **History** reopens and downloads saved previews and finals, with their vehicle label, time, model, and estimated USD cost when available. History is stored in this browser on this studio address and survives refreshes and photo replacements. It keeps the newest 40 renders and deletes the oldest when the limit is reached.

Each button makes **one image edit**. Foundry bills for use; extra photos and the source sheet add input usage. Local mode runs the models on the workstation. Renders stay on screen after a part change (labeled **earlier build**) and after switching, adding or removing photos (labeled **other photos**); Compare keeps the image each render was made from. **Replace all** starts a new car and clears current results; they remain in History.

Check identifying details (tailgate, lamps, badges, wheels) before showing a concept to a client:

- A generative edit redraws the whole image, so even photographed angles can drift.
- The angle a three-photo **Sheet** draws and every angle in a **Studio shoot** are the model's estimate.
- Exhaust tips only show where a photo or a drawn panel shows the rear bumper's rear face; the diffuser also shows its lower edge from a front three-quarter view.
- MAI does not reliably follow small size steps such as a **Tire size** or **Wheel diameter** change; compare the result with the original photo.

## Project layout

- `public/index.html`, `public/app.js`, `public/studio.css` — the design bay: photo rail, stage with compare and download, build summary and the Customize panel.
- `public/dev.html`, `public/local-tools.js` — the dev page: the design bay plus test builds, saved builds and Copy log.
- `public/views.js` — DOM-free helpers for the photo sheet: angle guessing, the four-view plan and the 16:9 tile grid.
- `public/catalog.js` — build-sheet parts and groups, body styles, view angles and upload limits.
- `vehicle.js` — optional vehicle recognition: resizes the photo, asks the Jev decision model on OpenCode Go for the make, model family and body style, and builds the choices from the FIPE catalog (local snapshot or live API).
- `scripts/refresh-catalog.mjs` — writes the local FIPE snapshot used by vehicle.js.
- `public/logo.svg`, `public/coupe.svg` — favicon and the drawing shown before a photo is loaded.
- `IMAGE_PROMPT.md` — all wording sent to the image model: vehicle identity, proportions and detail rules, studio lighting, composition and every option.
- `server.js` — local HTTP server: serves the plain files in `public/`, validates the build sheet and photos, builds the prompt and calls the image service.
- `test/` — `npm test` runs the server against a stand-in image service (no network, nothing billed) and unit-tests `views.js`.

## Test

```sh
npm test
```

The tests cover prompt wording for every option, request validation (photos, four-view plans, body styles), host and origin checks, catalog reload, the 16:9 framing of finals, the photo-sheet helpers and vehicle recognition against a stand-in decision model and catalog.

The prototype runs on loopback for one studio workstation. A render is a visual proposal; wheel fitment, ride-height clearance and paint matching still need to be checked by the shop.
