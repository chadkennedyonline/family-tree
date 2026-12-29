(() => {
  'use strict';
  const get = id => document.getElementById('map-' + id);
  const { people, places, journeys } = JSON.parse(get('data').textContent);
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
  const routeName = ({ from, to }) => places[from].name + ' to ' + places[to].name;
  const visiblePerson = person => !side.value || person.id.startsWith(side.value);
  const byJourney = new Map(journeys.map(journey => [journey.person, journey]));
  const routeByPlaces = new Map();
  for (const { person, stops } of journeys) {
    for (const [step, move] of stops.slice(1).entries()) {
      const from = stops[step].place;
      const to = move.place;
      const key = from + '/' + to;
      if (!routeByPlaces.has(key)) routeByPlaces.set(key, { from, to, legs: [] });
      routeByPlaces.get(key).legs.push({ person, move, origin: stops[step], step: step + 1 });
    }
  }
  const routes = [...routeByPlaces.values()];
  const normalize = value => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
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
  let members = [];
  let frame;
  const routeVisible = leg => visiblePerson(byId.get(leg.person));
  const routeHighlighted = leg => leg.person === selectedPerson;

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

  function routeLegs(route) {
    const visible = route.legs.filter(routeVisible);
    const highlighted = visible.filter(routeHighlighted);
    return { visible, highlighted, active: !selectedPerson || highlighted.length > 0 };
  }

  function routeYears(legs) {
    const moves = legs.map(leg => leg.move);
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
      detailTitle.textContent = place.name;
      if (place.precision !== 'town') detailContent.append(html('p', 'Approximate location for the area.'));
      detailContent.append(list(members[index].flatMap(({ id }) => byJourney.get(id).stops
        .filter(stop => stop.place === index).map(stop => [
          personLink(id), ' (' + stop.label + ') ', html('small', stop.basis)
        ]))));
    } else if (detail?.kind === 'route' && routes[detail.index].legs.some(routeVisible)) {
      const route = routes[detail.index];
      detailTitle.textContent = routeName(route);
      detailContent.append(list(route.legs.filter(routeVisible).map(({ person, origin, move, step }) => [
        personLink(person), ' (move ' + step + ', ' + origin.label + ' → ' + move.label + ') ', html('small', move.basis)
      ])));
    } else if (selectedPerson) {
      detailTitle.textContent = byId.get(selectedPerson).name;
      detailContent.append(personLink(selectedPerson), list(byJourney.get(selectedPerson).stops.map(stop => [
        places[stop.place].name + ' (' + stop.label + ') ', html('small', stop.basis)
      ]), true));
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
    const results = get('search-results');
    const status = get('search-status');
    const query = normalize(search.value.trim());
    status.textContent = '';
    results.replaceChildren();
    if (!query) return;
    const terms = query.split(/\s+/);
    const matches = people.filter(person => terms.every(term =>
      normalize(person.name).includes(term) || person.id.toLowerCase() === term));
    status.textContent = matches.length ? plural(matches.length, 'matching person', 'matching people') + '.' : 'No matching names.';
    if (!matches.length) return;
    results.append(list(matches.map(person => {
      const link = personLink(person.id);
      if (!byJourney.has(person.id)) return [link, '. No move recorded.'];
      const button = html('button', 'Show moves');
      button.type = 'button';
      button.setAttribute('aria-label', 'Show moves for ' + person.name);
      button.addEventListener('click', () => {
        if (!visiblePerson(person)) side.value = '';
        selectPerson(person.id);
        detailTitle.focus();
      });
      return [link, ' ', button];
    })));
  }

  function updateSide() {
    if (selectedPerson && !visiblePerson(byId.get(selectedPerson))) {
      selectedPerson = '';
      if (preset === 'journey') setPreset('world');
    }
    const visible = people.filter(person => visiblePerson(person) && byJourney.has(person.id));
    options(personSelect, 'Everyone', visible.map(({ id, name }) => [id, name]), selectedPerson);
    members = places.map(() => []);
    for (const person of visible) {
      const indices = new Set(byJourney.get(person.id).stops.map(stop => stop.place));
      for (const index of indices) members[index].push(person);
    }
    options(placeSelect, 'Choose a place', places.flatMap((place, index) =>
      members[index].length ? [[index, place.name]] : []).sort((a, b) => a[1].localeCompare(b[1])),
    selectedDetail?.kind === 'place' ? selectedDetail.index : '');
    options(routeSelect, 'Choose an arrow', routes.flatMap((route, index) => {
      const { visible, highlighted } = routeLegs(route);
      const years = routeLabels[index] = routeYears(highlighted.length ? highlighted : visible);
      return visible.length ? [[index, routeName(route) + ' (' + years + ')']] : [];
    }).sort((a, b) => a[1].localeCompare(b[1])),
    selectedDetail?.kind === 'route' ? selectedDetail.index : '');
    showDetails(selectedDetail);
    redraw();
  }

  function selectPerson(id) {
    selectedPerson = id;
    selectedDetail = undefined;
    if (id) fitJourney();
    else if (preset === 'journey') setPreset('world');
    updateSide();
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
      return [{ x, y, index, count, active: !selectedPerson || members[index].some(person => person.id === selectedPerson) }];
    }).sort((a, b) => Number(b.active) - Number(a.active) || b.count - a.count || a.index - b.index);
    const groups = [];
    const positions = [];
    for (const point of points) {
      const group = groups.find(group => Math.hypot(group.x - point.x, group.y - point.y) <
        radius(group.count) + radius(point.count) + 5);
      if (group) {
        group.points.push(point);
        for (const { id } of members[point.index]) group.people.add(id);
        group.count = group.people.size;
        positions[point.index] = group;
      } else {
        const cluster = { ...point, points: [point], people: new Set(members[point.index].map(person => person.id)) };
        groups.push(cluster);
        positions[point.index] = cluster;
      }
    }
    return { groups, positions };
  }

  function drawRoute(route, index, positions, labels, yearLabels, segments) {
    const { visible, highlighted, active } = routeLegs(route);
    const a = positions[route.from];
    const b = positions[route.to];
    if (!visible.length || !a || !b || a === b) return;
    if (Math.max(a.x, b.x) < -30 || Math.min(a.x, b.x) > width + 30 ||
        Math.max(a.y, b.y) < -30 || Math.min(a.y, b.y) > height + 30) return;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < radius(a.count) + radius(b.count) + 7) return;
    const normal = [-dy / length, dx / length];
    const bend = Math.min(75, length * .24);
    const variants = new Map();
    for (const leg of visible) {
      const key = sideClass(leg.person);
      variants.set(key, variants.get(key) || !selectedPerson || routeHighlighted(leg));
    }
    const steps = highlighted.map(leg => leg.step);
    const years = (steps.length ? steps.join(', ') + ' · ' : '') + routeLabels[index];
    const description = plural(new Set(visible.map(leg => leg.person)).size, 'person', 'people');
    const group = buttonGroup(routeLayer, 'route-' + index, routeName(route) +
      (steps.length ? (steps.length === 1 ? ', move ' : ', moves ') + steps.join(', ') : '') +
      ', moved ' + routeLabels[index] + ', ' + description,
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
      const start = tip(a, radius(a.count) + 2);
      const end = tip(b, radius(b.count) + 2);
      const angle = Math.atan2(end[1] - control[1], end[0] - control[0]) * 180 / Math.PI;
      const path = 'M' + start.join(' ') + ' Q' + control.join(' ') + ' ' + end.join(' ');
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
        return start.map((value, axis) => u * u * value + 2 * u * t * control[axis] + t * t * end[axis]);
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
      (cluster ? ' with stops here, zoom in' : ' with a stop here' + (approximate ? ', approximate location' : ''));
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
    if (selectedPerson) routeOrder.sort((a, b) =>
      Number(routeLegs(a.route).active) - Number(routeLegs(b.route).active));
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
    if (!journey || !width || !height) return;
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
  search.addEventListener('input', searchPeople);
  personSelect.addEventListener('change', () => selectPerson(personSelect.value));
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

  updateSide();
})();
