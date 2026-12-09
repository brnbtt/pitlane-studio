// "Use my product": real part photos for wheels and body kit, replacing catalog options.
import { PRODUCT_PARTS } from './catalog.js';
import { readPhoto, shortName } from './photo-intake.js';

const PRODUCT_LINK_HELP = "Product links aren't supported: upload the image.";
const OPEN_BUTTON = '<button type="button" class="product-open"><svg class="icon"><use href="#i-swap"/></svg>Use my product</button>';
const closeButton = (label) => `<button type="button" class="icon-button plain product-close" aria-label="Close ${label}" title="Close"><svg class="icon"><use href="#i-close"/></svg></button>`;

export function createProductUploads({
  panelsContainer,
  categories,
  options,
  partRows,
  toggleName,
  isRendering,
  canIdentifyPart,
  getLab,
  onChange
}) {
  const products = new Map();
  let pendingProducts = [];
  let productSeq = 0;

  const productPart = (id) => PRODUCT_PARTS.find((part) => part.id === id);
  const partGroup = (part) => categories.find(({ id }) => id === part?.category)?.group;
  const wheelPart = PRODUCT_PARTS.find((part) => partGroup(part) === 'wheels');
  const kitParts = PRODUCT_PARTS.filter((part) => partGroup(part) === 'kit');
  const partCategory = (id) => categories.find((category) => category.id === productPart(id)?.category);
  const productOf = (category) => [...products.values()].find(({ part }) => partCategory(part) === category);
  const productEntryKey = ({ part, file }) => `${part}:${file.name}:${file.size}:${file.lastModified}`;
  const productKey = () => PRODUCT_PARTS.map(({ id }) => products.get(id)).filter(Boolean).map(productEntryKey).join('|');
  const kitEntries = () => [...[...products.values()].filter(({ part }) => partGroup(productPart(part)) === 'kit'), ...pendingProducts]
    .sort((a, b) => a.seq - b.seq);
  const newProduct = (saved, part = null) => ({
    seq: ++productSeq,
    file: saved.file,
    url: URL.createObjectURL(saved.file),
    size: saved.size,
    part
  });

  // Wheels: one photo, always the wheel.
  const wheelBox = document.createElement('section');
  wheelBox.className = 'product product-slot';
  wheelBox.dataset.productGroup = 'wheels';
  wheelBox.setAttribute('aria-label', 'Use my product');
  wheelBox.innerHTML = `
    ${OPEN_BUTTON}
    <div class="product-panel" hidden>
      <div class="product-head">
        <h4>Add product reference</h4>
        ${closeButton('product reference')}
      </div>
      <input type="file" id="product-file" class="visually-hidden" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif">
      <label for="product-file" class="product-drop" id="product-drop">
        <svg class="icon"><use href="#i-image"/></svg>
        <span><b>Upload wheel image</b><small>Drop JPG, PNG, WebP or HEIC</small></span>
      </label>
      <div class="product-card" id="product-card" hidden>
        <img alt="" id="product-thumb">
        <div class="product-info">
          <p class="product-name" id="product-name"></p>
          <span class="part-badge">Your product</span>
          <small id="product-detail">Uploaded image</small>
        </div>
        <span class="part-check" aria-hidden="true"><svg class="icon"><use href="#i-check"/></svg></span>
        <div class="product-actions">
          <label for="product-file" class="button"><svg class="icon"><use href="#i-swap"/></svg>Replace</label>
          <button type="button" class="button square" id="product-delete" data-product-control aria-label="Delete product image" title="Delete"><svg class="icon"><use href="#i-trash"/></svg></button>
        </div>
      </div>
      <p class="help" id="product-help">${PRODUCT_LINK_HELP}</p>
    </div>`;

  // Body kit: one drop zone for several photos, then one row per photo with its part.
  const kitBox = document.createElement('section');
  kitBox.className = 'product kit-products';
  kitBox.dataset.productGroup = 'kit';
  kitBox.setAttribute('aria-label', 'Use my product');
  kitBox.innerHTML = `
    ${OPEN_BUTTON}
    <div class="product-panel" hidden>
      <div class="product-head">
        <h4>Add product references</h4>
        ${closeButton('product references')}
      </div>
      <input type="file" id="kit-file" class="visually-hidden" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" multiple>
      <label for="kit-file" class="product-drop" id="kit-drop">
        <svg class="icon"><use href="#i-image"/></svg>
        <span><b>Upload product images</b><small>One photo per part. JPG, PNG, WebP or HEIC</small></span>
      </label>
      <ul class="kit-list" id="kit-list" aria-label="Product photos"></ul>
      <p class="help" id="kit-help">${PRODUCT_LINK_HELP}</p>
    </div>`;

  const boxes = [wheelBox, kitBox];
  panelsContainer.prepend(...boxes);

  function showProductPanel(box, open) {
    box.querySelector('.product-panel').hidden = !open;
    box.querySelector('.product-open').hidden = open;
  }
  for (const box of boxes) {
    box.querySelector('.product-open').addEventListener('click', () => showProductPanel(box, true));
    box.querySelector('.product-close').addEventListener('click', () => showProductPanel(box, false));
  }

  // Every part with a product goes back to Original: one choice per part, and the product wins.
  function lockProductParts() {
    for (const { part } of products.values()) {
      const category = partCategory(part);
      const original = category && options.querySelector(`input[name="${category.id}"][value="original"]`);
      if (original) original.checked = true;
      if (category?.toggle) {
        const box = options.querySelector(`input[name="${toggleName(category)}"]`);
        if (box) box.checked = false;
      }
    }
  }

  function assignProduct(entry, part) {
    if ((entry.part ?? '') === part) return;
    if (entry.part && products.get(entry.part) === entry) products.delete(entry.part);
    else pendingProducts = pendingProducts.filter((other) => other !== entry);
    entry.part = part || null;
    if (!part) {
      pendingProducts.push(entry);
      return;
    }
    const previous = products.get(part);
    if (previous) {
      previous.part = null;
      pendingProducts.push(previous);
    }
    products.set(part, entry);
  }

  function removeProduct(entry) {
    if (entry.part && products.get(entry.part) === entry) products.delete(entry.part);
    pendingProducts = pendingProducts.filter((other) => other !== entry);
    URL.revokeObjectURL(entry.url);
  }

  function productsChanged(part) {
    lockProductParts();
    const row = partRows.get(partCategory(part)?.id);
    if (row) row.panel.open = false;
    updateProducts();
    onChange();
  }

  function kitRow(entry) {
    const row = document.createElement('li');
    row.className = `kit-product${entry.part ? '' : ' unassigned'}`;
    row.title = entry.file.name;
    const thumb = document.createElement('img');
    thumb.alt = '';
    thumb.src = entry.url;
    const info = document.createElement('div');
    info.className = 'kit-info';
    const name = document.createElement('p');
    name.className = 'product-name';
    name.textContent = shortName(entry.file.name, 22);
    const detail = document.createElement('small');
    detail.textContent = entry.part ? entry.size : entry.guessing ? 'Identifying part…' : `${entry.size}, choose part`;
    info.append(name, detail);
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Part for ${entry.file.name}`);
    select.dataset.productControl = '';
    select.add(new Option('Choose part', ''));
    for (const { id, label } of kitParts) select.add(new Option(label, id));
    select.value = entry.part ?? '';
    select.disabled = isRendering();
    select.addEventListener('change', (event) => {
      event.stopPropagation();
      assignProduct(entry, select.value);
      productsChanged(select.value);
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'button square';
    remove.dataset.productControl = '';
    remove.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg>';
    remove.setAttribute('aria-label', `Delete ${entry.file.name}`);
    remove.title = 'Delete';
    remove.disabled = isRendering();
    remove.addEventListener('click', () => {
      const assigned = Boolean(entry.part);
      removeProduct(entry);
      if (assigned) productsChanged(null);
      else updateProducts();
    });
    row.append(thumb, info, select, remove);
    return row;
  }

  function updateProducts() {
    const wheel = products.get(wheelPart.id);
    wheelBox.querySelector('#product-card').hidden = !wheel;
    wheelBox.querySelector('#product-drop').hidden = Boolean(wheel);
    wheelBox.classList.toggle('loaded', Boolean(wheel));
    if (wheel) {
      wheelBox.querySelector('#product-thumb').src = wheel.url;
      wheelBox.querySelector('#product-name').textContent = shortName(wheel.file.name);
      wheelBox.querySelector('#product-name').title = wheel.file.name;
      wheelBox.querySelector('#product-detail').textContent = `Uploaded image, ${wheel.size}`;
    }
    const entries = kitEntries();
    kitBox.querySelector('#kit-list').replaceChildren(...entries.map(kitRow));
    kitBox.querySelector('#kit-list').hidden = !entries.length;
    const drop = kitBox.querySelector('#kit-drop');
    drop.classList.toggle('compact', entries.length > 0);
    drop.hidden = entries.length >= kitParts.length;
    drop.querySelector('b').textContent = entries.length ? 'Add product images' : 'Upload product images';
    kitBox.classList.toggle('loaded', entries.some(({ part }) => part));
  }

  async function useWheelFile(file) {
    const help = wheelBox.querySelector('#product-help');
    help.classList.remove('error');
    try {
      const saved = await readPhoto(file);
      const previous = products.get(wheelPart.id);
      if (previous) removeProduct(previous);
      products.set(wheelPart.id, newProduct(saved, wheelPart.id));
      showProductPanel(wheelBox, true);
      help.textContent = '';
      productsChanged(wheelPart.id);
    } catch (error) {
      help.classList.add('error');
      help.textContent = error.message;
    }
  }

  // The decision model suggests the part; a confident kit answer fills a free part silently.
  async function guessPart(entry) {
    if (!canIdentifyPart()) return;
    const lab = getLab();
    const model = lab?.querySelector('#lab-decision-model')?.value;
    entry.guessing = true;
    updateProducts();
    try {
      const request = new FormData();
      request.set('photo', entry.file);
      if (model) request.set('decision-model', model);
      const response = await fetch(lab ? '/api/dev/identify-part' : '/api/identify-part', { method: 'POST', body: request });
      const result = await response.json().catch(() => null);
      const part = response.ok ? result?.part : null;
      if (!isRendering() && pendingProducts.includes(entry) && kitParts.some(({ id }) => id === part) && !products.has(part)) {
        entry.guessing = false;
        assignProduct(entry, part);
        productsChanged(part);
      }
    } catch {
      // A failed guess only means the studio chooses the part by hand.
    } finally {
      entry.guessing = false;
      updateProducts();
    }
  }

  async function addKitFiles(files) {
    const help = kitBox.querySelector('#kit-help');
    help.classList.remove('error');
    help.textContent = PRODUCT_LINK_HELP;
    const room = kitParts.length - kitEntries().length;
    if (files.length > room) {
      help.classList.add('error');
      help.textContent = `One photo per part: add at most ${room} more.`;
      return;
    }
    const added = [];
    for (const file of files) {
      try {
        const entry = newProduct(await readPhoto(file));
        pendingProducts.push(entry);
        added.push(entry);
      } catch (error) {
        help.classList.add('error');
        help.textContent = error.message;
      }
    }
    if (added.length) showProductPanel(kitBox, true);
    updateProducts();
    await Promise.all(added.map(guessPart));
  }

  const wheelFile = wheelBox.querySelector('#product-file');
  wheelFile.addEventListener('change', () => {
    const [file] = wheelFile.files;
    wheelFile.value = '';
    if (file && !isRendering()) void useWheelFile(file);
  });
  wheelBox.querySelector('#product-delete').addEventListener('click', () => {
    const wheel = products.get(wheelPart.id);
    if (wheel) removeProduct(wheel);
    wheelBox.querySelector('#product-help').textContent = PRODUCT_LINK_HELP;
    showProductPanel(wheelBox, false);
    productsChanged(null);
  });
  const kitFile = kitBox.querySelector('#kit-file');
  kitFile.addEventListener('change', () => {
    const files = [...kitFile.files];
    kitFile.value = '';
    if (files.length && !isRendering()) void addKitFiles(files);
  });

  for (const [zone, drop] of [
    [wheelBox.querySelector('#product-drop'), (files) => useWheelFile(files[0])],
    [wheelBox.querySelector('#product-card'), (files) => useWheelFile(files[0])],
    [kitBox.querySelector('#kit-drop'), addKitFiles],
    [kitBox.querySelector('#kit-list'), addKitFiles]
  ]) {
    zone.addEventListener('dragover', (event) => {
      if (isRendering()) return;
      event.preventDefault();
      zone.classList.add('dragging');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragging'));
    zone.addEventListener('drop', (event) => {
      event.preventDefault();
      zone.classList.remove('dragging');
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length && !isRendering()) void drop(files);
    });
  }

  updateProducts();

  return {
    boxes,
    productOf,
    productEntryKey,
    productKey,
    lockProductParts,
    lockedCategoryIds() {
      return new Set([...products.values()].map(({ part }) => partCategory(part)?.id));
    },
    getAssignedProducts() {
      return PRODUCT_PARTS.map(({ id }) => products.get(id)).filter(Boolean);
    },
    resetGroupProducts(groupId) {
      const toRemove = [...products.values(), ...pendingProducts]
        .filter((entry) => (entry.part ? partGroup(productPart(entry.part)) : 'kit') === groupId);
      for (const entry of toRemove) removeProduct(entry);
      if (toRemove.length) updateProducts();
    },
    setBusy(busy) {
      for (const box of boxes) {
        for (const control of box.querySelectorAll('[data-product-control]')) control.disabled = busy;
        box.classList.toggle('busy', busy);
      }
    }
  };
}
