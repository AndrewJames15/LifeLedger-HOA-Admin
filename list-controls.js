import { copy, copyAttribute, writeCopy } from './language.js';
/**
 * Shared record-list controls for the Admin web app.
 *
 * The helpers are DOM-only so existing static ES modules can reuse the same
 * search, filter, sort, URL-state and pagination behavior without changing
 * their Supabase data contracts.
 */

function valueText(value) {
  return String(value ?? '').trim().toLowerCase();
}

function stateParam(key, name) {
  return key ? `${key}.${name}` : name;
}

function optionPair(option) {
  return Array.isArray(option) ? option : [option.value, option.label];
}

function appendLabel(root, label, control) {
  const wrapper = document.createElement('label');
  wrapper.className = 'll-list-control';
  const text = document.createElement('span');
  writeCopy(text, copy(label));
  wrapper.append(text, control);
  root.append(wrapper);
  return wrapper;
}

export function readListState({ key = '', defaults = {} } = {}) {
  const params = new URLSearchParams(window.location.search);
  const state = { ...defaults };
  for (const name of Object.keys(defaults)) {
    const value = params.get(stateParam(key, name));
    if (value !== null) state[name] = value;
  }
  return state;
}

export function writeListState({ key = '', state = {}, replace = true } = {}) {
  const url = new URL(window.location.href);
  for (const [name, value] of Object.entries(state)) {
    const param = stateParam(key, name);
    if (value === undefined || value === null || value === '') {
      url.searchParams.delete(param);
    } else {
      url.searchParams.set(param, String(value));
    }
  }
  const method = replace ? 'replaceState' : 'pushState';
  window.history[method]({}, '', `${url.pathname}${url.search}${url.hash}`);
}

export function filterListRows(rows, { query = '', fields = [] } = {}) {
  const needle = valueText(query);
  if (!needle) return [...rows];
  return rows.filter(row => fields.some(field => {
    const value = typeof field === 'function' ? field(row) : row?.[field];
    return valueText(value).includes(needle);
  }));
}

export function sortListRows(rows, {
  key,
  direction = 'asc',
  getValue = row => row?.[key],
} = {}) {
  const factor = direction === 'desc' ? -1 : 1;
  return [...rows].sort((left, right) => {
    const a = getValue(left, key);
    const b = getValue(right, key);
    const aNumber = Number(a);
    const bNumber = Number(b);
    if (a !== '' && b !== '' && Number.isFinite(aNumber) && Number.isFinite(bNumber)) {
      return (aNumber - bNumber) * factor;
    }
    return String(a ?? '').localeCompare(String(b ?? ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    }) * factor;
  });
}

export function createListToolbar({
  initial = {},
  search,
  filters = [],
  sorts = [],
  directions,
  onChange = () => {},
} = {}) {
  const root = document.createElement('div');
  root.className = 'll-list-toolbar';
  root.setAttribute('role', 'search');
  const state = { ...initial };
  const controls = new Map();

  const emit = () => onChange({ ...state });

  if (search) {
    const input = document.createElement('input');
    input.type = 'search';
    input.value = state[search.key || 'q'] || '';
    copyAttribute(input, 'placeholder', search.placeholder || 'Search records');
    copyAttribute(input, 'aria-label', search.label || 'Search records');
    input.addEventListener('input', () => {
      state[search.key || 'q'] = input.value;
      emit();
    });
    appendLabel(root, search.label || 'Search', input);
    controls.set(search.key || 'q', input);
  }

  for (const filter of filters) {
    const select = document.createElement('select');
    for (const option of filter.options || []) {
      const [value, label] = optionPair(option);
      const item = document.createElement('option');
      item.value = value;
      item.textContent = label;
      select.append(item);
    }
    select.value = state[filter.key] ?? filter.options?.[0]?.[0] ?? '';
    copyAttribute(select, 'aria-label', filter.label);
    select.addEventListener('change', () => {
      state[filter.key] = select.value;
      emit();
    });
    appendLabel(root, filter.label, select);
    controls.set(filter.key, select);
  }

  for (const sort of sorts) {
    const select = document.createElement('select');
    for (const option of sort.options || []) {
      const [value, label] = optionPair(option);
      const item = document.createElement('option');
      item.value = value;
      writeCopy(item, copy(label));
      select.append(item);
    }
    select.value = state[sort.key] ?? sort.options?.[0]?.[0] ?? '';
    copyAttribute(select, 'aria-label', sort.label);
    select.addEventListener('change', () => {
      state[sort.key] = select.value;
      emit();
    });
    appendLabel(root, sort.label, select);
    controls.set(sort.key, select);
  }

  if (directions) {
    const select = document.createElement('select');
    for (const option of directions.options || []) {
      const [value, label] = optionPair(option);
      const item = document.createElement('option');
      item.value = value;
      writeCopy(item, copy(label));
      select.append(item);
    }
    select.value = state[directions.key] ?? directions.options?.[0]?.[0] ?? 'asc';
    copyAttribute(select, 'aria-label', directions.label);
    select.addEventListener('change', () => {
      state[directions.key] = select.value;
      emit();
    });
    appendLabel(root, directions.label, select);
    controls.set(directions.key, select);
  }

  if (search || filters.length || sorts.length || directions) {
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'secondary ll-list-reset';
    writeCopy(reset,copy("Clear"));
    reset.addEventListener('click', () => {
      for (const [key, control] of controls) {
        const defaults = initial[key];
        state[key] = defaults ?? '';
        control.value = defaults ?? '';
      }
      emit();
    });
    root.append(reset);
  }

  return {
    root,
    getState: () => ({ ...state }),
    setState(next = {}) {
      for (const [key, value] of Object.entries(next)) {
        if (!controls.has(key)) continue;
        state[key] = value;
        controls.get(key).value = value;
      }
    },
  };
}

export function createResultsSummary({ shown, total, label = 'records' } = {}) {
  const summary = document.createElement('p');
  summary.className = 'll-results-summary';
  summary.setAttribute('aria-live', 'polite');
  summary.textContent = `${shown} of ${total} ${label} shown`;
  return summary;
}

export function createEmptyState({
  message = 'No records found.',
  actionLabel,
  onAction,
} = {}) {
  const empty = document.createElement('div');
  empty.className = 'll-list-empty';
  const text = document.createElement('p');
  text.textContent = message;
  empty.append(text);
  if (actionLabel && onAction) {
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'secondary';
    action.textContent = actionLabel;
    action.addEventListener('click', onAction);
    empty.append(action);
  }
  return empty;
}

export function createPagination({
  page = 0,
  pageSize = 25,
  total = 0,
  onPageChange = () => {},
} = {}) {
  const root = document.createElement('nav');
  root.className = 'll-pagination';
  copyAttribute(root,"aria-label","Pagination");
  const previous = document.createElement('button');
  const next = document.createElement('button');
  const label = document.createElement('span');
  previous.type = next.type = 'button';
  previous.className = next.className = 'secondary';
  writeCopy(previous,copy("Previous"));
  writeCopy(next,copy("Next"));
  const render = () => {
    const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);
    previous.disabled = page <= 0;
    next.disabled = page >= lastPage;
    label.textContent = `Page ${page + 1} of ${lastPage + 1}`;
  };
  previous.addEventListener('click', () => {
    if (page <= 0) return;
    page -= 1;
    render();
    onPageChange(page);
  });
  next.addEventListener('click', () => {
    const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);
    if (page >= lastPage) return;
    page += 1;
    render();
    onPageChange(page);
  });
  root.append(previous, label, next);
  render();
  return { root, update(nextState = {}) {
    if (Number.isInteger(nextState.page)) page = nextState.page;
    if (Number.isInteger(nextState.total)) total = nextState.total;
    if (Number.isInteger(nextState.pageSize)) pageSize = nextState.pageSize;
    render();
  }};
}
