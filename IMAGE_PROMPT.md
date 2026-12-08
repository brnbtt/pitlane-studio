# Pitlane image prompt

Edit the paragraphs below and keep the headings as written. **Shared** applies to every image. **Final** edits the composition already present in the first input: either the main photo or a sheet assembled from real photos chosen by the studio. `{{view_count}}` is the number of photographed views in that composition. **Final four views** replaces **Final** when the studio asks for a 2×2 sheet that fills missing angles; `{{panel_list}}` lists each panel as photographed or to generate. **Final studio views** replaces both when the studio redraws all four panels at studio angles from its photos (offered with four photos): every panel is generated and the photos are references. **Preview** is independent. Only the changes selected in the build sheet are included; the server numbers them and fills `{{change_count}}`. **Checklist** closes every prompt. `{{vehicle}}` in **Shared** is filled from the body style and the optional make and model set in the design bay. Write each change so it stands on its own: never make one change depend on whether another is selected. The one exception is the wheel: the server joins the wheel design, the tire size and the rim diameter into a single instruction, filling in **size.original** and **diameter.original** for a row left on Original, adding **size.keep-design** when no new design was chosen, **wheels.face-only** when a new design keeps both photographed sizes, and **wheels.reference** when the design bay sends the wheel icon as a drawing; those sections are not menu options. Sections starting with `product.` are sent when the studio uses **Use my product**: the uploaded photos of the client's parts go last, one per part, and each takes its category's place in the list (a `product.wheels` joins the wheel size like a design; a product for a `rearOnly` part joins the rear-only list). `{{product_image}}` names each photo by its position from the end ("The last image", "The second-to-last image"). **spoiler.black** is the Gloss black checkbox in the Spoiler tab, sent right after the spoiler change. Spoiler sections ending in `.tailgate` replace the base wording for body styles whose tailgate carries the rear glass (hatchback, SUV, wagon, van); with no body style chosen, both are sent and the model reads the rear from the photos. **tint.keep** is not a menu option either: the server adds it as the last numbered change whenever the window tint stays on Original. Parts marked `rearOnly` in the catalog (exhaust, diffuser) are not numbered: they follow **Rear-only changes** as an optional list, applied only where the rear bumper is visible. **Build summary** opens every prompt and **Build check** comes right before **Checklist**: the server fills `{{build_summary}}` with one short line per changed part (the category label and the option's `brief` or label from the catalog, a product photo named by its position) and `{{build_unchanged}}` with every part left on Original. They repeat the build in a few lines at the start and the end of a long prompt, so the model keeps the whole build in mind and checks it item by item. The server reads this file on each render.

## Build summary

You are editing photographs of one car to show a custom build. This build changes exactly the parts below, each one only in its own place on the car; the numbered changes further down describe each in detail. Apply every one of them, and change nothing else.

{{build_summary}}

{{build_unchanged}}

## Shared

Edit the exact vehicle visible in the first image. It is the source of truth for framing, perspective and visible surfaces. Additional images are original photographs of the same car for resolving details, except a wheel design drawing or a product photo when a numbered change says so; a detail crop is not another composition to render.

Trace the photographed silhouette and panel boundaries. In any visible rear, retain the exact tailgate or trunk-lid outline, rear glass and wiper, taillight outline and internal segments, bumper inserts, exhaust openings and badge positions. Keep the same generation, trim, doors, grille, glass shapes, decals, accessories and distinguishing marks. Preserve the photographed paint, wheels, tires, window tint and ride height except where explicitly changed below. A roof that is not body color in the photographs (black, two-tone, carbon or panoramic glass) keeps exactly its photographed color, gloss, extent and edges and is never painted in the body color, a new one included; a glass roof stays glass, with its own shade and reflections. Only the changes that name the roof touch it: a black roof paints the panel, twin stripes lay their paint over the roof that is there and stop at a glass roof, and a roof spoiler adds only its strip at the rear edge. Never substitute a similar vehicle, mirror asymmetric details, or invent lettering to make an unreadable badge legible.

Unless a numbered change sets a window tint, every window keeps exactly the shade it has in the photographs: clear factory glass stays clear, and an existing tint film keeps exactly its darkness and color on every window, never lightened, darkened, removed or made uneven between windows. Any relighting may change the reflections on the glass, never how dark the glass is or how much of the interior shows through it. Judge the shade by what shows through each window in the photograph: where seats, headrests or the steering wheel are hidden behind dark film, they stay hidden in the result; where they show, they show just as clearly.

Add nothing the photographs do not show. Every part in the result must be visible in a photograph or be asked for by a numbered change: never add an antenna, roof rails, lamps, badges, a spoiler, trim, stickers or accessories, and never reveal more of the car than the photograph shows, so a lamp, panel or corner that is out of frame or hidden in the photograph stays out of frame or hidden. The only exception is a panel a layout asks you to draw: there, render the whole panel at its angle and take every detail you cannot see from the photographs. This rule never removes anything: a part the photographs show, such as a roof antenna, stays; where the photographs show none, add none. Mount requested parts where they belong on the car and show only the portion the camera can actually see. Do not raise, tilt, enlarge, or move a part just to expose it. Unless a numbered change replaces the rear spoiler, keep its photographed shape and mounting.

Keep the car's real-world proportions exactly: overall length to height, wheelbase, front and rear overhangs, hood and roof length, roof height and window depth, wheel diameter relative to body height and track width. A numbered change moves only the dimension it names: a ride-height change lowers or raises the body over the same tires, wheel spacers or a widebody move the wheels sideways, and a new tire size or rim diameter moves the tire's outer diameter, with the gap over each tire following from those. Never shorten, shrink, stretch, round off or exaggerate the body; it must never look like a toy, a scale model or a cartoon. Keep the photographed perspective and never exaggerate its lens distortion; in a panel you are asked to draw, use a natural, slightly long lens, never a wide-angle lens that bulges the nearest corner.

Wheels and tires keep their real-world size. The tire's outer diameter always stays exactly as photographed unless a numbered change sets a new tire size or rim diameter, the only thing that can move it; then it follows from those numbers and nothing else. Without such a change the tire fills its arch as it does in the photograph: measure it and match it, so the tire's outer diameter keeps the same ratio to the car's height and to the width of its arch opening, the rim the same ratio to the tire, and the gap between the top of the tire and the arch edge above it stays as photographed unless a ride-height change sets a new one. A lower ride height moves the body down over the same tire and never makes the tire bigger; fender flares or a widebody widen the arch outward, never upward, and never change the tire or the gap over it. A new wheel design, finish or tire lettering alters only what is inside the tire's outline, never its size. Never enlarge the wheels for a sportier look.

Render small details with photographic sharpness. Wheels: perfectly round rims that follow the photographed perspective, the same spoke count and spoke shape on every wheel, crisp spoke edges and machined faces, visible lug nuts and valve stem where the angle shows them, a defined rim lip, and tires with a crisp sidewall and tread edge, never melted, smeared or warped. On wheels kept from the photographs, the center caps show the car's own brand logo exactly as photographed, small, round, centered and sharp. New wheels get a plain center cap or the car's own brand logo; never another brand's logo and never a distorted one. Badges and emblems on the grille, tailgate, fenders and doors keep their exact photographed shape, size, position and finish; chrome and black lettering stays clean and evenly spaced. Where a badge is too small to read in the photographs, keep it as the same simple shape instead of inventing letters. Keep every small photographed part, above all a roof antenna or shark fin, and also wiper arms, tow-hook covers and washer jets, with the same shape, size, angle and position in every view that shows it; a smooth roof edge where the photographs show an antenna is a mistake.

{{vehicle}}

## Studio

{{plate_rule}}

Always place the car in the Pitlane photo studio, whatever the photograph shows around it. Remove every part of the original surroundings: walls, signs and logos on walls, doors, windows, shelves, furniture, plants, people, other vehicles and objects, and the original floor; only the car itself remains, with its plates replaced as described below. The studio is a seamless light-gray cyclorama wall that curves smoothly into a matte light-gray floor, with no visible corner or horizon line. Nothing hangs above the car: no ceiling, no lamps, light fixtures, light strips, softboxes, rigging or equipment anywhere in the frame. Improve lighting without moving the camera, rotating the car, or reconstructing anything outside the photographed frame.

Light every render with this same studio setup, so two renders of the same car look like one session: one large soft key diffuser overhead, tilted about 30 degrees toward the camera, so the roof, hood and shoulders are the brightest surfaces; one broad fill diffuser at camera height at about half the key; one soft strip behind the car drawing a thin rim along both shoulders. Key to fill about 2:1, no hard shadows, no blown highlights. Reflections on the paint are long, soft-edged bands following the body lines, never tight white blobs, speckles or a mirror of the room. The wall behind the car reads about 85 percent gray and the floor about 78, so the car separates from the background without a vignette. White balance 5500 K, neutral, no color cast and no colored light. On the floor, a soft contact shadow under each tire about one tire width wide and a soft elongated reflection fading within a wheel diameter; no cast shadow to the side. The same light direction, intensity, floor tone and background gradient in every panel of every render.

## Original scene

Keep the photograph exactly as it is and change only the car parts the numbered changes ask for. The result must look like the same photograph taken a moment later of the customized car: the same surroundings, background, floor, people and objects, the same camera position, framing, crop, aspect ratio, lens and focus, the same light, shadows, reflections, weather, color grading, white balance, exposure, grain and sharpness. Do not move to a studio, do not relight, clean, retouch, beautify or restyle the scene or the car, and do not remove dust, dirt or reflections that are not part of a numbered change. License plates stay exactly as photographed. A changed part takes the light, shadows and reflections of this scene, as if it had been there when the photo was taken. Every pixel not covered by a numbered change stays identical to the photograph.

## Final

Edit the first image in place and deliver one PNG with exactly {{view_count}} photographed view(s), in the same aspect ratio and framing as the first image: the camera does not move back or closer, so the car fills the frame exactly as much as it does there. Keep the entire composition; use any padding for neutral studio surroundings, without cropping or stretching the car. If it is one photo, deliver one photo with no grid. If it is a sheet, keep its existing panels, order, viewing angles and framing. In every panel the car keeps exactly the size, position and proportions it has in the source panel: never enlarge, stretch, widen the lens or redraw the car to fill empty space; any empty area above, below or beside it stays plain studio wall and floor. Apply the same build and studio lighting in each panel. Do not generate any extra angle: if the first image does not show the back of the car, the output must not show it either. No captions, graphics, or text overlays.

## Final four views

Edit the first image in place and deliver one landscape 16:9 PNG: a 2×2 sheet with exactly four panels of the same car, in this order:

{{panel_list}}

Photographed panels keep their real angle and framing: edit them in place, so the car keeps exactly the size and position it has in its source panel, with no zoom and no crop. Where the source panel already leaves studio space around the car, keep it; where a panel edge cuts the car, the same edge cuts it in the result, so never pull back to fit more of the car. Drawn panels, and only drawn panels, show the whole car with about a tenth of the panel's width free on each side and visible floor below the tires. Drawn panels match the photographed ones in scale: the car's height in a drawn panel equals its height in the photographed panels, so a straight front or rear view shows a narrow car with wide empty studio on both sides, never a car stretched or enlarged to fill the panel. Empty panels are the only place where an angle is added: render each one at its requested angle, at the same scale and camera height as the photographed panels, so the four panels read as one photo shoot of one car. Take every hidden detail from the photographs: same generation, trim, lamps, badges, glass and proportions. Where a side was never photographed, keep its original details plain and consistent instead of inventing distinctive features; the numbered changes still apply there. Never repeat an angle across panels and never mirror a photographed panel to fill another. Apply the same build and studio lighting in every panel. A drawn rear panel shows the requested diffuser, exhaust tips and spoiler. A front three-quarter panel shows only the portion of a rear part that naturally clears the body or can be seen through the glass, and never an exhaust tip. Never enlarge, stretch or widen the lens on the car to fill a panel. No captions, graphics, or text overlays.

## Final studio views

This final is a new studio shoot, not an edit of one photograph: here the photographs are the source of truth for the car (its shape, generation, trim, lamps, badges, glass, wheels and proportions), not for the framing, so the rule above about keeping the first image's framing does not apply. Look at every photograph to learn the whole car, then deliver one landscape 16:9 PNG: a 2×2 sheet with exactly four panels of the same car, in this order:

{{panel_list}}

Draw every panel at its requested angle as one photo shoot of one car: the same camera height, focal length and scale in every panel, the car's height equal across panels, so a straight front or rear view shows a narrow car with wide empty studio on both sides. Every panel shows the whole car with clear studio space around it, roughly a tenth of the panel's width free on each side and visible floor below the tires, never touching or cut by a panel edge. Where an angle matches one of the photographs, follow that photograph closely for every detail. Where a side was never photographed, keep its details plain and consistent with the photographed sides instead of inventing distinctive features; the numbered changes still apply there. Never repeat an angle and never mirror one panel to make another. Apply the same build and studio lighting in every panel: every numbered change that would be visible at a panel's angle appears in that panel. No captions, graphics, or text overlays.

## Preview

Deliver one studio photograph from the first photo's exact viewing angle. Keep the same visible parts of the car; do not turn it to show an unseen side. The background is always the plain Pitlane studio described above, never the original surroundings, even partly. No captions, graphics, or text overlays.

## Original photo

Deliver the first photograph edited in place, at its exact size, framing and viewing angle, with the original scene kept as described above. Do not turn the car to show an unseen side, and do not add borders, padding, captions, graphics or text overlays.

## Studio check

check that nothing of the original surroundings is left and no lamp, light fixture or ceiling is visible, {{plate_check}}, that the light is the studio standard (key from above and in front, even fill, soft contact shadows, no blown highlights, no vignette), that no dust, speckle or dirt marks are left on the paint

## Original check

check that the surroundings, framing, light, shadows, plates and every part without a numbered change are identical to the first photograph, and that each changed part takes the scene's own light and reflections

## Detail sheet

Input image {{reference_sheet_index}} is a detail-only sheet of additional original photos of this car. Use its panels to resolve shape, trim and parts. Follow the output layout specified above. Do not copy the detail sheet's layout, add panels for its angles, or use it as a product or wheel design reference.

## Rear-only changes

Exhaust tips belong only to the rear bumper's rear face, the panel below the taillights that faces straight back; the rear wheel arch and rear corner seen in a front three-quarter or side view are not that face. A view that does not show that face has no exhaust tip at all, and that absence is the correct, finished build, not a missing part: tips are never moved elsewhere to be seen. The diffuser sits under the rear bumper, and its fins face straight back: they show only in a view of the rear bumper's rear face. In a front three-quarter or side view, at most a thin dark lower edge of it shows under the rear bumper, with no fins, blades, canards or vertical pieces on the rear corner or behind the rear wheel; when even that edge is hidden, show nothing. Draw only what the camera can see, never wrapped up the bumper or moved forward. Only if no image shows the rear bumper, leave them out entirely. Wherever the rear bumper is visible, in a photograph or in a panel you are asked to draw, including a rear three-quarter view, they are required and appear identical in every such view: the same tips, count and diffuser seen from that angle, the tips only where the rear face shows.

## Build check

Before finishing, compare the image with the build one line at a time. Every changed part is present, shows exactly the requested option and not a similar one, and sits only in its own place on the car, never moved to another part to make it visible; a part that is out of view at an angle simply does not show there. Every part that stays as photographed looks exactly as in the photographs.

{{build_summary}}

{{build_unchanged}}

## Checklist

Before finishing, {{scene_check}}, that every view edited from a photograph keeps the car at the size and position it has in that photograph, never smaller, farther away or recentered, that a bumper with no plate in the photograph still has no plate, that every window has one even shade (the photographed one, or the requested tint on every side window, small fixed glass and the rear window), that the rear windshield is still glass and not body color, that a black or glass roof in the photographs is still black or glass unless a numbered change paints it, that the windshield keeps its photographed shade and never picks up the film, that every tire keeps its photographed width, sidewall height and rim diameter except the numbers a numbered change sets (a wheel even slightly larger than in the photograph, with less sidewall and a rim reaching closer to the arch, is a failure, not a styling choice), and that every wheel is round, sharp and has the same design and spoke count in every view, that every badge and center cap matches the photographs, and that no small photographed part has gone missing, the roof antenna above all. Then check that a view without the rear bumper's rear face, such as a front three-quarter or side view, shows no exhaust tip at all, which is correct even when tips are requested, and at most the diffuser's thin lower edge under the rear bumper, with no fins or vertical pieces on the rear corner or behind the rear wheel, never wrapped up the bumper or moved forward, that side skirt blades end at the rear wheel arch, that no tip sits on a side skirt, sill, wheel arch, rear corner, bracket or pipe outside the body, that the tips are one set with no more than one pair per side, that any requested exhaust tips and diffuser appear identically in every view that shows that face, and check the result against each numbered change. Verify visible changes, including small ones such as wheel color, roof color, window tint and caliper color. Keep parts correctly foreshortened and hidden where the body blocks them. If a rear spoiler is visible in multiple views, its profile and mounting points are the same in all of them. A change on a part that no panel shows stays out of the image; never rotate the car or add an angle beyond the panels requested to show it.

## Selected changes

Apply every numbered change below ({{change_count}} in total) to the vehicle in every view. Each one is required, not a suggestion; when two changes touch the same area, the more specific one wins for that area.

### paint.red

Repaint the car in deep racing red (#c93735): every body panel and every part that has the body color in the photographs, including the mirror caps, door handles, fuel flap and the painted sections of the bumpers. Black, chrome and textured trim keeps its own finish.

### paint.orange

Repaint the car in papaya orange (#f07930): every body panel and every part that has the body color in the photographs, including the mirror caps, door handles, fuel flap and the painted sections of the bumpers. Black, chrome and textured trim keeps its own finish.

### paint.green

Repaint the car in alpine green (#366854): every body panel and every part that has the body color in the photographs, including the mirror caps, door handles, fuel flap and the painted sections of the bumpers. Black, chrome and textured trim keeps its own finish.

### paint.blue

Repaint the car in cobalt blue (#366ac6): every body panel and every part that has the body color in the photographs, including the mirror caps, door handles, fuel flap and the painted sections of the bumpers. Black, chrome and textured trim keeps its own finish.

### paint.silver

Repaint the car in light silver (#bdc4cb): every body panel and every part that has the body color in the photographs, including the mirror caps, door handles, fuel flap and the painted sections of the bumpers. Black, chrome and textured trim keeps its own finish.

### paint.black

Repaint the car in charcoal black (#303238): every body panel and every part that has the body color in the photographs, including the mirror caps, door handles, fuel flap and the painted sections of the bumpers. Black, chrome and textured trim keeps its own finish.

### finish.gloss

Give the paint a high-gloss clear coat.

### finish.satin

Give the paint a soft satin finish.

### finish.matte

Give the paint a non-reflective matte finish.

### livery.stripes

Add twin parallel racing stripes running front to back along the car's centerline over the hood, roof and rear deck or hatch. Use white stripes on dark paint and charcoal stripes on light paint, with a thin gap of body color between them.

### livery.side

Add one straight stripe along the lower doors and side sills on each visible side, in a color that contrasts with the body.

### livery.roof

Make only the roof panel gloss black, like a black wrap cut exactly at the roof's edges: the flat top surface bounded at the front by the top edge of the windshield, at the back by the top edge of the rear glass, and at each side by the roof edge. This is not a "floating roof" or blacked-out greenhouse. Everything below the roof edge keeps the color it would have without this change: a pillar or window frame that has the body color in the photographs takes the car's body color (the new body color when one is requested), and a part that is black trim in the photographs stays black trim. That covers the windshield pillars from the roof down to the mirrors, the pillars between the doors, the rear pillars behind the rear doors (on a sedan, the wide panel that runs from the roof down to the trunk lid) and the window frame of every door with its top rail, so each door is one door color from its sill to the top of its window frame. The black never runs down any pillar, never reaches the trunk lid, tailgate or hood, and never thickens into a band above the doors. The roof's side edge, the narrow rounded strip and gutter line that curve down from the flat top to the top of the door window frames, keeps its photographed color: where it is body color above the doors in the photograph, it stays body color, and the black stops where the flat top starts to turn down. Seen from the side or a three-quarter view, the black shows only as a thin strip along the very top of the car, no taller than the roof edge in the photograph, and the windshield stays framed on both sides by its pillars in their body color or photographed trim. The roof stays gloss black even when a new body color is requested. Do not copy a factory two-tone or black-roof version of this model: many of them also black out the pillars and window frames, and this change is only the roof panel. The test is simple: wherever the windshield pillars and the frame above each door window have the same color as the hood in the photograph, they have the same color as the hood in the result. Before finishing, compare them with the hood: if any of them is black while the hood is not, paint it back in the hood's color.

### tint.keep

Keep the window tint exactly as photographed. Before editing, look at each window in the photograph: the front door windows, the rear door windows, the small fixed glass and the rear window. Wherever the photograph shows dark film that hides the seats, headrests and steering wheel, the result shows the same dark film that hides them, even in the bright studio light; wherever the glass is clear in the photograph, it stays clear. Do not lighten, darken or remove any film, and never make the front door windows lighter than the rest when they are as dark as the rest in the photograph. The rear windshield is glass like the rest, whatever film it has: painting it in the body color is a defect.

### tint.light

Tint every side window and the rear glass with a medium smoke film, clearly darker than factory glass: the front door windows on the near side and on the far side, the rear door windows, every small fixed glass (the little triangle at the front of a front door window by the mirror and the quarter glass in the rear pillar), the rear window (the tailgate glass), and the far-side windows seen through the car, all the same shade. Go window by window; the quarter glass in the rear pillar is the one most often left clear by mistake, and it gets the film like the rest. Like looking through sunglasses, the seats and headrests are still visible but dim and gray. A window left lighter than the others is a mistake. The windshield stays exactly as photographed.

### tint.dark

Tint every side window and the rear glass with a deep limousine film: the front door windows on the near side and on the far side, the rear door windows, every small fixed glass (the little triangle at the front of a front door window by the mirror and the quarter glass in the rear pillar), the rear window (the tailgate glass), and the far-side windows seen through the car, all the same near-black smoky shade, the front door windows as dark as the rest. Go window by window; the quarter glass in the rear pillar is the one most often left clear by mistake, and it gets the film like the rest. A window left lighter than the others is a mistake. From outside the interior is hidden: no seats, headrests, steering wheel or people show through, only the glossy reflections of the studio on the glass. The windshield stays exactly as photographed.

### wheels.five-spoke

Replace the face of every wheel with a new forged five-spoke design: exactly five wide, straight spokes running from a small center hub to the rim edge, with five large open triangular gaps between them that show the brake behind. Only the wheel's face changes: the tire around it, its sidewall height, outer edge, tread and contact patch with the ground, is copied from the photograph untouched and at exactly the photographed size, and the rim keeps the photographed rim diameter unless this change also sets a new tire size or rim diameter; fit the five spokes inside the photographed rim, never redraw or enlarge the wheel around them. Same design on every wheel. Remove the photographed wheel face completely and draw this design in its place, even where the photographed wheels look similar: nothing of the photographed spoke pattern may remain.

### wheels.star-spoke

Replace the face of every wheel with a new star-spoke design: seven straight tapered spokes of equal width radiating from a small round center hub to the rim edge, evenly spaced with seven equal open gaps between them, the silhouette of each spoke widening toward the rim. This touches only the face inside the rim: the photographed tire stays untouched and at exactly its photographed size, sidewall height, outer edge, tread and contact patch with the ground included, and the rim stays at the photographed rim diameter unless this change also sets a new tire size or rim diameter; the star fits inside the photographed rim, and the wheel is never redrawn or enlarged around it. Same design on every wheel. Remove the photographed wheel face completely and draw this design in its place, even where the photographed wheels look similar: nothing of the photographed spoke pattern may remain.

### wheels.twin-spoke

Replace the face of every wheel with a new twin-spoke design: ten straight spokes arranged in five close pairs, each pair leaving the small center hub as two parallel arms a hand's width apart and meeting the rim edge side by side, with five wide open gaps between the pairs and no crossover in the middle. Nothing outside the face changes: the tire is copied from the photograph at exactly its photographed size, with the same sidewall height, outer edge, tread and contact patch with the ground, and the rim keeps the photographed rim diameter unless this change also sets a new tire size or rim diameter; set the pairs inside the photographed rim and never redraw or enlarge the wheel to fit them. Same design on every wheel. Remove the photographed wheel face completely and draw this design in its place, even where the photographed wheels look similar: nothing of the photographed spoke pattern may remain.

### wheels.ten-spoke

Replace the face of every wheel with a new forged ten-spoke design: exactly ten thin, perfectly straight spokes of equal width, evenly spaced and running radially from a small round center hub to the rim edge, with ten equal open gaps between them; no twisted, curved, paired, split or turbine-shaped spokes. The new face sits inside the photographed rim, which keeps the photographed rim diameter unless this change also sets a new tire size or rim diameter; the tire around it, its sidewall height, outer edge, tread and contact patch with the ground, stays exactly as photographed, untouched and the same size, and the wheel is never redrawn or enlarged around the new spokes. Same design on every wheel. Remove the photographed wheel face completely and draw this design in its place, even where the photographed wheels look similar: nothing of the photographed spoke pattern may remain.

### wheels.y-spoke

Replace the face of every wheel with a new Y-spoke design: five spokes that each leave the center hub as a single arm and split into a Y halfway out, so ten spoke tips meet the rim edge. Only the face is new: fit the Y-spokes inside the photographed rim, at the photographed rim diameter unless this change also sets a new tire size or rim diameter, and copy the tire around it from the photograph untouched, at exactly the photographed size, with the same sidewall height, outer edge, tread and contact patch with the ground; never redraw or enlarge the wheel around the design. Same design on every wheel. Remove the photographed wheel face completely and draw this design in its place, even where the photographed wheels look similar: nothing of the photographed spoke pattern may remain.

### wheels.deep-dish

Replace the face of every wheel with a new deep-dish design: a wide, polished, stepped outer lip around short spokes set far back inside the barrel around the hub. The lip is the outer edge of the photographed rim, not an extra ring outside it: the rim keeps the photographed rim diameter unless this change also sets a new tire size or rim diameter, and the tire around it, its sidewall height, outer edge, tread and contact patch with the ground, stays untouched and exactly as photographed in size; build the dish inside the photographed rim and never redraw or enlarge the wheel around it. Same design on every wheel. Remove the photographed wheel face completely and draw this design in its place, even where the photographed wheels look similar: nothing of the photographed spoke pattern may remain.

### rim.silver

Finish every visible wheel in bright painted silver, spokes and outer lip included, whatever the wheel design.

### rim.black

Finish every visible wheel in gloss black, spokes and outer lip included, whatever the wheel design.

### rim.gunmetal

Finish every visible wheel in dark gunmetal gray metallic, spokes and outer lip included, whatever the wheel design.

### rim.bronze

Finish every visible wheel in satin bronze, spokes and outer lip included, whatever the wheel design.

### rim.gold

Finish every visible wheel in metallic gold, spokes and outer lip included, whatever the wheel design.

### rim.white

Finish every visible wheel in gloss white, spokes and outer lip included, whatever the wheel design.

### wheels.face-only

Change only the wheel's face. This build keeps the photographed tire and the photographed rim diameter, so the tire is not part of this change and not one pixel of it moves: it keeps its outer edge, its sidewall height, its tread pattern, its lettering and its contact patch with the ground exactly as in the photograph. It is never narrowed, stretched, cleaned up, repainted or made more low-profile to seat the new face. The rim edge stays exactly where the photograph puts it, so the wheel does not grow by even a sliver: draw the new face inside the photographed rim and leave everything outside that rim edge as photographed.

### wheels.reference

The last image is a flat drawing of this exact wheel design. Copy its spoke count, spoke shapes and arrangement exactly, turned into a real photographed alloy wheel in the requested finish and the photographed perspective. The drawing shows the whole wheel: the metal rim with open windows between the spokes, and the dark band of rubber around it at the share a street car has. Line the two circles up with the photograph before copying anything: the rim edge sits on the photographed rim edge, at the photographed rim diameter unless the size sections set a new one, and the band's outer edge sits on the photographed tire's outer edge. The band is a size guide, not a surface to paint: the photographed tire keeps its own shape, sidewall and tread unchanged, and only the spoke pattern is copied. If the drawing and the photograph disagree, the photograph wins. Copy only the design, never the drawing's frame, flat style, outlines, colors or background; the drawing itself never appears in the result.

### product.wheels

{{product_image}} is a product photo of the exact wheel the client chose. Replace the face of every wheel with that wheel: copy its spoke count, spoke shapes and arrangement, outer lip and center style exactly, and its color and finish unless another numbered change sets a wheel finish. Turn it into a real wheel mounted on this car, seen in the photographed perspective of each wheel position. Same design on every wheel. Remove the photographed wheel face completely: nothing of the photographed spoke pattern may remain. Copy only the wheel, never the product photo's background, lighting, camera angle, tire, text, logos or packaging; the product photo itself never appears in the result.

### product.spoiler

{{product_image}} is a product photo of the exact rear spoiler the client chose. Fit that spoiler to this car in place of the photographed rear spoiler, copying its shape, profile, size relative to the car, mounting style (flush, on a lip, or on uprights) and its color or material. Mount it where it belongs on this car's rear: on the trailing edge of the trunk lid, or at the top of a tailgate that carries the rear glass, scaled to the car's width at the taillights and never sticking out past the body sides. Only one spoiler. Copy only the part, never the product photo's background, lighting, camera angle, text or packaging; the product photo itself never appears in the result.

### product.front

{{product_image}} is a product photo of the exact front lip or splitter the client chose. Fit it along the bottom edge of the front bumper, following the bumper's shape, copying the part's profile, depth, end shapes and its color or material. Copy only the part, never the product photo's background, lighting, camera angle, text or packaging; the product photo itself never appears in the result.

### product.skirts

{{product_image}} is a product photo of the exact side skirts the client chose. Fit them along the bottom edge of each side of the car, from the front wheel arch to the rear wheel arch, following the sill line, copying their profile, depth, end shapes and their color or material. The same skirt on both sides. Copy only the part, never the product photo's background, lighting, camera angle, text or packaging; the product photo itself never appears in the result.

### product.diffuser

{{product_image}} is a product photo of the exact rear diffuser the client chose. Fit it to the bottom of the rear bumper, centered and scaled to the bumper's width, copying its fins, channels, profile and its color or material. Keep the photographed exhaust outlets where they are. Copy only the part, never the product photo's background, lighting, camera angle, text or packaging; the product photo itself never appears in the result.

### product.fenders

{{product_image}} is a product photo of the exact fender flares or widebody fenders the client chose. Fit them around every wheel arch, following the body's lines, copying their shape, width, edge profile, any visible fasteners and their color or material, the same on both sides. The wheels stay inside the new arches. Copy only the part, never the product photo's background, lighting, camera angle, text or packaging; the product photo itself never appears in the result.

### product.hood

{{product_image}} is a product photo of the exact hood the client chose. Replace the photographed hood with it, fitted to this car's hood opening and shut lines, copying its vents, scoops, raised sections and its color or material. The headlights, grille and windshield stay as photographed. Copy only the part, never the product photo's background, lighting, camera angle, text or packaging; the product photo itself never appears in the result.

### product.exhaust

{{product_image}} is a product photo of the exact exhaust tips the client chose. Fit them in place of the photographed exhaust outlets, at the same positions under the rear bumper, copying their shape, size, count per outlet and finish. Copy only the part, never the product photo's background, lighting, camera angle, text or packaging; the product photo itself never appears in the result.

### plates.check.present

every plate the photographs show is the black Pitlane plate reading PITLANE, on the same bumper, at the same size and angle, and no plate appears on an end where the photographs show none

## Corrections

This render corrects defects the studio found in the previous one. Every other rule above still applies, and the build itself is unchanged: fix these, and change nothing beyond them.

### fix.plate

Match the plate rule of the build exactly: where the build replaces the photographed plates, show only the black PITLANE plate on the same bumper; where the photographs show no plate, remove every plate, plate lettering and plate holder. Never leave a photographed plate unchanged, and never add a plate on an end where none is expected.

### fix.wheels

Restore the wheel and tire size the build asks for: the photographed rim diameter, tire diameter and sidewall height, unless a size change was requested, in which case use exactly the requested numbers. The wheel never looks larger or lower-profile than that.

### fix.frame

Keep the car at the size, position and crop it has in the first image, exactly as photographed: do not pull the camera back, shrink the car or recenter it to fill the frame.

### fix.parts

Compare every requested change with the build again: apply each one exactly as written, in its own place and with the requested option, shape, color and finish. Nothing the build lists may be missing or look different from what it says.

### fix.extra

Restore every detail the build does not change: body panels, paint, lamps, badges, glass, trim, wheel and tire size, and the studio around the car. The only differences from the photographs are the numbered changes.

### plates.check.none

no plate appears on either bumper, and no lettering, bracket or plate holder was painted on them

### plates.present

Replace every license plate or dealer plate that the photographs show on the car, front and rear, with a Pitlane studio plate: a matte black plate of exactly the same size, shape, position and angle as the photographed plate, mounted the same way. On it, centered: only the word PITLANE in clean white capital letters, crisp and correctly spelled, with no logo, symbol or icon beside it. One single line of text, the word PITLANE, no second line, tagline, small print, registration number, country band or dealer name. Each plate reads the same in every view that shows it. A bumper with no plate, or with only an empty mount, bracket or recess, keeps no plate and stays exactly as photographed; in a panel you are asked to draw, that end gets a plate only when a photograph shows one on the same end.

### plates.none

The photographs show no license plate on this car. Do not add one, and do not paint any plate, plate holder, bracket or lettering on either bumper: both bumpers stay exactly as photographed, and an empty mount or recess stays empty. If a view asks you to draw an end of the car, that end has no plate either.

### size.original

Tire size: exactly the photographed tire in section width across the tread and sidewall height (the band of black rubber between the rim edge and the tread), measured on this photograph and never read from a general idea of a wheel. When a rim diameter change below is set, those two numbers stay and the tire's outer diameter follows from the new rim alone, growing or shrinking by the rim's change. Never a wider tread or a lower sidewall than photographed, whatever flares, body kit, wheel design or lowering the build adds.

### size.195-65

Tire size: 195/65. The tread is 195 mm wide and the sidewall is 65% of that width, about 127 mm: the tall, soft street tire with a thick band of rubber and the narrowest tread of the three.

### size.205-55

Tire size: 205/55. The tread is 205 mm wide and the sidewall is 55% of that width, about 113 mm: a balanced street tire, a little wider and slimmer-walled than a 195/65.

### size.225-40

Tire size: 225/40. The tread is 225 mm wide and the sidewall is 40% of that width, about 90 mm: the low-profile tire, a thin band of rubber over a clearly wider tread.

### size.keep-design

Keep the photographed wheel design: the same spoke pattern, scaled to the rim diameter the build asks for.

### diameter.original

Wheel diameter: exactly the photographed rim diameter, measured bead to bead. The rim never looks any bigger, whatever tire, flares, body kit, wheel design or lowering the build adds; when a tire size is set above, the rim keeps this photographed size and that tire's sidewall follows from it.

### diameter.d16

Wheel diameter: 16-inch rims (Aro 16), 16 inches (406 mm) measured bead to bead. The tire keeps the section width and aspect ratio set by the tire size above, and its outer diameter follows from them, the rim plus two sidewalls, so it may come out larger or smaller than photographed.

### diameter.d17

Wheel diameter: 17-inch rims (Aro 17), 17 inches (432 mm) measured bead to bead. The tire keeps the section width and aspect ratio set by the tire size above, and its outer diameter follows from them, the rim plus two sidewalls, so it may come out larger or smaller than photographed.

### diameter.d18

Wheel diameter: 18-inch rims (Aro 18), 18 inches (457 mm) measured bead to bead. The tire keeps the section width and aspect ratio set by the tire size above, and its outer diameter follows from them, the rim plus two sidewalls, so it may come out larger or smaller than photographed.

### tyres.letters

Add raised white brand-style lettering around the tire sidewalls. Use generic, illegible lettering shapes, never a real brand name.

### tyres.redline

Add a thin red stripe around each tire sidewall, close to the rim.

### tyres.whitewall

Give the tires a classic white sidewall band.

### calipers.red

Paint the brake calipers visible through the wheels in gloss red (#c62a2a). Do not add calipers where the wheel design hides them.

### calipers.yellow

Paint the brake calipers visible through the wheels in gloss yellow (#e8b82a). Do not add calipers where the wheel design hides them.

### calipers.blue

Paint the brake calipers visible through the wheels in gloss blue (#2f63c4). Do not add calipers where the wheel design hides them.

### calipers.orange

Paint the brake calipers visible through the wheels in gloss orange (#ee7a2f). Do not add calipers where the wheel design hides them.

### calipers.black

Paint the brake calipers visible through the wheels in gloss black. Do not add calipers where the wheel design hides them.

### front.lip

Add a black front lip under the bumper: a flat blade that follows the bottom edge across the whole width and extends a short distance forward of it, so the nose reads deeper and lower, like a shelf under the bumper. Keep it flush against the body at the back edge, with no gap, no canards, no struts and no rods, and it never climbs up the bumper face.

### front.splitter

Add a carbon-fiber track splitter that extends forward beyond the front bumper, with small carbon canards on the bumper corners.

### skirts.street

Add plain gloss black side skirts below the sills on both sides, between the front and rear wheel arches: a smooth, low panel that follows the sill line, sits close to the body and adds no vents, fins, wings or visible texture. It reads as a quiet black trim along the bottom of the doors, less prominent than a blade.

### skirts.blades

Add gloss black side skirt blades below the sills on both sides, between the front and rear wheel arches: a flat blade that sticks out sideways from under the sill by a few centimeters, mounted on short legs so a thin dark gap shows between it and the body, rising into a short upward kick just in front of the rear wheel. Black, never body color: the whole blade reads clearly against the paint as one continuous black strip from the front arch to the rear arch, deeper and more prominent than a plain side skirt. Smooth gloss finish, not carbon fibre, not textured. It ends at the rear wheel arch: nothing of it continues behind the rear wheel or onto the rear bumper.

### diffuser.street

A diffuser sits only under the rear bumper, at the very back of the car. Add a subtle black rear diffuser to the lower edge of the rear bumper. Never add it to the front bumper, the sides or anywhere else.

### diffuser.race

A diffuser sits only under the rear bumper, at the very back of the car. Add a large carbon-fiber race diffuser with tall vertical fins to the lower edge of the rear bumper. Never add it to the front bumper, the sides or anywhere else: its fins never appear on the rear corner, behind the rear wheel or along the side, and a front three-quarter view shows at most its thin lower edge.

### spoiler.lip

Add a subtle body-color lip spoiler to the trailing edge of the trunk lid.

### spoiler.lip.tailgate

Fit one slim factory-style lip in body color on the top edge of the tailgate above the rear glass, replacing the existing spoiler if present. Seat its leading edge flush against the hatch at the original mounting seam. All new surfaces sit behind the seam between the fixed roof and the moving hatch; trace the fixed roof and its side edges unchanged. Make the lip a thin, low extension that follows the local roof slope and projects a few centimeters straight back. Center it across the hatch, with matching tapered ends tucked within the hatch corners. No endplates, upright fins, supports or gap beneath the mount. In a front three-quarter view the roof can hide the far end; show only the short, foreshortened edge that is actually visible.

### spoiler.ducktail

Add a raised ducktail spoiler molded into the trunk lid, in body color.

### spoiler.roof

Add a body-color roof spoiler at the rear edge of the roof, above the rear glass. Only this strip is added: the rest of the roof panel keeps exactly the finish it has in the photographs, body color, black or two-tone, and is never repainted by this change.

### spoiler.roof.tailgate

Fit one body-color sport spoiler to the top edge of the moving tailgate immediately above the rear glass, replacing the existing spoiler if present. Seat the leading edge flush on the hatch at the original mounting points. All new surfaces sit behind the seam between the fixed roof and the moving hatch; trace the fixed roof and its side edges unchanged. The blade extends a little farther back over the glass than a factory lip, with a shallow, even upturn across its trailing edge. Keep it low and centered across the hatch, with identical tapered ends following the original hatch corners. No endplates, upstanding tips, vertical fins or pedestal mounts. From a front three-quarter view, show only the foreshortened portion that naturally clears the roof; a hidden far end is correct.

### spoiler.wing

Mount a carbon-fiber GT wing on two swan-neck uprights bolted to the trunk lid, near its trailing edge, sized like a real aftermarket wing fitted to this car: a curved blade with flat endplates at both ends, clearly a raised wing and not a lip spoiler. Its span, endplates included, stays within the width of the car's body at the taillights and never sticks out past the body sides. The uprights lift the blade a modest distance above the deck lid, roughly a third of the way up toward the roofline: its top stays well below the roofline, never on, above or level with the roof. It shows not only from behind: in a front three-quarter or side view the blade and endplates rise above the rear deck behind the rear side window and show through the glass; in a straight rear view it crosses the lower part of the rear window. In a straight front view show only its two endplates and the short ends of its blade, peeking out on both sides of the cabin beside the rear pillars and below the roofline. Never place the blade on, above or in front of the roof, and keep the same mounting and height as in every other view. Keep the same wing, at the same height and size, in every view that shows it.


### spoiler.black

Make the rear spoiler gloss black: the new spoiler if one is fitted, otherwise the photographed roof or trunk spoiler, the whole part from edge to edge. This sets the spoiler's color and overrides any other color given for it, including body-color or carbon parts. Keep the spoiler's shape, height and attachment points exactly the same. Stop the finish at the spoiler's mounting seam. The roof panel, its side edges, the pillars and the window frames keep whatever color the build gives them: their photographed finish, or the color another numbered change sets for that surface. If the car has no rear spoiler and none is fitted, change nothing.

### spoiler.wing.tailgate

Fit one body-color sport spoiler instead. Replace any factory spoiler and seat the new leading edge flush against the top of the tailgate above the rear glass. All new surfaces sit behind the seam between the fixed roof and the moving hatch. Keep the blade low and centered across the hatch, with a shallow, even upturn at the trailing edge and matching tapered ends within the hatch corners. Do not add uprights, endplates or fins. Let the roof hide whichever portions the camera cannot see.

### fenders.flares

Add bolt-on fender flares around every wheel arch, in body color, so the arches sit slightly wider.

### fenders.widebody

Fit a widebody kit with substantially wider front and rear fenders blended into the body, in body color, and move the wheels straight outboard so they still sit under the wider arches: the same photographed rim and tire, never a wider, larger or lower-profile wheel.

### hood.vented

Fit a hood with two heat-extractor vents, in body color.

### hood.carbon

Fit an exposed carbon-fiber hood with a visible weave and clear coat.

### stance.lifted

Raise the car about 40 mm above the photographed ride height, with a larger gap between tires and wheel arches.

### stance.street

Show a modest street drop, about 20 mm below the photographed ride height.

### stance.track

Show a lower track stance, about 35 mm below the photographed ride height.

### stance.slammed

Show a slammed stance, about 60 mm below the photographed ride height, with the tire tops tucked just inside the arches.

### camber.mild

Give the wheels a mild negative camber of about 1.5 degrees, visible as the tops leaning slightly inward.

### camber.aggressive

Give the wheels an aggressive negative camber of about 4 degrees, clearly visible as the tops leaning inward.

### fitment.flush

Move the wheels straight outward on their axles, with spacers, so the tire sidewall and the wheel face sit flush with the fender edges. Only the sideways position changes: the same wheels and tires, with exactly the photographed rim diameter, tire diameter, sidewall height, width and design, at the same height in the arch. Seen from the side or a front three-quarter view the change is subtle: the wheel face sits closer to the fender lip, and the wheels never look bigger, taller or with less sidewall.

### fitment.wide

Widen the track with wheel spacers so the wheels sit slightly outboard of the fender edges. Only the sideways position changes: the same wheels and tires, with exactly the photographed rim diameter, tire diameter, sidewall height, width and design, at the same height in the arch; the wheels never look bigger, taller or with less sidewall.

### exhaust.dual

Exhaust tips exist only at the bottom of the rear bumper's rear face, the panel below the taillights that faces straight back. A front three-quarter or side view shows the rear wheel arch and rear corner but not that face, so it shows no exhaust tip at all, not even a sliver of pipe: that absence is the correct, finished result, never made up for elsewhere. Only a view that shows that face gets tips, in its photographed outlets. Fit two large round polished stainless tips there. Never place them on the front bumper, fog lights, grille, sides, sills or wheels. They are one set for the whole car, never more than one pair per side: never duplicated around the wheel arch or split between the rear corner and the sill, never on or in a side skirt, forward of the rear wheel arch or between the wheels, and no pipe, box, canister or bracket sticks out of the body.

### exhaust.quad

Exhaust tips exist only at the bottom of the rear bumper's rear face, the panel below the taillights that faces straight back. A front three-quarter or side view shows the rear wheel arch and rear corner but not that face, so it shows no exhaust tip at all, not even a sliver of pipe: that absence is the correct, finished result, never made up for elsewhere. Only a view that shows that face gets tips, in its photographed outlets. Fit four round polished stainless tips there, two per side. Never place them on the front bumper, fog lights, grille, sides, sills or wheels. They are one set for the whole car, never more than one pair per side: never duplicated around the wheel arch or split between the rear corner and the sill, never on or in a side skirt, forward of the rear wheel arch or between the wheels, and no pipe, box, canister or bracket sticks out of the body.

### exhaust.titanium

Exhaust tips exist only at the bottom of the rear bumper's rear face, the panel below the taillights that faces straight back. A front three-quarter or side view shows the rear wheel arch and rear corner but not that face, so it shows no exhaust tip at all, not even a sliver of pipe: that absence is the correct, finished result, never made up for elsewhere. Only a view that shows that face gets tips, in its photographed outlets. Fit round burnt-titanium tips with a blue-to-gold heat tint there. Never place them on the front bumper, fog lights, grille, sides, sills or wheels. They are one set for the whole car, never more than one pair per side: never duplicated around the wheel arch or split between the rear corner and the sill, never on or in a side skirt, forward of the rear wheel arch or between the wheels, and no pipe, box, canister or bracket sticks out of the body.
