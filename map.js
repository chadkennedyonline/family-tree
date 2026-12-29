(() => {
  'use strict';
  const get = id => document.getElementById('map-' + id);
  const { people, places, links, routes: generationRoutes, journeys } = JSON.parse(get('data').textContent);
  const byId = new Map(people.map(person => [person.id, person]));
  const view = get('view');
  const land = get('land');
  const routeLayer = get('routes');
  const yearLayer = get('route-years');
  const markerLayer = get('markers');
  const side = get('side');
  const search = get('search');
  const personSelect = get('person');
  const placeSelect = get('browse-place');
  const routeSelect = get('browse-route');
  const detailTitle = get('detail-title');
  const detailContent = get('detail-content');
  const maxScale = 12000;
  const radius = count => Math.min(22, 6 + 1.9 * Math.sqrt(count));
  const plural = (count, one, many) => count + ' ' + (count === 1 ? one : many);
  const routeName = ({ from, to }) => from === to ? 'Within ' + places[from].name : places[from].name + ' to ' + places[to].name;
  const visiblePerson = person => !side.value || person.id.startsWith(side.value);
  const visibleLink = index => visiblePerson(byId.get(links[index].child)) &&
    visiblePerson(byId.get(links[index].parent));
  const byJourney = new Map(journeys.map(journey => [journey.person, journey]));
  const legs = [];
  const personalRoutes = new Map();
  for (const { person, stops } of journeys) {
    for (const [step, move] of stops.slice(1).entries()) {
      const from = stops[step].place;
      const to = move.place;
      const key = from + '/' + to;
      if (!personalRoutes.has(key)) personalRoutes.set(key, { from, to, links: [] });
      personalRoutes.get(key).links.push(legs.push({ person, move, origin: stops[step], step: step + 1 }) - 1);
    }
  }
  const normalize = value => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const gradeClass = grade => grade === 'family says' ? 'map-dotted' : grade === 'probable' ? 'map-dashed' : '';
  const gradeLabel = grade => grade === 'family says' ? 'Family reported' : grade.charAt(0).toUpperCase() + grade.slice(1);
  const sideClass = id => id.startsWith('C') ? 'map-chad' : 'map-rachael';
  const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const yearBounds = new Map();
  const routeLabels = [];
  const curveSteps = 8;
  let width = 0;
  let height = 0;
  let scale = 1;
  let center = [0, 0];
  let preset = 'world';
  let selectedPerson = '';
  let selectedDetail;
  let family = new Set();
  let familyLinks = new Set();
  let members = [];
  let frame;
  let personal = false;
  let routes = generationRoutes;
  const routeVisible = index => personal ? visiblePerson(byId.get(legs[index].person)) : visibleLink(index);
  const routeHighlighted = index => personal ? legs[index].person === selectedPerson : familyLinks.has(index);
  const markerHighlighted = person => personal ? person.id === selectedPerson : family.has(person.id);

  const adjacent = [new Map(), new Map()];
  for (const [index, { parent, child }] of links.entries()) {
    for (const [table, from, to] of [[adjacent[0], child, parent], [adjacent[1], parent, child]]) {
      if (!table.has(from)) table.set(from, []);
      table.get(from).push([to, index]);
    }
  }

  function findFamily() {
    family = new Set();
    familyLinks = new Set();
    if (!selectedPerson) return;
    // Walk each direction independently so the walk cannot branch into a sibling's line.
    for (const table of adjacent) {
      const seen = new Set();
      const pending = [selectedPerson];
      while (pending.length) {
        const id = pending.pop();
        if (seen.has(id)) continue;
        seen.add(id);
        family.add(id);
        for (const [next, index] of table.get(id) ?? []) {
          familyLinks.add(index);
          pending.push(next);
        }
      }
    }
  }

  function svg(tag, attrs = {}, content = '') {
    const node = document.createElementNS(view.namespaceURI, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (content) node.textContent = content;
    return node;
  }

  function html(tag, content) {
    const node = document.createElement(tag);
    if (content) node.textContent = content;
    return node;
  }

  function personLink(id) {
    const link = html('a', byId.get(id).name);
    link.href = 'people/' + id + '.html';
    return link;
  }

  function list(rows, ordered = false) {
    const result = html(ordered ? 'ol' : 'ul');
    for (const content of rows) {
      const item = html('li');
      item.append(...content);
      result.append(item);
    }
    return result;
  }

  function pairList(indices) {
    return list(indices.map(index => {
      const { parent, child, grade, move } = links[index];
      const birth = byId.get(child).birthYear;
      const details = [birth && 'born ' + birth, move && 'moved ' + move.label, gradeLabel(grade)];
      const items = [personLink(parent), ' → ', personLink(child), ' ',
        html('small', '(' + details.filter(Boolean).join(', ') + ')')];
      if (move) items.push(' ', html('small', move.basis));
      return items;
    }));
  }

  function routePairs(route) {
    const visible = route.links.filter(routeVisible);
    const highlighted = visible.filter(routeHighlighted);
    return { pairs: highlighted.length ? highlighted : visible, count: visible.length,
      active: !selectedPerson || highlighted.length > 0 };
  }

  function routeYears(pairs) {
    const moves = pairs.map(index => (personal ? legs : links)[index].move).filter(Boolean);
    if (!moves.length) return '';
    if (moves.every(move => move.label === moves[0].label)) return moves[0].label;
    const ends = moves.flatMap(({ label, from, to }) => {
      const [first, last = first] = label.split(/\s*[–—-]\s*/);
      return [{ year: from ?? to, label: first }, { year: to ?? from, label: last }];
    });
    // Keep the least precise wording when multiple dates share an endpoint.
    const rank = ({ label }) => /\d{4}s\b/.test(label) ? 3 :
      /\bby\b/.test(label) ? 2 : Number(/\D/.test(label));
    const edge = direction => [...ends].sort((a, b) =>
      direction * (a.year - b.year) || rank(b) - rank(a))[0].label;
    const first = edge(1);
    const last = edge(-1);
    return first === last ? first : first + (/\bby\b/.test(first + ' ' + last) ? ' and ' : '–') + last;
  }

  function showDetails(detail, focus = false) {
    selectedDetail = detail;
    detailTitle.textContent = 'Map details';
    detailContent.replaceChildren();
    if (detail?.kind === 'place' && members[detail.index].length) {
      const { index } = detail;
      const place = places[index];
      const localLinks = personal ? [] : links.flatMap(({ parent, child }, link) =>
        visibleLink(link) && byId.get(parent).place === index && byId.get(child).place === index ? [link] : []);
      detailTitle.textContent = place.name;
      if (place.precision !== 'town') detailContent.append(html('p', 'Approximate location for the area.'));
      detailContent.append(list(members[index].map(person => [
        personLink(person.id), ' ', html('small', '(' + person.years + ')')
      ])));
      if (localLinks.length) {
        detailContent.append(html('h3', 'Parent and child born here'), pairList(localLinks));
      }
    } else if (detail?.kind === 'route' && routes[detail.index].links.some(routeVisible)) {
      const route = routes[detail.index];
      detailTitle.textContent = routeName(route);
      if (personal) {
        detailContent.append(list(route.links.filter(routeVisible).map(index => {
          const { person, origin, move } = legs[index];
          return [personLink(person), ' (' + origin.label + ' → ' + move.label + ') ', html('small', move.basis)];
        })));
      } else {
        const { pairs, count } = routePairs(route);
        const shown = pairs.length < count ? pairs.length + ' of ' : '';
        detailContent.append(html('p', shown + plural(count, 'parent and child pair', 'parent and child pairs')), pairList(pairs));
      }
    } else if (personal && selectedPerson) {
      detailTitle.textContent = byId.get(selectedPerson).name;
      const journey = byJourney.get(selectedPerson);
      if (journey) {
        detailContent.append(personLink(selectedPerson), list(journey.stops.map(stop => [
          places[stop.place].name + ' (' + stop.label + ') ', html('small', stop.basis)
        ]), true));
      } else {
        detailContent.append(html('p', 'No personal journey is recorded for this person.'));
      }
    } else {
      detailContent.append(html('p', 'Select a place or arrow.'));
    }
    if (focus) detailTitle.focus();
  }

  function options(select, none, choices, value = '') {
    select.replaceChildren(new Option(none, ''), ...choices.map(([id, label]) => new Option(label, id)));
    select.value = [...select.options].some(option => option.value === String(value)) ? value : '';
  }

  function searchPeople() {
    const terms = normalize(search.value.trim()).split(/\s+/);
    const choices = people.filter(person => visiblePerson(person) && terms.every(term =>
      normalize(person.name).includes(term) || person.id.toLowerCase() === term));
    if (selectedPerson && !choices.some(person => person.id === selectedPerson)) {
      choices.unshift(byId.get(selectedPerson));
    }
    options(personSelect, choices.length ? 'Everyone' : 'No matching names',
      choices.map(({ id, name }) => [id, name]), selectedPerson);
  }

  function updateSide() {
    if (selectedPerson && !visiblePerson(byId.get(selectedPerson))) {
      selectedPerson = '';
      if (preset === 'journey') setPreset('world');
    }
    members = places.map(() => []);
    for (const person of people.filter(visiblePerson)) {
      const indices = personal ? byJourney.get(person.id)?.stops.map(stop => stop.place) ?? [] : [person.place];
      for (const index of new Set(indices)) {
        if (index !== null) members[index].push(person);
      }
    }
    searchPeople();
    findFamily();
    const byLabel = (a, b) => a[1].localeCompare(b[1]);
    options(placeSelect, 'Choose a place', places.flatMap((place, index) =>
      members[index].length ? [[index, place.name]] : []).sort(byLabel),
    selectedDetail?.kind === 'place' ? selectedDetail.index : '');
    updateRoutes();
  }

  function updateRoutes() {
    options(routeSelect, 'Choose an arrow', routes.flatMap((route, index) => {
      const { pairs } = routePairs(route);
      const years = routeLabels[index] = routeYears(pairs);
      return pairs.length ? [[index, routeName(route) + (years ? ' (' + years + ')' : '')]] : [];
    }).sort((a, b) => a[1].localeCompare(b[1])),
    selectedDetail?.kind === 'route' ? selectedDetail.index : '');
    showDetails(selectedDetail);
    const status = get('journey-status');
    const journey = personal && byJourney.get(selectedPerson);
    status.textContent = personal && selectedPerson ? journey ?
      byId.get(selectedPerson).name + ', ' + plural(journey.stops.length, 'stop', 'stops') + '. See Map details for the full journey.' :
      'No personal journey is recorded for ' + byId.get(selectedPerson).name + '.' : '';
    redraw();
  }

  function buttonGroup(layer, key, label, activate, className = '') {
    const group = svg('g', { role: 'button', tabindex: 0, 'aria-label': label, 'data-key': key, class: className });
    group.append(svg('title', {}, label));
    group.addEventListener('click', event => { if (!dragged || event.detail === 0) activate(true); });
    group.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      activate(true);
    });
    layer.append(group);
    return group;
  }

  const project = (lon, lat) => [
    width / 2 + (lon - center[0]) * scale,
    height / 2 + (-lat - center[1]) * scale
  ];

  function clusterPlaces() {
    const points = places.flatMap((place, index) => {
      if (!members[index].length) return [];
      const [x, y] = project(place.lon, place.lat);
      const count = members[index].length;
      return [{ x, y, index, count, active: !selectedPerson || members[index].some(markerHighlighted) }];
    }).sort((a, b) => Number(b.active) - Number(a.active) || b.count - a.count || a.index - b.index);
    const groups = [];
    const positions = [];
    for (const point of points) {
      const group = groups.find(group => Math.hypot(group.x - point.x, group.y - point.y) <
        radius(group.count) + radius(point.count) + 5);
      if (group) {
        group.points.push(point);
        group.count += point.count;
        positions[point.index] = group;
      } else {
        const cluster = { ...point, points: [point] };
        groups.push(cluster);
        positions[point.index] = cluster;
      }
    }
    return { groups, positions };
  }

  function drawRoute(route, index, positions, labels, yearLabels, segments) {
    const { pairs, count, active } = routePairs(route);
    const a = positions[route.from];
    const b = positions[route.to];
    if (!pairs.length || !a || !b || (a === b && route.from !== route.to)) return;
    if (Math.max(a.x, b.x) < -30 || Math.min(a.x, b.x) > width + 30 ||
        Math.max(a.y, b.y) < -30 || Math.min(a.y, b.y) > height + 30) return;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (a !== b && length < radius(a.count) + radius(b.count) + 7) return;
    const normal = length ? [-dy / length, dx / length] : [0, -1];
    const bend = Math.min(75, length * .24);
    const variants = new Map();
    for (const pair of route.links.filter(routeVisible)) {
      const key = personal ? sideClass(legs[pair].person) + ' map-personal-line' :
        sideClass(links[pair].child) + ' ' + gradeClass(links[pair].grade);
      variants.set(key, variants.get(key) || !selectedPerson || routeHighlighted(pair));
    }
    const steps = personal ? pairs.filter(routeHighlighted).map(pair => legs[pair].step) : [];
    const years = (steps.length ? steps.join(', ') + ' · ' : '') + routeLabels[index];
    const description = personal ? plural(new Set(route.links.filter(routeVisible).map(pair => legs[pair].person)).size,
      'person', 'people') : (pairs.length < count ? pairs.length + ' of ' : '') + plural(count, 'pair', 'pairs');
    const group = buttonGroup(routeLayer, 'route-' + index, routeName(route) +
      (steps.length ? (steps.length === 1 ? ', leg ' : ', legs ') + steps.join(', ') : '') +
      (routeLabels[index] ? ', moved ' + routeLabels[index] : '') + ', ' + description,
    focus => showDetails({ kind: 'route', index }, focus),
    'map-route' + (active ? '' : ' map-muted'));
    const mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    let yearCurve;
    for (const [lane, [css, highlighted]] of [...variants.entries()].entries()) {
      const curve = bend + (lane - (variants.size - 1) / 2) * 20;
      const control = [mid[0] + normal[0] * curve, mid[1] + normal[1] * curve];
      const tip = (point, gap) => {
        const vx = control[0] - point.x;
        const vy = control[1] - point.y;
        const magnitude = Math.hypot(vx, vy);
        return [point.x + vx / magnitude * gap, point.y + vy / magnitude * gap];
      };
      const gap = radius(a.count) + 2;
      const start = a === b ? [a.x - gap * .7, a.y - gap * .7] : tip(a, gap);
      const end = a === b ? [a.x + gap * .7, a.y - gap * .7] : tip(b, radius(b.count) + 2);
      const loop = gap + 16 + lane * 9;
      const lastControl = a === b ? [a.x + loop, a.y - loop * 1.7] : control;
      const firstControl = a === b ? [a.x - loop, lastControl[1]] : control;
      const angle = Math.atan2(end[1] - lastControl[1], end[0] - lastControl[0]) * 180 / Math.PI;
      const path = 'M' + start.join(' ') + (a === b ?
        ' C' + firstControl.join(' ') + ' ' + lastControl.join(' ') :
        ' Q' + control.join(' ')) + ' ' + end.join(' ');
      group.append(svg('path', { d: path, class: 'map-hit' }));
      const stroke = svg('g', { class: css + (!highlighted && active ? ' map-muted' : '') });
      stroke.append(svg('path', { d: path, class: 'map-shaft' }),
        svg('path', { d: 'M0 0 L-9 -4 L-9 4Z', class: 'map-head',
          transform: 'translate(' + end.join(' ') + ') rotate(' + angle + ')' }));
      group.append(stroke);
      // Reserve the arrowhead, including its focus outline, before placing any text.
      const [x, y] = end;
      labels.push({ left: x - 11, right: x + 11, top: y - 11, bottom: y + 11 });
      const pointAt = t => {
        const u = 1 - t;
        return start.map((value, axis) => a === b ?
          u ** 3 * value + 3 * u * t * (u * firstControl[axis] + t * lastControl[axis]) + t ** 3 * end[axis] :
          u * u * value + 2 * u * t * control[axis] + t * t * end[axis]);
      };
      const points = Array.from({ length: curveSteps + 1 }, (_, step) => pointAt(step / curveSteps));
      for (let step = 0; step < curveSteps; step++) {
        segments.push({ index, start: points[step], end: points[step + 1] });
      }
      if (years && !yearCurve && (highlighted || !active)) {
        yearCurve = { points, pointAt };
      }
    }
    if (yearCurve) yearLabels.push({ group, index, years, active, ...yearCurve });
  }

  // Clip the sampled curve to the viewport inset by the size of the year label.
  function visibleCurve(points, min, max) {
    let first = Infinity;
    let last = -Infinity;
    for (let step = 0; step < curveSteps; step++) {
      let lo = 0;
      let hi = 1;
      for (const axis of [0, 1]) {
        const start = points[step][axis];
        const delta = points[step + 1][axis] - start;
        if (delta === 0) {
          if (start < min[axis] || start > max[axis]) hi = -1;
        } else {
          const a = (min[axis] - start) / delta;
          const b = (max[axis] - start) / delta;
          lo = Math.max(lo, Math.min(a, b));
          hi = Math.min(hi, Math.max(a, b));
        }
      }
      if (lo <= hi) {
        first = Math.min(first, (step + lo) / curveSteps);
        last = (step + hi) / curveSteps;
      }
    }
    return [first, last];
  }

  function nearSegment(x, y, { start: [ax, ay], end: [bx, by] }) {
    const gap = 8;
    if (x < Math.min(ax, bx) - gap || x > Math.max(ax, bx) + gap ||
        y < Math.min(ay, by) - gap || y > Math.max(ay, by) + gap) return false;
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 < gap ** 2;
  }

  function drawYear({ group, index, years, active, points, pointAt }, labels, segments) {
    const label = svg('text', { class: 'map-route-year' }, years);
    if (!yearBounds.has(years)) {
      yearLayer.append(label);
      const { x, y, width, height } = label.getBBox();
      yearBounds.set(years, { left: x - 2, right: x + width + 2, top: y - 2, bottom: y + height + 2 });
      label.remove();
    }
    const bounds = yearBounds.get(years);
    const [first, last] = visibleCurve(points, [-bounds.left, -bounds.top],
      [width - bounds.right, height - bounds.bottom]);
    const candidates = [.5];
    if (first <= last) {
      for (const fraction of [.5, .25, .75, .1, .9, .375, .625]) {
        candidates.push(first + (last - first) * fraction);
      }
    }
    let placement;
    for (const t of candidates) {
      const [x, y] = pointAt(t);
      const box = { left: x + bounds.left, right: x + bounds.right, top: y + bounds.top, bottom: y + bounds.bottom };
      if (box.left < 0 || box.right > width || box.top < 0 || box.bottom > height ||
          labels.some(other => overlap(other, box))) continue;
      placement ??= { x, y, box };
      if (!segments.some(segment => segment.index !== index && nearSegment(x, y, segment))) {
        placement = { x, y, box };
        break;
      }
    }
    if (!placement) return;
    label.setAttribute('x', placement.x);
    label.setAttribute('y', placement.y);
    if (!active) {
      const updateMute = () => label.classList.toggle('map-muted', !group.matches(':hover, :focus-visible'));
      for (const event of ['pointerenter', 'pointerleave', 'focus', 'blur']) group.addEventListener(event, updateMute);
      updateMute();
    }
    yearLayer.append(label);
    labels.push(placement.box);
  }

  function drawLabel(group, attrs, text, labels) {
    const label = svg('text', { ...attrs, 'aria-hidden': 'true' }, text);
    group.append(label);
    const { x, y, width: textWidth, height: textHeight } = label.getBBox();
    const box = { left: x - 2, right: x + textWidth + 2, top: y - 2, bottom: y + textHeight + 2 };
    if (box.left < 0 || box.right > width || box.top < 0 || box.bottom > height ||
        labels.some(other => overlap(other, box))) label.remove();
    else labels.push(box);
  }

  function drawMarker(group, labels) {
    const { x, y, count, points, index, active } = group;
    const r = radius(count);
    const cluster = points.length > 1;
    const approximate = !cluster && places[index].precision !== 'town';
    const label = cluster ? plural(points.length, 'place', 'places') : places[index].name;
    const description = label + ', ' + plural(count, 'person', 'people') +
      (cluster ? ', zoom in' : approximate ? ', approximate' : '');
    const marker = buttonGroup(markerLayer, 'place-' + index, description, focus => {
      if (cluster) {
        const lons = points.map(point => places[point.index].lon);
        const lats = points.map(point => -places[point.index].lat);
        center = [(Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2];
        const span = Math.max(Math.max(...lons) - Math.min(...lons), Math.max(...lats) - Math.min(...lats));
        scale = Math.min(maxScale, Math.max(scale * 1.5, Math.min(width, height) * .5 / span));
        preset = '';
        view.focus({ preventScroll: true });
        redraw();
      } else {
        showDetails({ kind: 'place', index }, focus);
      }
    }, 'map-marker' + (active ? '' : ' map-muted') + (cluster ? ' map-cluster' : ''));
    marker.append(svg('circle', { cx: x, cy: y, r: Math.max(12, r), class: 'map-marker-hit' }));
    if (approximate) {
      marker.append(svg('rect', { x: x - r * .75, y: y - r * .75, width: r * 1.5,
        height: r * 1.5, transform: 'rotate(45 ' + x + ' ' + y + ')', class: 'map-dot map-area' }));
    } else {
      marker.append(svg('circle', { cx: x, cy: y, r, class: 'map-dot' }));
    }
    if (cluster || count > 1) marker.append(svg('text', { x, y, class: 'map-marker-count' }, String(count)));
    drawLabel(marker, { x: x + r + 6, y, class: 'map-place-label' }, label, labels);
  }

  function draw() {
    frame = undefined;
    if (!width || !height) return;
    land.setAttribute('transform', 'translate(' + project(0, 0).join(' ') + ') scale(' + scale + ')');
    const focusedKey = document.activeElement?.getAttribute('data-key');
    routeLayer.replaceChildren();
    yearLayer.replaceChildren();
    markerLayer.replaceChildren();
    const { groups, positions } = clusterPlaces();
    const onScreen = groups.filter(({ x, y }) => x >= 0 && x <= width && y >= 0 && y <= height);
    const labels = onScreen.map(({ x, y, count }) => {
      const r = radius(count) + 3;
      return { left: x - r, right: x + r, top: y - r, bottom: y + r };
    });
    const yearLabels = [];
    const segments = [];
    const routeOrder = routes.map((route, index) => ({ route, index }));
    if (personal && selectedPerson) routeOrder.sort((a, b) =>
      Number(routePairs(a.route).active) - Number(routePairs(b.route).active));
    for (const { route, index } of routeOrder) drawRoute(route, index, positions, labels, yearLabels, segments);
    for (const group of onScreen) drawMarker(group, labels);
    yearLabels.sort((a, b) => Number(b.active) - Number(a.active));
    for (const year of yearLabels) drawYear(year, labels, segments);
    if (focusedKey) {
      const next = view.querySelector('[data-key="' + focusedKey + '"]') ?? view;
      next.focus({ preventScroll: true });
    }
  }

  function redraw() {
    frame ??= requestAnimationFrame(draw);
  }

  const worldScale = () => Math.min(width / 366, height / 186);
  function setPreset(name) {
    preset = name;
    center = name === 'world' ? [0, 0] : [-91.4, -30.2];
    scale = name === 'world' ? worldScale() : Math.min(width / 4.95, height / 3.4);
    redraw();
  }

  function fitJourney() {
    const journey = byJourney.get(selectedPerson);
    if (!personal || !journey || !width || !height) return;
    const stops = journey.stops.map(stop => places[stop.place]);
    const lons = stops.map(place => place.lon);
    const lats = stops.map(place => -place.lat);
    center = [(Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2];
    scale = Math.max(worldScale(), Math.min(maxScale,
      (width - 70) / (Math.max(...lons) - Math.min(...lons)),
      (height - 100) / (Math.max(...lats) - Math.min(...lats))));
    preset = 'journey';
    redraw();
  }

  function zoom(factor, x = width / 2, y = height / 2) {
    const next = Math.max(worldScale(), Math.min(maxScale, scale * factor));
    center[0] += (x - width / 2) * (1 / scale - 1 / next);
    center[1] += (y - height / 2) * (1 / scale - 1 / next);
    scale = next;
    preset = '';
    redraw();
  }

  function pan(dx, dy) {
    center[0] = Math.max(-180, Math.min(180, center[0] - dx / scale));
    center[1] = Math.max(-90, Math.min(90, center[1] - dy / scale));
    preset = '';
    redraw();
  }

  new ResizeObserver(([entry]) => {
    ({ width, height } = entry.contentRect);
    if (preset === 'journey') fitJourney();
    else if (preset) setPreset(preset);
    else {
      scale = Math.max(scale, worldScale());
      redraw();
    }
  }).observe(view);

  get('world').addEventListener('click', () => setPreset('world'));
  get('louisiana').addEventListener('click', () => setPreset('louisiana'));
  get('out').addEventListener('click', () => zoom(1 / 1.5));
  get('in').addEventListener('click', () => zoom(1.5));
  side.addEventListener('change', updateSide);
  function updateMode() {
    personal = document.querySelector('[name="map-mode"]:checked').value === 'personal';
    routes = personal ? [...personalRoutes.values()] : generationRoutes;
    for (const id of ['personal-intro', 'personal-legend', 'journey-status']) get(id).hidden = !personal;
    get('generation-intro').hidden = personal;
    for (const item of document.querySelectorAll('[data-map-grade]')) item.hidden = personal;
    get('person-label').textContent = personal ? 'Highlight a journey' : 'Highlight family';
    get('family-help').textContent = personal ? "Highlights the selected person's own moves." :
      "Highlights only that person's ancestors and descendants.";
    get('place-label').textContent = personal ? 'Journey stop' : 'Birthplace';
    markerLayer.setAttribute('aria-label', personal ? 'Journey stops' : 'Birthplaces');
    routeLayer.setAttribute('aria-label', personal ? 'Personal moves' : 'Birthplace routes');
    selectedDetail = undefined;
    if (!personal && preset === 'journey') setPreset('world');
    fitJourney();
    updateSide();
  }
  for (const input of document.querySelectorAll('[name="map-mode"]')) input.addEventListener('change', updateMode);
  search.addEventListener('input', searchPeople);
  personSelect.addEventListener('change', () => {
    selectedPerson = personSelect.value;
    if (personal) {
      selectedDetail = undefined;
      placeSelect.value = '';
      if (byJourney.has(selectedPerson)) fitJourney();
      else if (preset === 'journey') setPreset('world');
    }
    findFamily();
    searchPeople();
    updateRoutes();
  });
  for (const [select, other, kind] of [[placeSelect, routeSelect, 'place'], [routeSelect, placeSelect, 'route']]) {
    select.addEventListener('change', () => {
      other.value = '';
      showDetails(select.value === '' ? undefined : { kind, index: Number(select.value) });
    });
  }

  view.addEventListener('keydown', event => {
    const moves = { ArrowLeft: [65, 0], ArrowRight: [-65, 0], ArrowUp: [0, 65], ArrowDown: [0, -65] };
    if (moves[event.key]) pan(...moves[event.key]);
    else if (event.key === '+' || event.key === '=') zoom(1.5);
    else if (event.key === '-' || event.key === '−') zoom(1 / 1.5);
    else if (event.key === 'Home') setPreset('world');
    else return;
    event.preventDefault();
  });

  const cursor = event => {
    const bounds = view.getBoundingClientRect();
    return [event.clientX - bounds.left, event.clientY - bounds.top];
  };
  view.addEventListener('wheel', event => {
    event.preventDefault();
    const amount = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
    zoom(Math.exp(-Math.max(-135, Math.min(135, amount)) * .004), ...cursor(event));
  }, { passive: false });

  const pointers = new Map();
  let dragged = false;
  const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  view.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    dragged = pointers.size > 0;
    pointers.set(event.pointerId, cursor(event));
    if (dragged) for (const id of pointers.keys()) view.setPointerCapture(id);
  });
  view.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const current = cursor(event);
    if (!dragged && distance(previous, current) < 5) return;
    if (!dragged) view.setPointerCapture(event.pointerId);
    dragged = true;
    view.classList.add('map-dragging');
    if (pointers.size === 2) {
      const other = [...pointers].find(([id]) => id !== event.pointerId)[1];
      const before = midpoint(previous, other);
      const after = midpoint(current, other);
      zoom(distance(current, other) / Math.max(1, distance(previous, other)), ...before);
      pan(after[0] - before[0], after[1] - before[1]);
    } else {
      pan(current[0] - previous[0], current[1] - previous[1]);
    }
    pointers.set(event.pointerId, current);
  });
  function release(event) {
    pointers.delete(event.pointerId);
    if (!pointers.size) view.classList.remove('map-dragging');
  }
  view.addEventListener('pointerleave', event => {
    if (!view.hasPointerCapture(event.pointerId)) release(event);
  });
  for (const name of ['pointerup', 'pointercancel']) view.addEventListener(name, release);
  view.addEventListener('lostpointercapture', event => {
    if (event.target === view) release(event);
  });

  updateMode();
})();
