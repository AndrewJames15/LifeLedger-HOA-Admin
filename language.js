import { FILIPINO } from './filipino.js';

const PREFERENCE_KEY = 'lifeledger-hoa-language-v1';
const supported = value => value === 'en' || value === 'fil';
const message = Symbol('interface copy');
const attributes = ['aria-label', 'title', 'placeholder', 'alt'];
const selector = ['[data-ll-copy]', ...attributes.map(name => `[data-ll-copy-${name}]`)].join(',');
const bindings = new WeakMap();
let language = 'en';
try {
  const saved = localStorage.getItem(PREFERENCE_KEY);
  if (supported(saved)) language = saved;
} catch {
  // A blocked or unavailable storage service still allows an in-session choice.
}

export const displayLocale = () => language === 'fil' ? 'fil-PH' : undefined;

export function translate(english, values) {
  const text = language === 'fil' && Object.hasOwn(FILIPINO, english) ? FILIPINO[english] : english;
  return values ? text.replace(/\{(\w+)\}/g, (token, key) =>
    Object.hasOwn(values, key) ? String(values[key]) : token) : text;
}

// Only application-authored copy opts in. Names, records and form values stay literal.
export function copy(english, values) {
  return { [message]: true, toString: () => translate(String(english ?? ''), values) };
}

export function writeCopy(element, value, suffix = '') {
  const node = document.createTextNode(String(value ?? '') + suffix);
  element.replaceChildren(node);
  if (value?.[message]) {
    binding(element).text = { node, value, suffix };
    element.setAttribute('data-ll-copy', '');
  } else {
    element.removeAttribute('data-ll-copy');
    const existing = bindings.get(element);
    if (existing) delete existing.text;
  }
}

export function copyAttribute(element, name, english, values) {
  const value = english?.[message] ? english : copy(english, values);
  binding(element).attributes[name] = value;
  element.setAttribute(`data-ll-copy-${name}`, '');
  element.setAttribute(name, String(value));
}

function binding(element) {
  let value = bindings.get(element);
  if (!value) {
    value = { attributes: {} };
    bindings.set(element, value);
  }
  return value;
}

function translateElement(element) {
  const state = binding(element);
  if (element.hasAttribute('data-ll-copy')) {
    if (!state.text) {
      const node = [...element.childNodes].find(child => child.nodeType === 3 && child.data.trim());
      if (node) {
        const [prefix, english, suffix] = node.data.match(/^(\s*)([\s\S]*?)(\s*)$/).slice(1);
        state.text = { node, value: copy(english.replace(/\s+/g, ' ')), prefix, suffix };
      }
    }
    if (state.text?.node.parentNode === element) {
      const { node, value, prefix = '', suffix = '' } = state.text;
      node.data = prefix + String(value) + suffix;
    }
  }
  for (const name of attributes) {
    if (!element.hasAttribute(`data-ll-copy-${name}`)) continue;
    const value = state.attributes[name] ??= copy(element.getAttribute(name) || '');
    element.setAttribute(name, String(value));
  }
}

function translateTree(root) {
  if (root.matches?.(selector)) translateElement(root);
  root.querySelectorAll(selector).forEach(translateElement);
}

function installLanguageChoice() {
  const menu = document.getElementById('siteLanguage');
  const status = document.getElementById('languageStatus');
  const app = document.getElementById('app');
  const picker = document.getElementById('languagePicker');
  const publicSlot = document.getElementById('publicLanguageSlot');
  const accountSlot = document.getElementById('accountLanguageSlot');
  if (app && picker && publicSlot && accountSlot) {
    const placePicker = () => {
      const slot = app.hidden ? publicSlot : accountSlot;
      if (picker.parentElement !== slot) slot.append(picker);
      publicSlot.hidden = !app.hidden;
    };
    new MutationObserver(placePicker).observe(app, { attributes: true, attributeFilter: ['hidden'] });
    placePicker();
  }
  const apply = () => {
    document.documentElement.lang = language;
    if (menu) menu.value = language;
    translateTree(document);
    document.dispatchEvent(new Event('lifeledger:language'));
  };
  menu?.addEventListener('change', () => {
    if (!supported(menu.value)) return;
    language = menu.value;
    apply();
    try {
      localStorage.setItem(PREFERENCE_KEY, language);
      if (status) writeCopy(status, '');
    } catch {
      if (status) writeCopy(status, copy('Language changed for this visit. Your browser could not save it.'));
    }
  });
  window.addEventListener('storage', event => {
    if (event.key !== PREFERENCE_KEY && event.key !== null) return;
    language = supported(event.newValue) ? event.newValue : 'en';
    apply();
  });
  apply();
  // Newly rendered fragments carry explicit markers. No arbitrary DOM text is translated.
  new MutationObserver(mutations => {
    for (const mutation of mutations) {
      for (const element of mutation.addedNodes) {
        if (element.nodeType === 1 && element.isConnected) translateTree(element);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}

if (typeof document !== 'undefined') installLanguageChoice();
