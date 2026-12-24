// FIPE vehicle make/model combobox (event-delegated) and ambiguous-model chooser dialog.

export function createVehicleCombobox({
  input,
  list,
  suggestionsBox,
  dialog,
  onPickVehicle,
  onTypeMyself
}) {
  let activeIndex = -1;
  let catalogMakeList = null;
  let catalogMakesLoading = false;
  let detectedOptions = [];
  const catalogModels = new Map();

  const reopenList = () => { if (document.activeElement === input) openList(); };
  const readList = (path, field) => fetch(path).then(async (response) => {
    const body = response.ok ? await response.json() : null;
    if (!Array.isArray(body?.[field])) throw new Error('The car catalog did not answer.');
    return body;
  });

  // A failed load leaves nothing behind, so the next focus or keystroke tries again.
  function loadCatalogMakes() {
    if (catalogMakeList || catalogMakesLoading) return;
    catalogMakesLoading = true;
    readList('/api/vehicle-makes', 'makes')
      .then(({ makes }) => { catalogMakeList = makes; catalogMakesLoading = false; reopenList(); })
      .catch(() => { catalogMakesLoading = false; });
  }

  function loadCatalogModels(make) {
    if (catalogModels.has(make)) return;
    catalogModels.set(make, null);
    readList(`/api/vehicle-models?make=${encodeURIComponent(make)}`, 'models')
      .then((body) => { catalogModels.set(make, body.models.map((model) => `${body.make} ${model}`)); reopenList(); })
      .catch(() => { catalogModels.delete(make); });
  }

  // The make the text starts with, longest name first ("Land Rover" before a shorter match).
  function typedMake(query) {
    return (catalogMakeList ?? [])
      .filter((make) => query === make.toLowerCase() || query.startsWith(`${make.toLowerCase()} `))
      .sort((a, b) => b.length - a.length)[0];
  }

  function modelChoices(query) {
    const make = typedMake(query);
    if (make) {
      loadCatalogModels(make);
      const models = catalogModels.get(make) ?? [];
      const whole = query === make.toLowerCase() || models.some((model) => model.toLowerCase() === query);
      return (whole ? models : models.filter((model) => model.toLowerCase().includes(query))).map((label) => ({ label }));
    }
    const detected = detectedOptions.filter((value) => value.toLowerCase().includes(query));
    const makes = (catalogMakeList ?? []).filter((name) => name.toLowerCase().includes(query));
    return [...detected.map((label) => ({ label })), ...makes.map((label) => ({ label, make: true }))];
  }

  function closeList() {
    list.hidden = true;
    activeIndex = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function chooseItem(item) {
    if (!item) return;
    if (item.dataset.make !== undefined) {
      input.value = `${item.dataset.value} `;
      input.focus();
      openList();
      return;
    }
    input.value = item.dataset.value;
    closeList();
    input.dispatchEvent(new Event('change'));
  }

  function openList() {
    loadCatalogMakes();
    const matches = modelChoices(input.value.trim().toLowerCase());
    if (!matches.length || input.disabled) {
      closeList();
      return;
    }
    list.replaceChildren(...matches.slice(0, 60).map(({ label, make }, index) => {
      const item = document.createElement('li');
      item.id = `vehicle-option-${index}`;
      item.setAttribute('role', 'option');
      item.dataset.value = label;
      if (make) {
        item.dataset.make = '';
        item.className = 'make';
        const span = document.createElement('span');
        span.textContent = label;
        item.append(span);
        item.insertAdjacentHTML('beforeend', '<svg class="icon" aria-hidden="true"><use href="#i-chevron-right"/></svg>');
      } else {
        item.textContent = label;
      }
      item.setAttribute('aria-selected', String(label === input.value));
      return item;
    }));
    activeIndex = -1;
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function highlight(index) {
    const items = list.children;
    if (!items.length) return;
    if (activeIndex >= 0 && items[activeIndex]) items[activeIndex].classList.remove('active');
    activeIndex = (index + items.length) % items.length;
    const target = items[activeIndex];
    target.classList.add('active');
    input.setAttribute('aria-activedescendant', target.id);
    target.scrollIntoView({ block: 'nearest' });
  }

  // Event delegation: two listeners on the listbox instead of 120 listeners per keystroke.
  list.addEventListener('mousedown', (event) => {
    if (event.target.closest('li')) event.preventDefault();
  });
  list.addEventListener('click', (event) => {
    const item = event.target.closest('li');
    if (item) chooseItem(item);
  });

  input.addEventListener('focus', openList);
  input.addEventListener('input', openList);
  input.addEventListener('blur', closeList);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) openList();
      highlight(activeIndex + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' && !list.hidden && activeIndex >= 0) {
      event.preventDefault();
      chooseItem(list.children[activeIndex]);
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      closeList();
    }
  });

  function vehicleCandidates(result) {
    const choices = [{ label: result.vehicle, probability: result.confidence }];
    for (const alternative of Array.isArray(result.alternatives) ? result.alternatives : []) {
      if (!alternative || typeof alternative.label !== 'string') continue;
      choices.push({
        label: result.model ? `${result.make} ${alternative.label}` : alternative.label,
        probability: alternative.probability
      });
    }
    return choices;
  }

  const dialogText = dialog.querySelector('#model-dialog-text');
  const dialogChoices = dialog.querySelector('#model-dialog-choices');
  dialog.querySelector('#model-dialog-type').addEventListener('click', () => {
    dialog.close();
    onTypeMyself();
  });
  dialog.querySelector('#model-dialog-skip').addEventListener('click', () => dialog.close());

  return {
    setDetectedOptions(result) {
      const opts = Array.isArray(result.options) ? result.options : [];
      detectedOptions = opts.map((label) => `${result.make} ${label}`);
      reopenList();
    },
    clearDetectedOptions() {
      detectedOptions = [];
    },
    showSuggestions(result) {
      suggestionsBox.replaceChildren(...vehicleCandidates(result).map(({ label, probability }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'button';
        button.textContent = `${label} (${Math.round((Number(probability) || 0) * 100)}%)`;
        button.addEventListener('click', () => onPickVehicle(label));
        return button;
      }));
      suggestionsBox.hidden = false;
    },
    hideSuggestions() {
      suggestionsBox.hidden = true;
    },
    askForModel(result, { makeOnly = false } = {}) {
      const choices = makeOnly
        ? (Array.isArray(result.options) ? result.options : []).slice(0, 8).map((label) => ({ label: `${result.make} ${label}` }))
        : vehicleCandidates(result);
      if (!choices.length) return;
      dialogText.textContent = makeOnly
        ? `Recognized the make (${result.make}) but not the model. Choosing it is recommended: the make and model keep the car's shape in every render, especially in drawn angles.`
        : "Not sure which model this is. Choosing it is recommended: the make and model keep the car's shape in every render, especially in drawn angles.";
      dialogChoices.replaceChildren(...choices.map(({ label, probability }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'model-choice';
        const name = document.createElement('span');
        name.textContent = label;
        button.append(name);
        if (Number.isFinite(Number(probability))) {
          const percent = Math.round(Number(probability) * 100);
          const odds = document.createElement('small');
          odds.textContent = `${percent}%`;
          const bar = document.createElement('i');
          bar.style.setProperty('--odds', `${percent}%`);
          button.append(odds, bar);
        }
        button.addEventListener('click', () => {
          onPickVehicle(label);
          dialog.close();
        });
        return button;
      }));
      if (!dialog.open) dialog.showModal();
    },
    closeList
  };
}
