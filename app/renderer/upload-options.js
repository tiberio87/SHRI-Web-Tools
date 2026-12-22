// Pannello "Opzioni upload": vale per i prossimi upload finché non si cambia.
// I valori iniziali sono quelli salvati come predefiniti.
const CHECKBOXES = {
  unit3dAnonymous: 'optionAnonymous',
  unit3dPersonalRelease: 'optionPersonal',
  unit3dModQueue: 'optionModQueue',
  unit3dInternal: 'optionInternal',
  unit3dRefundable: 'optionRefundable',
  unit3dDoubleup: 'optionDoubleup'
};

export function createUploadOptions({ loadSettings, saveSettings, showToast }) {
  const element = (id) => document.getElementById(id);
  const saveButton = element('saveUploadOptionsBtn');

  function read() {
    const values = Object.fromEntries(Object.entries(CHECKBOXES).map(([name, id]) => [name, element(id).checked]));
    return { ...values, unit3dFree: Number(element('optionFree').value) };
  }

  function updateSaveButton() {
    const saved = loadSettings();
    saveButton.disabled = Object.entries(read()).every(([name, value]) => value === saved[name]);
  }

  function apply(values) {
    for (const [name, id] of Object.entries(CHECKBOXES)) {
      element(id).checked = values[name] === true;
    }
    element('optionFree').value = String(values.unit3dFree || 0);
    updateSaveButton();
  }

  async function saveDefaults() {
    saveButton.disabled = true;
    try {
      await saveSettings(read());
      showToast('Opzioni predefinite salvate.', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
    updateSaveButton();
  }

  element('uploadOptionsPanel').addEventListener('change', updateSaveButton);
  saveButton.addEventListener('click', saveDefaults);
  apply(loadSettings());

  return { read, apply };
}
