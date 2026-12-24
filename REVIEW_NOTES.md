# Review notes

## 2026-12-21 - whole project

This pass covers the prompts, the server, the studio and the docs. It replaces every mention below of
`IMAGE_PROMPT.md`, previews, the local engine and the 1920 x 1080 final, which no longer exist.

### Prompts (`prompt/`)

- Locks no longer forbid what the build asks for: track width with a widebody or wider fitment, height
  with a lowered stance, wheel ratio with a new diameter, tire with a new sidewall style, roof with
  stripes, center caps and finish with a client's own wheel.
- With the body style unknown, the trunk and tailgate spoiler guards are each tied to their own rear.
  A pickup carries its GT wing on the bed. A convertible is no longer offered a black roof wrap.
- An unread plate is "as photographed", never "absent". A diffuser on a straight front photo is dropped.
- FLUX Kontext names the plates and the rear bumper and stays under about 1,900 characters.

### Server

- GPT Image 2 and newer get a size in the photo's own shape instead of the nearest of three. An edited
  photo is snapped to the photo's ratio within 2% and never stretched or upscaled.
- Every photo is rotated upright and JPEGs lose their EXIF, XMP and IPTC tags, not just the main one.
- Relay offline is 503, a used-up allowance keeps its own message, and declined input is 422 with the reason.
- The render check receives the source image as well as the render. Before, it was asked to compare
  with a first image that was never sent.

### Studio

- A photo changed during detection is read again instead of leaving the car unread. The plates, roof
  and tint survive a change of main photo.
- The arrow keys no longer jump to the next part on every option, and Enter no longer starts a render.
- The check describes the render as it was requested, says when it could not run, and ignores a late answer.
- On a phone, photos and Final render come before the parts and Generate comes last, in a one-row top bar.
- Focus is visible on the photo buttons, and a failed car catalog load can be retried.

### Left open

- The deployed relay only accepts its own size list, so shared renders keep `auto`. Custom sizes there
  need a relay change and a redeploy.
- A three-photo Sheet still draws the missing angle without asking first.
- The effect of the new wording on real renders was not measured: all checks used stand-in services.

# 2026-12-08

Record of the code review done on this date: what was fixed, and what was deliberately left
alone. Committed in small steps; nothing pushed.

## Fixed

### Recognition (`vehicle.js`)

- A missing `same_model` answer is `null` (unknown), not `0`. It used to read as "different cars"
  and block every render behind "Different car models in the photos".
- Answers are validated by value, in every protocol. Only Azure was validated before, so a model
  that skipped `clear_car` produced "could not see a whole car" instead of naming the real problem.
  `same_model`, the angles, the body style and the model family are exempt: a missing answer there
  is unknown, not a failure.
- The runner-up make reached the studio as a catalog record, so the client dropped every one of
  them (`typeof label !== 'string'`). It is a plain name now.
- The body question accepts `other` and the car questions read the whole photo set, judged on its
  clearest photo, instead of `photos[0]` alone.
- The make list is capped like the model list, with advice instead of a request the model declines.
- `MIN_ANGLE` is 0.35, as its own comment claimed; 0.3 applied a top pick with no margin.

### Angles (`public/views.js`)

- A file name is read literally: `frente.jpg` is the straight front, `frente-34.jpg` the
  three-quarter. Words are matched whole, so `hatchback-side.jpg` is a side view (it read as rear)
  and `background.png` is nothing.
- A null entry returns no plan, an exhausted preference list leaves the photo unassigned instead of
  writing `undefined`, and an unknown angle sorts last instead of taking the top-left cell.

### Server (`server.js`, `foundry-access.js`)

- The main photo is rotated once before it is sent. A phone JPEG keeps its rotation in EXIF, and
  every other path re-encoded it; the model was told the displayed size while receiving the stored
  pixels. This also strips camera and GPS tags.
- The Foundry relay being unreachable is a 503, not "this workstation needs approval": the old
  answer sent the user to request access again for a network problem.
- Static files are compressed and cached by ETag (304 on reload), which takes ~348 KB of text to
  ~88 KB on first load and to zero on reload. Markup and code are `no-cache`; the drawings are
  cached for an hour.
- `X-Frame-Options: DENY` and `frame-ancestors 'none'`: the studio can spend credit, and a framed
  copy is same-origin, so the Origin check could not catch a clickjacked click.
- An empty `progress-id` is "no progress"; a finished render no longer answers 409 for 20 minutes;
  a render that ends releases its id.
- `EADDRINUSE` prints one line instead of a stack trace, `clientError` answers in the JSON shape,
  and a failure after the headers are sent ends the socket instead of taking the process down.

### Customize panel (`public/app.js`)

- Undo, redo and "Apply build" run the body-style filter again before recording, so a restored
  Ducktail on an SUV falls back to Original (it used to stay selected but hidden, and the render
  was refused). Resetting a spoiler also clears the Gloss black checkbox.
- A build with a client product stores `value#part:name:size:time`; the history log now says
  "Your product photo" instead of dropping the line and claiming a stock build, and Apply build
  strips the suffix, forces the category to Original and reports a partial apply.
- Only the exhaust is gated on a rear view (`rearFaceOnly`). The diffuser was showing "Needs a
  rear photo" although the server asks for it from a front three-quarter view.
- An exhaust-only build with no view of the rear face disables the buttons and says why, instead of
  being refused by the server.
- The preview and the final remember the photo set, the layout and the angle of each photo, so
  adding a photo or changing an angle marks the render as made from other photos / an earlier
  layout. The state line uses that instead of comparing the build alone.
- Download follows the screen: while "Previous preview" is shown, it downloads that image; Compare
  names the left side "Source sheet" when it is the composed sheet.
- A detection still writes the make/model field even if it was edited during the read: that is left
  open, as listed under "Still open".

### History (`public/render-history.js`)

- The log is pruned to the newest 40 renders; a full store drops the oldest and retries once
  instead of refusing every render from then on.
- A record without a cost or time reads "Cost unavailable" instead of `Est. $undefined USD`;
  a record without an image still lists.
- GPT quality is labelled "quality", not "effort".
- Clearing takes two presses inside the same 2 s window the label uses; before, a press between
  2.0 s and 2.5 s deleted everything while the button read "Clear history".
- Saving no longer holds the render on screen: a stalled database cannot leave the studio stuck.

### Art (`public/vehicle-art.js`, `public/studio.css`, `public/index.html`)

- The ride-height diagram used a scale about 5x the drawing's: `track` and `slammed` drew the
  clearance bar below the road and cut the body at the frame edge. The scale now ends with the sill
  just above the road, and the frame grows for a lowered body.
- The dark-theme lift applies to the raster only; filtering the whole diagram turned its blue
  clearance marks cyan.
- Contrast in the light theme: warning text 3.9:1 → 5.3:1, focus ring 2.8:1 → 5.1:1, state dot
  2.0:1 → 4.7:1, swatch ring ~1.1:1 → 3.0:1.
- The collapsed rail button no longer covers "Previous preview"; the view pills scroll instead of
  being cut on a narrow window.

### Prompt (`IMAGE_PROMPT.md`)

- A tire or rim change no longer forbids itself: `size.original` and `diameter.original` each pin
  the other dimension, so a rim-only or tire-only build was both asked for and refused. Each row
  is now authoritative for its own dimension.
- Widebody asked for wider wheels while the shared rules forbid any wheel wider than photographed.
- The GT wing no longer calls itself optional in a straight front view, which contradicted
  "every change is required".
- Four views no longer require both "no crop" and "a tenth free on each side": a tightly framed
  photo could only satisfy one, and the model resolved it by shrinking the car.
- `Shared` pins the track and the arch gap, with the exceptions a numbered change now sets.
- `spoiler.black` no longer repaints the roof when another change paints it black.

### Dev page (`public/local-tools.js`)

- The Sample concept pill holds its lock until the studio has taken the photo, so a double click
  cannot send a second paid recognition call. It also exposes `aria-label` and `aria-busy`.

## Not changed, and why

- **`PITLANE_SHARED_FINAL=gpt-image-2.5-flare` is deliberate**: it keeps finals on that model
  without editing anything per session. Not an issue; do not "fix" it.
- **`Corolla` and `Corolla Cross`, `Onix` and `Onix Plus` stay in one family.** Splitting them by a
  body word also splits `Up! Cross` and `Astra 500 Sedan`, which the catalog and its tests treat as
  trims. Which variants deserve their own family is a product decision.
- **The prompt is still long and repetitive** (the exhaust rule ships four times; `livery.roof` is
  417 words). Cutting it is a rewrite of the file with ~150 prose assertions to update; it deserves
  its own change.
- **The render history stores full PNGs without thumbnails.** Fixing it needs a second object store
  and a migration; the pruning above keeps it bounded in the meantime.
- **`public/dev.html` and `public/local-tools.js` are tracked** although `.git/info/exclude` says
  "never commit". That is a policy choice: ship them as dev tools, or `git rm --cached` and ignore.
- **Local git/ops:** the `fork` remote returns 404, a stale worktree sits in `%TEMP%`, there is no
  `.gitattributes`, and `foundry-relay`'s tests are not part of `npm test`. None of it is code in
  this repository.
- **Relay (`foundry-relay/`):** quota is reserved before the input is validated, the per-call
  timeout budget can exceed the function timeout, and the pairing request is anonymous with a
  global budget. The relay is a separate deployment with its own limits; changing it here would
  need a redeploy.
- **A detection still writes the make/model field** even if it was edited while the read ran. The
  field is guarded against a changed photo and a started render, not against typing.

## Deferred on purpose

- **Sedan spoiler art** stays the straight-on rear view while the other five bodies use a side
  crop: there is no sedan side drawing with a spoiler, so fixing it means drawing one.
- **The three oranges** in the part icons stay for now; unifying them means reprocessing ~75 files.

## Second pass (same day, 30 more reviewers, whole tree)

Fixed after the first pass was committed:

- `sameModel` was `null` at the API but `Number(null) === 0` in the studio, so "the model did not
  answer" still blocked the render as a mismatch. The verdict now requires a real number.
- The EXIF rotation ran on `photos[0]`, which is the composed layout whenever a final has one: the
  real main photo still went out sideways. It rotates `photos[layoutCount]` now, inside 2048 px
  (a 12 MP phone photo at q95 came out larger than the 8 MB limit it had been validated against).
- An original-scene final asked the GPT family for `size: auto` and then stretched the answer back
  to the photo with `fit: fill`. It now requests the photo's own shape.
- `progressReporter`'s 20-minute timer deleted by id, so a retry that reused an id had its new job
  erased by the old timer. The timer now checks it still owns the entry.
- The history prune helper returned nothing, so `resolve(request.result)` threw inside
  `oncomplete`: every save past 40 records hung for ever. It also pruned ten records on any error,
  and a malformed `X-Pitlane-Model` threw inside the save, which the retry treated as a full store.
- A record saved without an image hid the whole picker, leaving the dialog with no way back.
- `views.js` needed a word boundary after the hint, so `rear34.jpg` and `front34.png` matched
  nothing and `traseira3-4.jpg` lost its quarter. The hint now ends on "not a letter".
- Static assets were served `max-age=3600`, which made the new ETag/304 path unreachable and showed
  edited JavaScript for an hour. They are `no-cache` now: one 304 per file.
- A missing `Origin` plus a cross-site `Sec-Fetch-Site` now fails the origin check; `gzip;q=0` is
  honoured; a declared `Content-Length` over the cap is refused before the upload is read.
- A product photo for the exhaust with `rear-visible=off` was still uploaded but never named in the
  prompt, where the model reads an unnamed image as a photo of the car. It is not sent now.
- A product photo could be replaced mid-render, and the product replaced the part but not the
  Gloss black toggle.
- A vehicle name sent as a file reached the prompt as "object File".

## Still open (decisions or larger work)

- **Catalog copy:** `Tire`/`Tyres` in adjacent tabs, `Aro 16` in an English UI, `Paint` covering
  finish, livery and tint, `Sport` for the coupe. All are one-line edits with a matching README
  update; left because they change labels the client already reads.
- **The family question still reads one photo** (`jpegs[0]`), while the car questions read the set.
- **Duplicate photo angles** from the model are still accepted onto two tiles; only the plan error
  shows, naming no photo.
- **No cancel** for a local render or a stuck photo read, and no queue depth in the progress line.
- **Render history** stores full PNGs (30-200 MB) and decodes all of them to list. The image can now be opened at full size in its own tab; a derived WebP preview per record is still the storage fix and needs a schema change.
- **Relay** (`foundry-relay/`): quota reserved before validation, one AbortSignal shared across
  retries, owner route protected only by the function key, pairing budget global and anonymous.
- **A detection still writes the make/model field** if it was edited while the read ran.

## Verification

- `npm test`: 56 tests, 0 failures (was 53; three tests added for the decisions above).
- Headless Edge: the design bay loads and draws; the ride-height diagram shows five distinct
  heights with the wheels on the road and nothing clipped.
- HTTP: `/` answers 200 with `content-security-policy: frame-ancestors 'none'` and
  `x-frame-options: DENY`; `app.js` answers `content-encoding: gzip` and 304 to a matching
  `If-None-Match`.
- Not verified in a browser this session (the browse extension was disconnected): the Customize
  interactions above (undo, Apply build, exhaust gate) are covered by reading and by `node --check`
  only, not by a click-through.
