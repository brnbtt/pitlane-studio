// Both the garage menu and the image-edit prompt use these choices.
// 8 MB as shown in the design bay and in error messages.
export const MAX_PHOTO_BYTES = 8_000_000;
export const MAX_GPT_EDIT_IMAGES = 16;
export const MAX_REFERENCE_PHOTOS = MAX_GPT_EDIT_IMAGES - 1;
// Photos of the client's car the design bay accepts. The final shows at most four panels, so a fifth
// photo would only be a reference that costs input and lets the model mix details between shots.
// The server keeps the wider MAX_REFERENCE_PHOTOS cap for the model's own input limit.
export const MAX_CAR_PHOTOS = 4;
export const MAX_DECISION_PHOTOS = 4;
// Default input cap for MAI, FLUX and Ideogram.
export const MAX_EDIT_IMAGES = 5;
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// `background` fills the frame sent to the model (it matches the light-gray studio).
export const FINAL_FRAME = { width: 1920, height: 1080, background: '#e6e6e6' };

// Camera angles for a four-view final, in sheet order. Photos keep the angle the studio assigns;
// the remaining panels are generated, each at a different angle from this list.
export const VIEW_ANGLES = [
  { id: 'front34', label: 'Front 3/4', prompt: 'front three-quarter view, showing the front and one side' },
  { id: 'side', label: 'Side', prompt: 'side profile view, wheels level, camera at door height' },
  { id: 'rear34', label: 'Rear 3/4', prompt: 'rear three-quarter view, showing the rear and one side' },
  { id: 'front', label: 'Front', prompt: 'straight-on front view' },
  { id: 'rear', label: 'Rear', prompt: 'straight-on rear view' }
];
export const FOUR_VIEW_PANELS = ['Top left', 'Top right', 'Bottom left', 'Bottom right'];

// Body style anchors the car's identity in every view, especially in generated panels.
// `auto` asks the model to read it from the photographs. `rear` says where a rear spoiler mounts:
// on a trunk lid, over a pickup bed, or at the top of a tailgate that carries the rear glass.
export const BODY_STYLES = [
  { id: 'auto', label: 'Detect from photos' },
  { id: 'hatchback', label: 'Hatchback', rear: 'tailgate', prompt: 'hatchback: a short rear overhang and a near-vertical tailgate that carries the rear glass, with no separate trunk' },
  { id: 'sedan', label: 'Sedan', rear: 'trunk', prompt: 'three-box sedan: a separate trunk lid below and behind the rear window' },
  { id: 'suv', label: 'SUV', rear: 'tailgate', prompt: 'SUV or crossover: a tall body, raised ground clearance and an upright tailgate' },
  { id: 'pickup', label: 'Pickup', rear: 'bed', prompt: 'pickup truck: a cab followed by an open cargo bed' },
  { id: 'coupe', label: 'Sport', rear: 'trunk', prompt: 'coupe: two doors and a low roof that slopes down to the rear' },
  { id: 'convertible', label: 'Convertible', rear: 'trunk', prompt: 'convertible: a folding roof, shown exactly as photographed, open or closed' },
  // Continue accepting the original API values while omitting them from the selector.
  { id: 'wagon', hidden: true, rear: 'tailgate', prompt: 'station wagon: the roofline continues past the rear doors over a long cargo area, ending in a tall tailgate' },
  { id: 'van', hidden: true, rear: 'tailgate', prompt: 'van or MPV: a tall one-box body with a short hood' }
];
export const MAX_VEHICLE_NAME = 60;

// "Use my product": the studio uploads a photo of a real part the client chose, and the render fits
// that part in place of the category's catalog options (the category stays on Original). One photo
// per part; each id is the id of the category it replaces.
export const PRODUCT_PARTS = [
  { id: 'wheels', label: 'Wheels', category: 'wheels' },
  { id: 'front', label: 'Front splitter', category: 'front' },
  { id: 'skirts', label: 'Side skirts', category: 'skirts' },
  { id: 'diffuser', label: 'Rear diffuser', category: 'diffuser' },
  { id: 'spoiler', label: 'Rear spoiler', category: 'spoiler' },
  { id: 'fenders', label: 'Fenders', category: 'fenders' },
  { id: 'hood', label: 'Hood', category: 'hood' },
  { id: 'exhaust', label: 'Exhaust tips', category: 'exhaust' }
];

// The build sheet shows one group at a time and one tab per category inside it.
export const groups = [
  { id: 'body', label: 'Paint' },
  { id: 'wheels', label: 'Wheels' },
  { id: 'kit', label: 'Body kit' },
  { id: 'stance', label: 'Stance' }
];

// `tab` is the short menu label; `label` names the part in the summary and errors. `brief`
// replaces an option's label in the image prompt's build summary where the menu name is ambiguous.
// `swatches` categories show each option's hex as a color dot. `rearOnly` parts only render
// when a photo shows the back of the car; the design bay warns about them.
export const categories = [
  {
    id: 'paint', group: 'body', tab: 'Color', label: 'Body color', swatches: true,
    options: [
      { id: 'original', label: 'Original' },
      { id: 'red', label: 'Rosso', brief: 'deep racing red', hex: '#c93735' },
      { id: 'orange', label: 'Papaya', brief: 'papaya orange', hex: '#f07930' },
      { id: 'green', label: 'Alpine', brief: 'alpine green', hex: '#366854' },
      { id: 'blue', label: 'Cobalt', brief: 'cobalt blue', hex: '#366ac6' },
      { id: 'silver', label: 'Silver', brief: 'light metallic silver', hex: '#bdc4cb' },
      { id: 'black', label: 'Carbon', brief: 'charcoal black', hex: '#303238' }
    ]
  },
  {
    id: 'finish', group: 'body', tab: 'Finish', label: 'Paint finish',
    options: [
      { id: 'original', label: 'Original' },
      { id: 'gloss', label: 'Gloss' },
      { id: 'satin', label: 'Satin' },
      { id: 'matte', label: 'Matte' }
    ]
  },
  {
    id: 'livery', group: 'body', tab: 'Livery', label: 'Stripes & two-tone',
    options: [
      { id: 'original', label: 'Original' },
      { id: 'stripes', label: 'Twin stripes' },
      { id: 'side', label: 'Side stripe' },
      // A folding roof has no fixed panel to wrap.
      { id: 'roof', label: 'Black roof', bodies: ['sedan', 'coupe', 'hatchback', 'suv', 'pickup', 'wagon', 'van'] }
    ]
  },
  {
    id: 'tint', group: 'body', tab: 'Tint', label: 'Window tint',
    options: [
      { id: 'original', label: 'Original' },
      { id: 'light', label: 'Light 35%' },
      { id: 'dark', label: 'Dark 15%' }
    ]
  },
  {
    id: 'wheels', group: 'wheels', tab: 'Design', label: 'Wheel design',
    options: [
      { id: 'original', label: 'Original' },
      { id: 'five-spoke', label: 'Five-spoke' },
      { id: 'ten-spoke', label: 'Ten-spoke' },
      { id: 'y-spoke', label: 'Y-spoke' },
      { id: 'star-spoke', label: 'Star' },
      { id: 'twin-spoke', label: 'Twin' },
      { id: 'deep-dish', label: 'Deep dish' }
    ]
  },
  {
    id: 'rim', group: 'wheels', tab: 'Finish', label: 'Wheel finish', swatches: true,
    options: [
      { id: 'original', label: 'Original' },
      { id: 'silver', label: 'Silver', hex: '#c9ced2' },
      { id: 'black', label: 'Gloss black', hex: '#1f2124' },
      { id: 'gunmetal', label: 'Gunmetal', hex: '#4d5459' },
      { id: 'bronze', label: 'Satin bronze', hex: '#8c6b3f' },
      { id: 'gold', label: 'Gold', hex: '#c09a3e' },
      { id: 'white', label: 'White', hex: '#eef0ee' }
    ]
  },
  {
    id: 'size', group: 'wheels', tab: 'Tire', label: 'Tire size',
    // The Brazilian way of naming a tire: section width in mm over the aspect ratio, as in 205/55.
    // The rim is its own row below. 195/65 is tall and soft, 225/40 is a low profile.
    options: [
      { id: 'original', label: 'Original' },
      { id: '195-65', label: '195/65' },
      { id: '205-55', label: '205/55' },
      { id: '225-40', label: '225/40' }
    ]
  },
  {
    id: 'diameter', group: 'wheels', tab: 'Rim', label: 'Wheel diameter',
    // "Aro" is how the rim is named in Brazil: bead-to-bead inches, no aspect ratio.
    options: [
      { id: 'original', label: 'Original' },
      { id: 'd16', label: 'Aro 16', brief: '16-inch rim' },
      { id: 'd17', label: 'Aro 17', brief: '17-inch rim' },
      { id: 'd18', label: 'Aro 18', brief: '18-inch rim' }
    ]
  },
  {
    id: 'tyres', group: 'wheels', tab: 'Tyres', label: 'Tyre sidewall',
    options: [
      { id: 'original', label: 'Original' },
      { id: 'letters', label: 'White letters' },
      { id: 'redline', label: 'Red line' },
      { id: 'whitewall', label: 'Whitewall' }
    ]
  },
  {
    id: 'calipers', group: 'wheels', tab: 'Calipers', label: 'Brake calipers', swatches: true,
    options: [
      { id: 'original', label: 'Original' },
      { id: 'red', label: 'Red', hex: '#c62a2a' },
      { id: 'yellow', label: 'Yellow', hex: '#e8b82a' },
      { id: 'orange', label: 'Orange', hex: '#ee7a2f' },
      { id: 'blue', label: 'Blue', hex: '#2f63c4' },
      { id: 'black', label: 'Black', hex: '#1f2124' }
    ]
  },
  {
    id: 'front', group: 'kit', tab: 'Front', label: 'Front splitter',
    options: [
      { id: 'original', label: 'Original' },
      { id: 'lip', label: 'Lip' },
      { id: 'splitter', label: 'Track splitter' }
    ]
  },
  {
    id: 'skirts', group: 'kit', tab: 'Skirts', label: 'Side skirts',
    options: [
      { id: 'original', label: 'Original' },
      { id: 'street', label: 'Street' },
      { id: 'blades', label: 'Blades' }
    ]
  },
  {
    id: 'diffuser', group: 'kit', tab: 'Diffuser', label: 'Rear diffuser', rearOnly: true,
    options: [
      { id: 'original', label: 'Original' },
      { id: 'street', label: 'Street' },
      { id: 'race', label: 'Race' }
    ]
  },
  {
    id: 'spoiler', group: 'kit', tab: 'Spoiler', label: 'Rear spoiler',
    // A checkbox under the choices: the chosen spoiler (or the factory one) in gloss black.
    toggle: { id: 'black', label: 'Gloss black' },
    options: [
      // `bodies` lists the body styles each spoiler is offered on; with no body style chosen the
      // design bay offers the sedan's (the server still accepts any spoiler for an unknown body).
      // A GT wing on uprights looks bolted on over a tailgate; those cars get a roof spoiler.
      { id: 'original', label: 'Original' },
      { id: 'lip', label: 'Lip', bodies: ['sedan', 'coupe', 'convertible', 'hatchback', 'wagon'] },
      { id: 'ducktail', label: 'Ducktail', bodies: ['sedan', 'coupe', 'convertible'] },
      { id: 'roof', label: 'Roof', bodies: ['hatchback', 'suv', 'wagon', 'van'] },
      { id: 'wing', label: 'GT wing', bodies: ['sedan', 'coupe', 'convertible', 'pickup'] }
    ]
  },
  {
    id: 'fenders', group: 'kit', tab: 'Fenders', label: 'Fenders',
    options: [
      { id: 'original', label: 'Original' },
      { id: 'flares', label: 'Flares' },
      { id: 'widebody', label: 'Widebody' }
    ]
  },
  {
    id: 'hood', group: 'kit', tab: 'Hood', label: 'Hood',
    options: [
      { id: 'original', label: 'Original' },
      { id: 'vented', label: 'Vented' },
      { id: 'carbon', label: 'Carbon' }
    ]
  },
  {
    id: 'exhaust', group: 'kit', tab: 'Exhaust', label: 'Exhaust tips', rearOnly: true, rearFaceOnly: true,
    options: [
      { id: 'original', label: 'Original' },
      { id: 'dual', label: 'Dual round' },
      { id: 'quad', label: 'Quad round' },
      { id: 'titanium', label: 'Burnt titanium' }
    ]
  },
  {
    id: 'stance', group: 'stance', tab: 'Height', label: 'Ride height',
    options: [
      { id: 'original', label: 'Original', deltaMm: 0 },
      { id: 'lifted', label: 'Lifted +40 mm', deltaMm: 40 },
      { id: 'street', label: 'Street -20 mm', deltaMm: -20 },
      { id: 'track', label: 'Track -35 mm', deltaMm: -35 },
      { id: 'slammed', label: 'Slammed -60 mm', deltaMm: -60 }
    ]
  },
  {
    id: 'camber', group: 'stance', tab: 'Camber', label: 'Camber',
    options: [
      { id: 'original', label: 'Original' },
      { id: 'mild', label: 'Mild -1.5°' },
      { id: 'aggressive', label: 'Aggressive -4°' }
    ]
  },
  {
    id: 'fitment', group: 'stance', tab: 'Fitment', label: 'Wheel fitment',
    options: [
      { id: 'original', label: 'Original' },
      { id: 'flush', label: 'Flush' },
      { id: 'wide', label: 'Wide track' }
    ]
  }
];
