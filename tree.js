(() => {
  'use strict';

  const sides = { C1: 'Chad', W1: 'Rachael' };
  const roots = Object.keys(sides);
  const last = path => path.at(-1);
  const fold = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

  function createTree(people) {
    const parents = id => [people[id].f?.[0], people[id].m?.[0]];
    const routes = new Map();
    const summaries = new Map();

    for (const root of roots) {
      const byPerson = new Map();
      const pending = [[root]];
      // Breadth-first traversal puts a shortest route first, with father's side first on ties.
      for (const path of pending) {
        const id = last(path);
        if (!byPerson.has(id)) byPerson.set(id, []);
        byPerson.get(id).push(path);
        for (const parent of parents(id).filter(Boolean)) {
          if (path.includes(parent)) throw new Error('Ancestor cycle: ' + [...path, parent].join('.'));
          pending.push([...path, parent]);
        }
      }
      routes.set(root, byPerson);
    }

    function summary(id) {
      if (summaries.has(id)) return summaries.get(id);
      const ancestors = new Set();
      let depth = 0;
      let earliest;
      for (const parent of parents(id).filter(Boolean)) {
        const branch = summary(parent);
        ancestors.add(parent);
        for (const relative of branch.ancestors) ancestors.add(relative);
        depth = Math.max(depth, branch.depth + 1);
        for (const year of [people[parent].e, branch.earliest]) {
          if (year && (!earliest || year < earliest)) earliest = year;
        }
      }
      const result = { ancestors, depth, earliest };
      summaries.set(id, result);
      return result;
    }

    function exhausted(id, status) {
      const needs = new Map();
      let checked;
      for (const relative of [id, ...summary(id).ancestors]) {
        if (parents(relative).every(Boolean)) continue;
        if (!Object.hasOwn(status, relative)) return null;
        const entry = status[relative];
        if (!checked || entry.checked < checked) checked = entry.checked;
        for (const need of entry.needs) needs.set(need.kind + ':' + need.what, need);
      }
      return checked ? { checked, needs: [...needs.values()] } : null;
    }

    function parse(hash) {
      const match = /^#(tree|lines)=([CW]\d+(?:\.[CW]\d+)*)$/.exec(hash);
      if (match) {
        const [, view, value] = match;
        const path = value.split('.');
        const candidates = routes.get(path[0])?.get(last(path));
        if ((view === 'tree' || path.length === 1) && candidates?.some(route => route.join('.') === value)) {
          return { view, path };
        }
      }
      return { view: 'tree', path: ['C1'] };
    }

    function search(value) {
      const words = fold(value).trim().split(/\s+/).filter(Boolean);
      if (!words.length) return [];
      return roots.flatMap(root => [...routes.get(root)].filter(([id]) =>
        words.every(word => fold(people[id].n + ' ' + id).includes(word)))
        .map(([, paths]) => paths[0]));
    }

    function lines(root) {
      function extend(path, generations) {
        if (!generations) return [path];
        return parents(last(path)).filter(Boolean).flatMap(id => extend([...path, id], generations - 1));
      }
      return extend([root], 2).map(path => ({ path, rows: extend(path, 2) }));
    }

    return { parents, routes, summary, parse, search, lines, exhausted };
  }

  const hashFor = ({ view, path }) => '#' + view + '=' + path.join('.');

  if (typeof module !== 'undefined' && module.exports) module.exports = { createTree, roots, hashFor };
  if (typeof document === 'undefined') return;

  const get = id => document.getElementById(id);
  const app = get('tree-app');
  if (!app) return;

  const { people, lineStatus } = JSON.parse(get('tree-data').textContent);
  const { parents, routes, summary, parse, search, lines, exhausted } = createTree(people);
  const input = get('tree-search');
  const hits = get('tree-hits');
  const escape = value => String(value).replace(/[&<>"]/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'
  })[char]);
  const name = id => people[id].n.replace(/ \((?:perhaps )?née .+\)$/, '');
  const maiden = id => people[id].n.slice(name(id).length).slice(2, -1);
  const subject = path => sides[path[0]];
  const button = (path, label, className) =>
    `<button type="button" class="${className}" data-path="${path.join('.')}">${label}</button>`;
  const small = value => value ? '<small>' + escape(value) + '</small>' : '';
  const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');
  const checkedDate = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
  });

  function branch(path) {
    const maternal = index => parents(path[index])[1] === path[index + 1];
    return path.length === 1 ? '' : ' tree-branch-' + ((maternal(0) ? 2 : 0) + (path.length > 2 && maternal(1) ? 1 : 0));
  }

  function ordinal(number) {
    const teen = number % 100 > 10 && number % 100 < 14;
    return number + ((!teen && ['th', 'st', 'nd', 'rd'][number % 10]) || 'th');
  }

  function relationship(path) {
    const generation = path.length - 1;
    if (!generation) return '';
    const parent = people[path.at(-2)].m?.[0] === last(path) ? 'mother' : 'father';
    const prefix = ['', '', 'grand', 'great-grand'][generation] ??
      (generation === 4 ? 'great-great-grand' : ordinal(generation - 2) + '-great-grand');
    const uncertain = path.some((id, index) => {
      const edge = index && [people[path[index - 1]].f, people[path[index - 1]].m].find(item => item?.[0] === id);
      return edge?.[1] === 'probable';
    });
    return (uncertain ? 'Probably ' : '') + subject(path) + '’s ' + prefix + parent;
  }

  function grade(path) {
    const child = people[path.at(-2)];
    return [child?.f, child?.m].find(edge => edge?.[0] === last(path))?.[1];
  }

  function pageLink(path, className, label) {
    const id = last(path);
    return `<a class="${className}" data-page="${path.join('.')}" href="people/${id}.html" aria-label="${label} for ${escape(name(id))}">${label}</a>`;
  }

  function card(path, generation) {
    const id = last(path);
    const { ancestors, depth } = summary(id);
    const count = ancestors.size;
    const alternatives = routes.get(path[0]).get(id);
    const linkGrade = grade(path);
    const repeat = alternatives.length > 1 ? `On ${alternatives.length} of ${subject(path)}’s lines` : '';
    const info = small([maiden(id), people[id].y].filter(Boolean).join(' · ')) +
      small({ probable: 'Probable link', 'family says': 'Family reported' }[linkGrade]) + small(repeat);
    const style = 'tree-card' + branch(path) + (linkGrade === 'probable' ? ' tree-probable' : '');
    if (generation) {
      const more = count ? `${count} more ancestor${count === 1 ? '' : 's'} →` : 'End of this line for now';
      const [father, mother] = parents(id);
      const missing = generation > 1 && Boolean(father) !== Boolean(mother) ?
        `<small class="tree-edge-missing tree-edge-missing-${generation}">${father ? 'Mother' : 'Father'} not found yet</small>` : '';
      return `<div class="${style}">${button(path, '<strong>' + escape(name(id)) + '</strong>' + info +
        missing + '<small class="tree-more">' + more + '</small>', 'tree-name')}${pageLink(path, 'tree-page', 'Page')}</div>`;
    }
    const disclosure = repeat ? '<details><summary>See the routes</summary><ul>' + alternatives.map(route =>
      '<li>' + button(route, 'Through ' + escape(name(route.at(-2))) +
        (route.join('.') === path.join('.') ? ' (current)' : '') +
        (alternatives.filter(other => other.at(-2) === route.at(-2)).length > 1 ?
          ' via ' + route.slice(1, -2).map(person => escape(name(person))).join(' › ') : ''), 'tree-back') + '</li>'
    ).join('') + '</ul></details>' : '';
    return `<div class="${style} tree-current"><h2 id="tree-focus" tabindex="-1">${escape(name(id))}</h2>` +
      info + small(relationship(path)) + small(people[id].b && 'Born: ' + people[id].b) +
      pageLink(path, 'tree-read', 'Read their page') +
      '<p>' + (count ? plural(count, 'known ancestor') + ', back ' + plural(depth, 'generation') :
        'End of this line for now') + '</p>' + disclosure +
      (path.length > 2 ? button(path.slice(0, 1), '⌂ Back to ' + escape(name(path[0])), 'tree-back') : '') +
      (path.length > 1 ? button(path.slice(0, -1), '← Back to ' + escape(name(path.at(-2))), 'tree-back') : '') +
      '</div>';
  }

  function pedigree(path, generation = 0) {
    const pair = parents(last(path));
    const children = generation < 3 && pair.some(Boolean) ?
      `<div class="tree-parents tree-generation-${generation + 1}">` + pair.map((id, i) => id ?
        pedigree([...path, id], generation + 1) :
        '<div class="tree-missing">' + (i ? 'Mother' : 'Father') + ' not found yet</div>').join('') + '</div>' : '';
    return '<div class="tree-pedigree' + (grade(path) === 'probable' ? ' tree-probable-edge' : '') + '">' +
      card(path, generation) + children + '</div>';
  }

  function lineNotice(status, key) {
    const kinds = new Set(status.needs.map(need => need.kind));
    const details = [
      kinds.has('records') && 'Needs a records request',
      kinds.has('login') && 'Needs Chad to sign in to a site',
      ...new Set(status.needs.map(need => need.what)),
      'Checked ' + checkedDate.format(new Date(status.checked))
    ].filter(Boolean);
    return '<span class="tree-line-notice"><strong id="' + key + '-notice">Online searches used up</strong>' +
      '<span id="' + key + '-details">' + details.map(text => '<span>' + escape(text) + '</span>').join('') + '</span></span>';
  }

  function lineView(root) {
    const groups = lines(root).map(({ path, rows }) => ({
      path, rows: rows.map(route => ({ route, status: exhausted(last(route), lineStatus) }))
    }));
    const hasNotice = groups.some(({ rows }) => rows.some(({ status }) => status));
    const scale = Math.max(0, summary(root).depth - 3);
    return '<p id="tree-lines-title" tabindex="-1">One row for each great-great-grandparent. A longer bar means the line has been traced further back. Tap a row to walk through it.' +
      (hasNotice ? ' Lines without the label still have online searches to do.' : '') + '</p>' +
      (groups.length ? groups.map(({ path, rows }) =>
        `<section class="tree-line-group${branch(path)}"><h2>Through ${escape(name(last(path)))}` +
        (maiden(last(path)) ? ', ' + escape(maiden(last(path))) : '') + '</h2>' +
        (rows.length ? rows.map(({ route, status }) => {
          const id = last(route);
          const { ancestors, earliest, depth } = summary(id);
          const bar = '<span class="tree-bar" aria-hidden="true">' + Array.from({ length: scale }, (_, index) =>
            index <= depth ? '<i class="tree-bar-filled"></i>' : '<i></i>').join('') + '</span>';
          const text = ancestors.size ? plural(ancestors.size, 'known ancestor') + ', ' +
            (earliest ? 'earliest dated about ' + earliest : 'dates unknown') : 'No parents found yet';
          const key = 'line-' + route.join('-');
          return `<button type="button" class="tree-line" data-path="${route.join('.')}"` +
            ` aria-labelledby="${key}-name${status ? ' ' + key + '-notice' : ''}"` +
            ` aria-describedby="${key}-count${status ? ' ' + key + '-details' : ''}">` +
            `<span id="${key}-name"><strong>${escape(name(id))}</strong>${small(maiden(id))}</span>` +
            bar + `<small id="${key}-count">${escape(text)}</small>` +
            (status ? lineNotice(status, key) : '') + '</button>';
        }).join('') : '<p>No great-great-grandparents found on this line yet.</p>') + '</section>'
      ).join('') : '<p>No grandparents found yet.</p>');
  }

  let state = parse(location.hash);
  function canonicalAddress() {
    const hash = hashFor(state);
    if (location.hash !== hash && location.hash !== '#main') history.replaceState(history.state, '', hash);
    return location.hash;
  }
  let currentHash = canonicalAddress();

  function draw() {
    const { view, path } = state;
    const showTree = view === 'tree';
    for (const control of app.querySelectorAll('[data-root], [data-view]')) {
      control.setAttribute('aria-pressed', String(control.dataset.root === path[0] || control.dataset.view === view));
    }
    get('tree-path').hidden = !showTree;
    get('tree-key').hidden = !showTree;
    get('tree-breadcrumb').innerHTML = showTree ? path.map((id, i) =>
      '<li>' + (i === path.length - 1 ? '<strong aria-current="true">' + escape(name(id)) + '</strong>' :
        button(path.slice(0, i + 1), escape(name(id)), 'tree-back')) + '</li>').join('') : '';
    get('tree-view').innerHTML = showTree ? pedigree(path) : lineView(path[0]);
  }

  function closeSearch(clear = false) {
    hits.hidden = true;
    if (clear) input.value = '';
  }

  function go(view, path) {
    const next = { view, path };
    const hash = hashFor(next);
    if (hash !== location.hash) history.pushState(null, '', hash);
    currentHash = location.hash;
    state = next;
    closeSearch(true);
    draw();
    get(view === 'tree' ? 'tree-focus' : 'tree-lines-title').focus();
    get('tree-status').textContent = view === 'tree' ? 'Showing ' + name(last(path)) :
      'Showing ' + subject(path) + '’s family lines';
  }

  app.addEventListener('click', event => {
    const control = event.target.closest('button');
    if (control?.dataset.path) go('tree', control.dataset.path.split('.'));
    else if (control?.dataset.root) {
      if (state.path[0] !== control.dataset.root) go(state.view, [control.dataset.root]);
    } else if (control?.dataset.view && state.view !== control.dataset.view) {
      go(control.dataset.view, [state.path[0]]);
    }
    const page = event.target.closest('[data-page]');
    if (page && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      history.replaceState({ ...history.state, treePage: page.dataset.page }, '');
    }
  });

  document.addEventListener('click', event => {
    if (!event.target.closest('.tree-find')) closeSearch();
    if (event.target.closest('.skip') && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      const main = get('main');
      main.tabIndex = -1;
      main.focus();
    }
  });

  function showResults() {
    const matches = search(input.value);
    hits.hidden = !input.value.trim();
    hits.innerHTML = matches.slice(0, 8).map(path => '<li>' +
      button(path, escape(people[last(path)].n) + small([people[last(path)].y, subject(path) + '’s side']
        .filter(Boolean).join(' · ')), 'tree-search-hit') + '</li>').join('') ||
      '<li class="tree-no-hits">No ancestor found</li>';
    if (!hits.hidden) get('tree-status').textContent = matches.length > 8 ?
      'Showing 8 of ' + matches.length + ' results' : plural(matches.length, 'result');
  }
  input.addEventListener('input', showResults);
  input.addEventListener('focus', () => {
    if (input.value.trim()) showResults();
  });
  get('tree-find').addEventListener('focusout', event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) closeSearch();
  });
  get('tree-find').addEventListener('keydown', event => {
    if (hits.hidden) return;
    if (event.key === 'Escape') {
      input.focus();
      closeSearch();
      return;
    }
    const buttons = [...hits.querySelectorAll('button')];
    const index = buttons.indexOf(event.target);
    if (!buttons.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? index + 1 : index < 0 ? buttons.length - 1 : index - 1;
      (buttons[next] ?? input).focus();
    } else if (event.key === 'Enter' && event.target === input) {
      event.preventDefault();
      buttons[0].click();
    }
  });

  function restore() {
    if (currentHash === location.hash) return;
    const focusWasInView = get('tree-view').contains(document.activeElement) ||
      get('tree-path').contains(document.activeElement);
    state = parse(location.hash);
    currentHash = canonicalAddress();
    closeSearch(true);
    draw();
    if (focusWasInView) {
      get(state.view === 'tree' ? 'tree-focus' : 'tree-lines-title').focus({ preventScroll: true });
    }
  }
  window.addEventListener('hashchange', restore);
  window.addEventListener('popstate', restore);
  window.addEventListener('pageshow', event => {
    if (event.persisted || performance.getEntriesByType('navigation')[0]?.type === 'back_forward') {
      const route = history.state?.treePage;
      if (route) {
        const link = [...app.querySelectorAll('[data-page]')].find(item => item.dataset.page === route);
        const visible = link?.getClientRects().length ? link : get('tree-focus');
        visible?.focus({ preventScroll: true });
      }
    }
  });

  draw();
  app.hidden = false;
})();
