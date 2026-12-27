// @ts-check
const german = require('./de.json');
let useGerman = false;
/** @param {string} language */
function setLanguage(language) {
  if (useGerman === (language === 'de')) return;
  useGerman = language === 'de';
  events.emit('change');
}
/** @param {string} message */
function translate(message) {
  return useGerman && Object.hasOwn(german, message)
    ? german[/** @type {keyof typeof german} */ (message)]
    : message;
}
const events = new (require('node:events').EventEmitter)();
module.exports = { translate, setLanguage, events };
